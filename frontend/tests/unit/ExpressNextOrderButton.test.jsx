import React from "react";

import {
    render,
    screen,
    fireEvent,
    waitFor,
    act,
} from "@testing-library/react";

import ExpressNextOrderButton
    from "../../src/components/ExpressNextOrderButton";

import {
    requestNextExpressOrder,
    getCurrentReservationLocation,
} from "../../src/utils/expressReservationApi";

jest.mock(
    "../../src/utils/expressReservationApi",
    () => ({
        requestNextExpressOrder: jest.fn(),
        getCurrentReservationLocation: jest.fn(),
    })
);

beforeEach(() => {
    jest.resetAllMocks();

    jest.spyOn(window, "confirm")
        .mockReturnValue(true);

    getCurrentReservationLocation
        .mockResolvedValue({
            latitude: 44.9521,
            longitude: 34.1024,
        });
});

afterEach(() => {
    jest.restoreAllMocks();
});

const successfulRequest = {
    success: true,
    requestId: 99,
};

const debtError = {
    response: {
        data: {
            code: "DEBT_EXISTS",
        },
    },
};

test("Без долга запрос отправляется сразу", async () => {
    const onRequested = jest.fn();
    const onDebtRequired = jest.fn();

    requestNextExpressOrder
        .mockResolvedValue(successfulRequest);

    render(
        <ExpressNextOrderButton
            orderId={201}
            sourceOrderId={101}
            onRequested={onRequested}
            onDebtRequired={onDebtRequired}
        />
    );

    fireEvent.click(
        screen.getByRole("button", {
            name: "Запросить следующим",
        })
    );

    await waitFor(() => {
        expect(onRequested).toHaveBeenCalledTimes(1);
    });

    expect(onDebtRequired).not.toHaveBeenCalled();
    expect(requestNextExpressOrder)
        .toHaveBeenCalledTimes(1);
});

test("При долге открывается оплата, после оплаты запрос повторяется", async () => {
    const onRequested = jest.fn();
    const onDebtRequired = jest.fn();

    requestNextExpressOrder
        .mockRejectedValueOnce(debtError)
        .mockResolvedValueOnce(successfulRequest);

    render(
        <ExpressNextOrderButton
            orderId={201}
            sourceOrderId={101}
            onRequested={onRequested}
            onDebtRequired={onDebtRequired}
        />
    );

    fireEvent.click(
        screen.getByRole("button", {
            name: "Запросить следующим",
        })
    );

    await waitFor(() => {
        expect(onDebtRequired)
            .toHaveBeenCalledTimes(1);
    });

    expect(onRequested).not.toHaveBeenCalled();

    expect(requestNextExpressOrder)
        .toHaveBeenCalledTimes(1);

    const retry =
        onDebtRequired.mock.calls[0][0];

    await waitFor(() => {
        expect(
            screen.getByRole("button", {
                name: "Запросить следующим",
            })
        ).toBeEnabled();
    });

    await act(async () => {
        retry();
    });

    await waitFor(() => {
        expect(onRequested).toHaveBeenCalledTimes(1);
    });

    expect(requestNextExpressOrder)
        .toHaveBeenCalledTimes(2);

    // Обязательно повторно получаем координаты.
    expect(getCurrentReservationLocation)
        .toHaveBeenCalledTimes(2);

    // Повторное подтверждение не требуется.
    expect(window.confirm)
        .toHaveBeenCalledTimes(1);
});

test("Если долг не погашен, новый запрос не отправляется", async () => {
    const onRequested = jest.fn();
    const onDebtRequired = jest.fn();

    requestNextExpressOrder
        .mockRejectedValue(debtError);

    render(
        <ExpressNextOrderButton
            orderId={201}
            sourceOrderId={101}
            onRequested={onRequested}
            onDebtRequired={onDebtRequired}
        />
    );

    fireEvent.click(
        screen.getByRole("button", {
            name: "Запросить следующим",
        })
    );

    await waitFor(() => {
        expect(onDebtRequired)
            .toHaveBeenCalledTimes(1);
    });

    expect(onRequested).not.toHaveBeenCalled();

    expect(requestNextExpressOrder)
        .toHaveBeenCalledTimes(1);
});

test("После ухода со страницы запрос не отправляется", async () => {
    const onDebtRequired = jest.fn();

    requestNextExpressOrder
        .mockRejectedValue(debtError);

    const { unmount } = render(
        <ExpressNextOrderButton
            orderId={201}
            sourceOrderId={101}
            onDebtRequired={onDebtRequired}
        />
    );

    fireEvent.click(
        screen.getByRole("button", {
            name: "Запросить следующим",
        })
    );

    await waitFor(() => {
        expect(onDebtRequired)
            .toHaveBeenCalledTimes(1);
    });

    const retry =
        onDebtRequired.mock.calls[0][0];

    unmount();

    retry();

    expect(requestNextExpressOrder)
        .toHaveBeenCalledTimes(1);
});
