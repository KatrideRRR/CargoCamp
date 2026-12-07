import {
    rememberExpressDebtAction,
    readExpressDebtAction,
    consumeExpressDebtAction,
} from "../../src/utils/expressDebtResume";

const action = {
    type: "reservation",
    orderId: 201,
    sourceOrderId: 101,
};

const payment = {
    intentId: 55,
    orderId: null,
    requestStatus: "not_required",
    paymentStatus: "pending",
};

const confirmed = {
    ...payment,
    paymentStatus: "succeeded",
};

const profile = {
    id: 7,
    debt: 0,
};

beforeEach(() => {
    localStorage.clear();
});

afterEach(() => {
    jest.restoreAllMocks();
});

function remember() {
    return rememberExpressDebtAction({
        userId: 7,
        action,
        payment,
    });
}

test("Намерение сохраняется между перезапусками", () => {
    expect(remember()).toBe(true);

    expect(
        readExpressDebtAction(7, 55)
    ).toMatchObject({
        ...action,
        userId: 7,
        intentId: 55,
    });
});

test("Незавершённый платёж не отправляет запрос", () => {
    remember();

    expect(
        consumeExpressDebtAction({
            userId: 7,
            profile,
            payment,
        })
    ).toBeNull();

    expect(
        readExpressDebtAction(7, 55)
    ).not.toBeNull();
});

test("Подтверждённый платёж восстанавливает запрос один раз", () => {
    remember();

    const input = {
        userId: 7,
        profile,
        payment: confirmed,
    };

    expect(
        consumeExpressDebtAction(input)
    ).toMatchObject(action);

    expect(
        consumeExpressDebtAction(input)
    ).toBeNull();
});

test("Другой платёж не активирует запрос", () => {
    remember();

    expect(
        consumeExpressDebtAction({
            userId: 7,
            profile,
            payment: {
                ...confirmed,
                intentId: 56,
            },
        })
    ).toBeNull();
});

test("Другой аккаунт не активирует запрос", () => {
    remember();

    expect(
        readExpressDebtAction(8, 55)
    ).toBeNull();

    expect(
        consumeExpressDebtAction({
            userId: 7,
            profile: { id: 8, debt: 0 },
            payment: confirmed,
        })
    ).toBeNull();
});

test("При оставшейся задолженности запрос не отправляется", () => {
    remember();

    expect(
        consumeExpressDebtAction({
            userId: 7,
            profile: { id: 7, debt: 5000 },
            payment: confirmed,
        })
    ).toBeNull();
});

test("Просроченное намерение удаляется", () => {
    const now = Date.now();

    remember();

    jest.spyOn(Date, "now")
        .mockReturnValue(now + 31 * 60 * 1000);

    expect(
        readExpressDebtAction(7, 55)
    ).toBeNull();
});

test("Обычный отклик не используется для экспресс-запроса", () => {
    expect(
        rememberExpressDebtAction({
            userId: 7,
            action,
            payment: {
                ...payment,
                orderId: 90,
                requestStatus: "pending",
            },
        })
    ).toBe(false);
});

test("Принятие экспресс-заказа сохраняется без исходной поездки", () => {
    expect(
        rememberExpressDebtAction({
            userId: 7,
            action: {
                type: "accept",
                orderId: 201,
            },
            payment,
        })
    ).toBe(true);

    expect(
        consumeExpressDebtAction({
            userId: 7,
            profile,
            payment: confirmed,
        })
    ).toMatchObject({
        type: "accept",
        orderId: 201,
        sourceOrderId: null,
    });
});
