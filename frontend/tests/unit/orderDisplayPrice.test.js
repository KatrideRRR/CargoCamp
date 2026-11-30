import {
    hasHourlyAgreement,
    hasFrozenHourlySettlement,
    getDisplayedPriceKopecks,
    formatOrderDisplayPrice,
} from "../../src/utils/orderDisplayPrice";

function makeOrder(overrides = {}) {
    return {
        id: 101,

        status: "active",

        proposedSum: 3000,

        finalPriceKopecks: 300000,

        hourlyAgreement: null,

        hourlySettlement: null,

        settledPriceKopecks: null,

        ...overrides,
    };
}

function makeHourlyOrder(overrides = {}) {
    return makeOrder({
        hourlyAgreement: {
            schemaVersion: 1,

            mode: "hourly",

            calculator: "cargo_hourly",

            agreedMinimumPriceKopecks:
                300000,
        },

        workStartedAt:
            "2026-11-30T10:00:00.000Z",

        ...overrides,
    });
}

function makeSettledOrder(overrides = {}) {
    return makeHourlyOrder({
        workEndedAt:
            "2026-11-30T13:00:00.000Z",

        hourlySettlement: {
            payablePriceKopecks:
                420000,
        },

        settledPriceKopecks:
            420000,

        ...overrides,
    });
}

test("старый заказ использует proposedSum", () => {
    expect(
        getDisplayedPriceKopecks(
            makeOrder({
                finalPriceKopecks: null,
            })
        )
    ).toBe(300000);
});

test("нулевая старая согласованная сумма допускает legacy fallback", () => {
    expect(
        getDisplayedPriceKopecks(
            makeOrder({
                finalPriceKopecks: 0,
            })
        )
    ).toBe(300000);
});

test("согласованная стоимость имеет приоритет над proposedSum", () => {
    expect(
        getDisplayedPriceKopecks(
            makeOrder({
                finalPriceKopecks: 380000,
            })
        )
    ).toBe(380000);
});

test("сохраняет точность согласованной суммы до копейки", () => {
    expect(
        getDisplayedPriceKopecks(
            makeOrder({
                finalPriceKopecks: 380001,
            })
        )
    ).toBe(380001);
});

test("не заменяет отрицательную согласованную сумму старой ценой", () => {
    expect(
        getDisplayedPriceKopecks(
            makeOrder({
                finalPriceKopecks: -100,
            })
        )
    ).toBeNull();
});

test("определяет наличие почасового соглашения", () => {
    expect(
        hasHourlyAgreement(makeHourlyOrder())
    ).toBe(true);

    expect(
        hasHourlyAgreement(makeOrder())
    ).toBe(false);
});

test("до завершения почасового заказа отображает согласованный минимум", () => {
    expect(
        getDisplayedPriceKopecks(
            makeHourlyOrder()
        )
    ).toBe(300000);
});

test("до завершения учитывает подписанное дополнительное соглашение", () => {
    expect(
        getDisplayedPriceKopecks(
            makeHourlyOrder({
                finalPriceKopecks: 380000,
            })
        )
    ).toBe(380000);
});

test("после фиксации времени использует окончательную сумму", () => {
    expect(
        getDisplayedPriceKopecks(
            makeSettledOrder()
        )
    ).toBe(420000);
});

test("завершённый почасовой заказ сохраняет окончательную сумму", () => {
    expect(
        getDisplayedPriceKopecks(
            makeSettledOrder({
                status: "completed",
            })
        )
    ).toBe(420000);
});

test("определяет сохранённый окончательный расчёт", () => {
    expect(
        hasFrozenHourlySettlement(
            makeSettledOrder()
        )
    ).toBe(true);
});

test("не использует окончательную сумму без соглашения", () => {
    expect(
        getDisplayedPriceKopecks(
            makeSettledOrder({
                hourlyAgreement: null,
            })
        )
    ).toBeNull();
});

test("не использует сумму без сохранённого расчёта", () => {
    expect(
        getDisplayedPriceKopecks(
            makeSettledOrder({
                hourlySettlement: null,
            })
        )
    ).toBeNull();
});

test("не использует расчёт без окончательной суммы", () => {
    expect(
        getDisplayedPriceKopecks(
            makeSettledOrder({
                settledPriceKopecks: null,
            })
        )
    ).toBeNull();
});

test("не отображает несовпадающую окончательную стоимость", () => {
    expect(
        getDisplayedPriceKopecks(
            makeSettledOrder({
                settledPriceKopecks: 420001,
            })
        )
    ).toBeNull();
});

test("не использует окончательную стоимость без времени завершения", () => {
    expect(
        getDisplayedPriceKopecks(
            makeSettledOrder({
                workEndedAt: null,
            })
        )
    ).toBeNull();
});

test("завершённый почасовой заказ не подменяет отсутствующий расчёт минимумом", () => {
    expect(
        getDisplayedPriceKopecks(
            makeHourlyOrder({
                status: "completed",
            })
        )
    ).toBeNull();
});

test("остановленный почасовой заказ требует окончательного расчёта", () => {
    expect(
        getDisplayedPriceKopecks(
            makeHourlyOrder({
                workEndedAt:
                    "2026-11-30T13:00:00.000Z",
            })
        )
    ).toBeNull();
});

test("форматирует рубли с копейками", () => {
    expect(
        formatOrderDisplayPrice(
            makeOrder({
                finalPriceKopecks: 380001,
            })
        )
    ).toMatch(/3\s*800,01\s*₽/);
});

test("поддерживает отображение без группировки тысяч", () => {
    expect(
        formatOrderDisplayPrice(
            makeSettledOrder(),
            { grouped: false }
        )
    ).toBe("4200 ₽");
});

test("отображает прочерк при недоступной стоимости", () => {
    expect(
        formatOrderDisplayPrice(null)
    ).toBe("—");
});

test("не изменяет исходные данные заказа", () => {
    const order =
        makeSettledOrder();

    const before =
        JSON.stringify(order);

    getDisplayedPriceKopecks(order);

    expect(
        JSON.stringify(order)
    ).toBe(before);
});
