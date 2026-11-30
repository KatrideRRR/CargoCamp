const test = require("node:test");
const assert = require("node:assert/strict");

const {
    buildHourlyRequestQuote,
    assertHourlyRequestQuote,
} = require("../services/hourlyRequestQuoteService");

function makeOrder(overrides = {}) {
    return {
        id: 101,
        creatorId: 10,
        executorId: null,

        status: "pending",

        paymentType: "cash",

        creatorHidden: false,
        adminDeleted: false,

        serviceDetails: {
            pricingCalculator: "cargo_hourly",
            pricingMinimumHours: 2,
            pricingFirstHourPrice: 1500,
            pricingNextHourPrice: 1000,
            pricingConfigVersion: 1,
        },

        ...overrides,
    };
}

function quote(
    order = makeOrder(),
    proposedSum = 3000,
    executorId = 20
) {
    return buildHourlyRequestQuote({
        order,
        executorId,
        proposedSum,
    });
}

test("формирует точные условия почасового отклика", () => {
    const result = quote();

    assert.equal(result.orderId, 101);
    assert.equal(result.executorId, 20);

    assert.equal(
        result.agreement.agreedMinimumPriceKopecks,
        300000
    );

    assert.equal(
        result.agreement.minimumHours,
        2
    );

    assert.equal(
        result.agreement.nextHourPriceKopecks,
        120000
    );

    assert.match(
        result.quoteHash,
        /^[a-f0-9]{64}$/
    );
});

test("одинаковые условия имеют одинаковый хеш", () => {
    assert.equal(
        quote().quoteHash,
        quote().quoteHash
    );
});

test("изменение стоимости изменяет хеш", () => {
    assert.notEqual(
        quote(makeOrder(), 3000).quoteHash,
        quote(makeOrder(), 3500).quoteHash
    );
});

test("хеш привязан к конкретному заказу", () => {
    assert.notEqual(
        quote(makeOrder({ id: 101 })).quoteHash,
        quote(makeOrder({ id: 102 })).quoteHash
    );
});

test("хеш привязан к исполнителю", () => {
    assert.notEqual(
        quote(makeOrder(), 3000, 20).quoteHash,
        quote(makeOrder(), 3000, 21).quoteHash
    );
});

test("изменение тарифной конфигурации изменяет хеш", () => {
    const order = makeOrder();

    const before = quote(order);

    order.serviceDetails.pricingConfigVersion = 2;

    const after = quote(order);

    assert.notEqual(
        before.quoteHash,
        after.quoteHash
    );
});

test("принимает подтверждение актуальных условий", () => {
    const order = makeOrder();
    const result = quote(order);

    const accepted = assertHourlyRequestQuote({
        order,
        executorId: 20,
        proposedSum: 3000,
        acceptedQuoteHash: result.quoteHash,
    });

    assert.deepEqual(accepted, result);
});

test("отклоняет подтверждение другой суммы", () => {
    const order = makeOrder();
    const result = quote(order);

    assert.throws(
        () => assertHourlyRequestQuote({
            order,
            executorId: 20,
            proposedSum: 3500,
            acceptedQuoteHash: result.quoteHash,
        }),
        { httpStatus: 409 }
    );
});

test("отклоняет устаревшие условия тарифа", () => {
    const order = makeOrder();
    const result = quote(order);

    order.serviceDetails.pricingNextHourPrice = 2000;

    assert.throws(
        () => assertHourlyRequestQuote({
            order,
            executorId: 20,
            proposedSum: 3000,
            acceptedQuoteHash: result.quoteHash,
        }),
        { httpStatus: 409 }
    );
});

test("отклоняет отсутствие подтверждения", () => {
    assert.throws(
        () => assertHourlyRequestQuote({
            order: makeOrder(),
            executorId: 20,
            proposedSum: 3000,
        }),
        { httpStatus: 409 }
    );
});

test("запрещает отклик на собственный заказ", () => {
    assert.throws(
        () => quote(makeOrder(), 3000, 10),
        { httpStatus: 403 }
    );
});

test("отклоняет заказ с гарантийной оплатой", () => {
    assert.throws(
        () => quote(makeOrder({
            paymentType: "guarantee",
        })),
        { httpStatus: 409 }
    );
});

for (const status of [
    "active",
    "reserved",
    "completed",
    "expired",
]) {
    test(`отклоняет заказ со статусом ${status}`, () => {
        assert.throws(
            () => quote(makeOrder({ status })),
            { httpStatus: 409 }
        );
    });
}

test("отклоняет заказ с назначенным исполнителем", () => {
    assert.throws(
        () => quote(makeOrder({
            executorId: 30,
        })),
        { httpStatus: 409 }
    );
});

test("отклоняет удалённый заказ", () => {
    assert.throws(
        () => quote(makeOrder({
            adminDeleted: true,
        })),
        { httpStatus: 409 }
    );
});

test("отклоняет скрытый заказ", () => {
    assert.throws(
        () => quote(makeOrder({
            creatorHidden: true,
        })),
        { httpStatus: 409 }
    );
});

for (const proposedSum of [
    0,
    -1,
    0.1,
    300001,
    "",
    "invalid",
    Infinity,
]) {
    test(
        `отклоняет некорректную цену ${String(proposedSum)}`,
        () => {
            assert.throws(
                () => quote(
                    makeOrder(),
                    proposedSum
                ),
                { httpStatus: 400 }
            );
        }
    );
}

test("поддерживает услуги грузчиков", () => {
    const order = makeOrder();

    order.serviceDetails.pricingCalculator =
        "loaders";

    assert.equal(
        quote(order).agreement.calculator,
        "loaders"
    );
});

test("не применяет почасовой режим к фиксированной цене", () => {
    const order = makeOrder();

    order.serviceDetails.pricingCalculator =
        "cargo_distance";

    assert.throws(
        () => quote(order),
        { httpStatus: 409 }
    );
});
