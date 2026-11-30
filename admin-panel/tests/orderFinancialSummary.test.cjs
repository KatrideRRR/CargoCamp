const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const source = fs.readFileSync(
    path.resolve(
        __dirname,
        "../src/utils/orderFinancialSummary.js"
    ),

    "utf8"
);

const modulePromise = import(
    "data:text/javascript;base64," +
    Buffer.from(source).toString("base64")
);

function makeOrder(overrides = {}) {
    return {
        proposedSum: 3000,

        finalPriceKopecks: 380000,

        status: "active",

        hourlyAgreement: null,
        hourlySettlement: null,
        settledPriceKopecks: null,

        commissionAmountKopecks: 20000,

        commissionAccruedAt:
            "2026-11-30T09:00:00.000Z",

        ...overrides,
    };
}

function makeHourlyOrder(overrides = {}) {
    return makeOrder({
        hourlyAgreement: {
            minimumHours: 2,

            nextHourPriceKopecks:
                120000,
        },

        ...overrides,
    });
}

function makeSettledOrder(overrides = {}) {
    return makeHourlyOrder({
        status: "completed",

        workEndedAt:
            "2026-11-30T13:00:00.000Z",

        hourlySettlement: {
            billedHours: 3,

            excessHours: 1,

            excessPriceKopecks:
                120000,

            payablePriceKopecks:
                500000,
        },

        settledPriceKopecks:
            500000,

        ...overrides,
    });
}

test("фиксированный заказ использует согласованную цену", async () => {
    const {
        getOrderFinancialSummary: summarize,
    } = await modulePromise;

    const result = summarize(makeOrder());

    assert.equal(result.isHourly, false);
    assert.equal(result.agreedPriceKopecks, 380000);
    assert.equal(result.payablePriceKopecks, 380000);
    assert.equal(result.commissionKopecks, 20000);
});

test("поддерживает старые заказы", async () => {
    const {
        getOrderFinancialSummary: summarize,
    } = await modulePromise;

    const result = summarize(
        makeOrder({
            finalPriceKopecks: null,
        })
    );

    assert.equal(
        result.agreedPriceKopecks,
        300000
    );
});

test("почасовой заказ до фиксации сохраняет согласованную стоимость", async () => {
    const {
        getOrderFinancialSummary: summarize,
    } = await modulePromise;

    const result =
        summarize(makeHourlyOrder());

    assert.equal(result.isHourly, true);
    assert.equal(result.frozen, false);
    assert.equal(result.agreedPriceKopecks, 380000);
    assert.equal(result.minimumHours, 2);
    assert.equal(result.nextHourPriceKopecks, 120000);
});

test("разделяет согласованную и окончательную стоимость", async () => {
    const {
        getOrderFinancialSummary: summarize,
    } = await modulePromise;

    const result =
        summarize(makeSettledOrder());

    assert.equal(result.frozen, true);
    assert.equal(result.inconsistent, false);
    assert.equal(result.agreedPriceKopecks, 380000);
    assert.equal(result.payablePriceKopecks, 500000);
    assert.equal(result.excessPriceKopecks, 120000);
    assert.equal(result.billedHours, 3);
    assert.equal(result.excessHours, 1);
});

test("комиссия не увеличивается при отображении дополнительного времени", async () => {
    const {
        getOrderFinancialSummary: summarize,
    } = await modulePromise;

    assert.equal(
        summarize(makeSettledOrder()).commissionKopecks,

        20000
    );
});

test("не подменяет повреждённый окончательный расчёт согласованной суммой", async () => {
    const {
        getOrderFinancialSummary: summarize,
    } = await modulePromise;

    const result = summarize(
        makeSettledOrder({
            settledPriceKopecks: 500001,
        })
    );

    assert.equal(result.inconsistent, true);
    assert.equal(result.frozen, false);
    assert.equal(result.payablePriceKopecks, null);
});

test("отклоняет отсутствие окончательного расчёта", async () => {
    const {
        getOrderFinancialSummary: summarize,
    } = await modulePromise;

    const result = summarize(
        makeSettledOrder({
            hourlySettlement: null,
        })
    );

    assert.equal(result.inconsistent, true);
    assert.equal(result.payablePriceKopecks, null);
});

test("отклоняет окончательную стоимость без соглашения", async () => {
    const {
        getOrderFinancialSummary: summarize,
    } = await modulePromise;

    const result = summarize(
        makeSettledOrder({
            hourlyAgreement: null,
        })
    );

    assert.equal(result.inconsistent, true);
    assert.equal(result.payablePriceKopecks, null);
});

test("поддерживает нулевую комиссию Premium", async () => {
    const {
        getOrderFinancialSummary: summarize,
    } = await modulePromise;

    assert.equal(
        summarize(
            makeOrder({
                commissionAmountKopecks: 0,
            })
        ).commissionKopecks,

        0
    );
});

test("форматирует стоимость с точностью до копейки", async () => {
    const {
        formatAdminMoney,
    } = await modulePromise;

    assert.match(
        formatAdminMoney(380001),

        /3\s*800,01\s*₽/
    );
});

test("отображает недоступную стоимость прочерком", async () => {
    const {
        formatAdminMoney,
    } = await modulePromise;

    assert.equal(formatAdminMoney(null), "—");
    assert.equal(formatAdminMoney(-1), "—");
});

test("отображает нулевую комиссию корректно", async () => {
    const {
        formatAdminMoney,
    } = await modulePromise;

    assert.equal(formatAdminMoney(0), "0 ₽");
});
