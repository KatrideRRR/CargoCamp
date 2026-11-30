import {
    renderHook,
    act,
} from "@testing-library/react";

import axiosInstance from "../../src/utils/axiosInstance";

import useHourlyRequestQuote from
    "../../src/hooks/useHourlyRequestQuote";

jest.mock("../../src/utils/axiosInstance", () => ({
    __esModule: true,

    default: {
        post: jest.fn(),
    },
}));

const order = {
    id: 101,

    paymentType: "cash",

    serviceDetails: {
        pricingCalculator: "cargo_hourly",
    },
};

function makeQuote(amount = 3000) {
    return {
        schemaVersion: 1,

        purpose: "hourly_request_quote",

        orderId: 101,
        creatorId: 10,
        executorId: 20,

        paymentType: "cash",

        proposedSum: amount,

        quoteHash: "a".repeat(64),

        agreement: {
            schemaVersion: 1,

            mode: "hourly",

            calculator: "cargo_hourly",

            minimumHalfHourBlocks: 4,

            minimumHours: 2,

            roundingMinutes: 30,

            agreedMinimumPriceKopecks:
                amount * 100,

            firstHourPriceKopecks:
                180000,

            nextHourPriceKopecks:
                120000,
        },
    };
}

function setup(overrides = {}) {
    return renderHook(
        props => useHourlyRequestQuote(props),
        {
            initialProps: {
                order,
                proposedSum: "3000",
                open: true,
                ...overrides,
            },
        }
    );
}

const originalFlag =
    process.env.REACT_APP_HOURLY_REQUESTS_ENABLED;

beforeEach(() => {
    jest.clearAllMocks();

    process.env.REACT_APP_HOURLY_REQUESTS_ENABLED =
        "true";

    axiosInstance.post.mockResolvedValue({
        data: {
            success: true,
            quote: makeQuote(),
        },
    });
});

afterEach(() => {
    if (originalFlag === undefined) {
        delete process.env
            .REACT_APP_HOURLY_REQUESTS_ENABLED;
    } else {
        process.env
            .REACT_APP_HOURLY_REQUESTS_ENABLED =
            originalFlag;
    }
});

test("обычный заказ не требует почасового согласования", () => {
    const { result } = setup({
        order: {
            ...order,

            serviceDetails: {
                pricingCalculator: "cargo_intercity",
            },
        },
    });

    expect(result.current.enabled).toBe(false);
    expect(result.current.ready).toBe(true);
    expect(result.current.getPayload()).toEqual({});
});

test("выключенный режим не изменяет обычный отклик", () => {
    process.env.REACT_APP_HOURLY_REQUESTS_ENABLED =
        "false";

    const { result } = setup();

    expect(result.current.enabled).toBe(false);
    expect(result.current.getPayload()).toEqual({});
});

test("получает тариф, но не подтверждает его автоматически", async () => {
    const { result } = setup();

    expect(result.current.ready).toBe(false);

    await act(async () => {
        await result.current.loadQuote();
    });

    expect(
        axiosInstance.post
    ).toHaveBeenCalledWith(
        "/orders/101/hourly-quote",
        { proposedSum: 3000 }
    );

    expect(result.current.quote).toEqual(
        makeQuote()
    );

    expect(result.current.accepted).toBe(false);
    expect(result.current.ready).toBe(false);

    expect(() =>
        result.current.getPayload()
    ).toThrow();
});

test("после согласия формирует точный payload", async () => {
    const { result } = setup();

    await act(async () => {
        await result.current.loadQuote();
    });

    act(() => {
        result.current.setAccepted(true);
    });

    expect(result.current.ready).toBe(true);

    expect(result.current.getPayload()).toEqual({
        acceptHourlyTerms: true,
        acceptedQuoteHash: "a".repeat(64),
    });
});

test("изменение стоимости сбрасывает согласие", async () => {
    const { result, rerender } = setup();

    await act(async () => {
        await result.current.loadQuote();
    });

    act(() => {
        result.current.setAccepted(true);
    });

    rerender({
        order,
        proposedSum: "3500",
        open: true,
    });

    expect(result.current.quote).toBeNull();
    expect(result.current.accepted).toBe(false);
    expect(result.current.ready).toBe(false);
});

test("закрытие шторки сбрасывает согласие", async () => {
    const { result, rerender } = setup();

    await act(async () => {
        await result.current.loadQuote();
    });

    act(() => {
        result.current.setAccepted(true);
    });

    rerender({
        order,
        proposedSum: "3000",
        open: false,
    });

    rerender({
        order,
        proposedSum: "3000",
        open: true,
    });

    expect(result.current.quote).toBeNull();
    expect(result.current.accepted).toBe(false);
});

test("ошибка сервера не разрешает отправить отклик", async () => {
    axiosInstance.post.mockRejectedValue({
        response: {
            status: 409,

            data: {
                message: "Тариф недоступен",
            },
        },
    });

    const { result } = setup();

    await act(async () => {
        await result.current.loadQuote();
    });

    expect(result.current.error).toBe(
        "Тариф недоступен"
    );

    expect(result.current.quote).toBeNull();
    expect(result.current.ready).toBe(false);
});

test("отклоняет ответ для другой суммы", async () => {
    axiosInstance.post.mockResolvedValue({
        data: {
            success: true,

            quote: makeQuote(4000),
        },
    });

    const { result } = setup();

    await act(async () => {
        await result.current.loadQuote();
    });

    expect(result.current.quote).toBeNull();
    expect(result.current.ready).toBe(false);
    expect(result.current.error).not.toBe("");
});

test("устаревший ответ не восстанавливает сброшенный тариф", async () => {
    let resolveRequest;

    axiosInstance.post.mockImplementationOnce(
        () => new Promise(resolve => {
            resolveRequest = resolve;
        })
    );

    const { result, rerender } = setup();

    let pending;

    act(() => {
        pending = result.current.loadQuote();
    });

    rerender({
        order,
        proposedSum: "3500",
        open: true,
    });

    await act(async () => {
        resolveRequest({
            data: {
                success: true,
                quote: makeQuote(3000),
            },
        });

        await pending;
    });

    expect(result.current.quote).toBeNull();
    expect(result.current.accepted).toBe(false);
    expect(result.current.loading).toBe(false);
});

test("некорректная сумма не отправляется на сервер", async () => {
    const { result } = setup({
        proposedSum: "300001",
    });

    await act(async () => {
        await result.current.loadQuote();
    });

    expect(
        axiosInstance.post
    ).not.toHaveBeenCalled();

    expect(result.current.error).not.toBe("");
});
