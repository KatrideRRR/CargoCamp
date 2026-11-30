const test = require("node:test");
const assert = require("node:assert/strict");

const {
    buildHourlyAgreement,
} = require("../services/hourlyAgreementService");

const {
    getAgreedPriceKopecks,
    buildHourlyPayablePrice,
    getOrderPayablePriceKopecks,
} = require("../services/orderPayablePriceService");

const agreement = buildHourlyAgreement({
    agreedPriceKopecks: 300000,

    serviceDetails: {
        pricingCalculator: "cargo_hourly",
        pricingMinimumHours: 2,
        pricingFirstHourPrice: 1500,
        pricingNextHourPrice: 1000,
        pricingConfigVersion: 1,
    },
});

const START =
    "2026-11-29T10:00:00.000Z";

const END =
    "2026-11-29T13:00:00.000Z";

function createSettledOrder(
    agreedPrice = 300000
) {
    const settlement = buildHourlyPayablePrice({
        agreement,

        agreedPriceKopecks:
            agreedPrice,

        workStartedAt: START,

        workEndedAt: END,
    });

    return {
        finalPriceKopecks: agreedPrice,

        proposedSum:
            agreedPrice / 100,

        hourlyAgreement: agreement,

        workStartedAt: START,

        workEndedAt: END,

        hourlySettlement: settlement,

        settledPriceKopecks:
            settlement.payablePriceKopecks,
    };
}

test("старый заказ сохраняет фиксированную стоимость", () => {
    assert.equal(
        getOrderPayablePriceKopecks({
            finalPriceKopecks: 150000,
            proposedSum: 1000,
        }),
        150000
    );
});

test("поддерживает старый заказ без finalPriceKopecks", () => {
    assert.equal(
        getOrderPayablePriceKopecks({
            proposedSum: 1500,
        }),
        150000
    );
});

test("поддерживает нулевое старое поле цены", () => {
    assert.equal(
        getOrderPayablePriceKopecks({
            finalPriceKopecks: 0,
            proposedSum: 1500,
        }),
        150000
    );
});

test("не заменяет повреждённую согласованную цену", () => {
    assert.throws(() =>
        getAgreedPriceKopecks({
            finalPriceKopecks: -1,
            proposedSum: 1500,
        })
    );
});

test("сохраняет точную согласованную сумму", () => {
    assert.equal(
        getAgreedPriceKopecks({
            finalPriceKopecks: 150001,
            proposedSum: 1500,
        }),
        150001
    );
});

test("до завершения возвращает согласованную цену", () => {
    assert.equal(
        getOrderPayablePriceKopecks({
            finalPriceKopecks: 300000,
            hourlyAgreement: agreement,
        }),
        300000
    );
});

test("после завершения возвращает почасовую стоимость", () => {
    const order = createSettledOrder();

    assert.equal(
        getOrderPayablePriceKopecks(order),
        420000
    );
});

test("учитывает увеличение цены дополнительными работами", () => {
    const order = createSettledOrder(380000);

    assert.equal(
        order.hourlySettlement.agreedAdjustmentKopecks,
        80000
    );

    assert.equal(
        getOrderPayablePriceKopecks(order),
        500000
    );
});

test("учитывает согласованное уменьшение цены", () => {
    const order = createSettledOrder(280000);

    assert.equal(
        order.hourlySettlement.agreedAdjustmentKopecks,
        -20000
    );

    assert.equal(
        getOrderPayablePriceKopecks(order),
        400000
    );
});

test("не начисляет доплату внутри минимального периода", () => {
    const result = buildHourlyPayablePrice({
        agreement,

        agreedPriceKopecks: 380000,

        workStartedAt: START,

        workEndedAt:
            "2026-11-29T11:00:00.000Z",
    });

    assert.equal(
        result.payablePriceKopecks,
        380000
    );

    assert.equal(
        result.excessPriceKopecks,
        0
    );
});

test("не принимает расчёт без тарифного соглашения", () => {
    const order = createSettledOrder();

    order.hourlyAgreement = null;

    assert.throws(() =>
        getOrderPayablePriceKopecks(order)
    );
});

test("не принимает расчёт без сохранённой итоговой цены", () => {
    const order = createSettledOrder();

    order.settledPriceKopecks = null;

    assert.throws(() =>
        getOrderPayablePriceKopecks(order)
    );
});

test("не принимает итоговую цену без расчёта", () => {
    const order = createSettledOrder();

    order.hourlySettlement = null;

    assert.throws(() =>
        getOrderPayablePriceKopecks(order)
    );
});

test("отклоняет подмену окончательной стоимости", () => {
    const order = createSettledOrder();

    order.settledPriceKopecks += 1;

    assert.throws(() =>
        getOrderPayablePriceKopecks(order)
    );
});

test("отклоняет подмену оплачиваемого времени", () => {
    const order = createSettledOrder();

    order.hourlySettlement = {
        ...order.hourlySettlement,
        billedHours: 10,
    };

    assert.throws(() =>
        getOrderPayablePriceKopecks(order)
    );
});

test("отклоняет изменение времени окончания после расчёта", () => {
    const order = createSettledOrder();

    order.workEndedAt =
        "2026-11-29T14:00:00.000Z";

    assert.throws(() =>
        getOrderPayablePriceKopecks(order)
    );
});

test("отклоняет изменение базовой стоимости после расчёта", () => {
    const order = createSettledOrder();

    order.finalPriceKopecks += 10000;

    assert.throws(() =>
        getOrderPayablePriceKopecks(order)
    );
});

test("отклоняет подмену согласованного тарифа", () => {
    const order = createSettledOrder();

    order.hourlyAgreement = {
        ...agreement,
        nextHourPriceKopecks: 1,
    };

    assert.throws(() =>
        getOrderPayablePriceKopecks(order)
    );
});

test("отклоняет переполнение окончательной суммы", () => {
    assert.throws(() =>
        buildHourlyPayablePrice({
            agreement,

            agreedPriceKopecks:
                2147483647,

            workStartedAt: START,

            workEndedAt: END,
        })
    );
});

test("сохраняет исходные данные заказа", () => {
    const order = createSettledOrder();

    const before = JSON.stringify(order);

    getOrderPayablePriceKopecks(order);

    assert.equal(
        JSON.stringify(order),
        before
    );
});

test("повторная проверка не изменяет стоимость", () => {
    const order = createSettledOrder();

    assert.equal(
        getOrderPayablePriceKopecks(order),
        getOrderPayablePriceKopecks(order)
    );
});
