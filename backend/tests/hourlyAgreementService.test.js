const test = require("node:test");
const assert = require("node:assert/strict");

const {
    buildHourlyAgreement,
} = require("../services/hourlyAgreementService");

const details = {
    pricingCalculator: "cargo_hourly",
    pricingMinimumHours: 2,
    pricingFirstHourPrice: 1500,
    pricingNextHourPrice: 1000,
    pricingConfigVersion: 1,
};

function build(price, overrides = {}) {
    return buildHourlyAgreement({
        serviceDetails: {
            ...details,
            ...overrides,
        },
        agreedPriceKopecks: price,
    });
}

test("сохраняет тариф при совпадении стоимости", () => {
    const result = build(250000);

    assert.equal(result.mode, "hourly");

    assert.equal(
        result.firstHourPriceKopecks,
        150000
    );

    assert.equal(
        result.nextHourPriceKopecks,
        100000
    );

    assert.equal(
        result.agreedMinimumPriceKopecks,
        250000
    );
});

test("пропорционально увеличивает тариф", () => {
    const result = build(300000);

    assert.equal(
        result.firstHourPriceKopecks,
        180000
    );

    assert.equal(
        result.nextHourPriceKopecks,
        120000
    );

    assert.equal(
        result.agreedMinimumPriceKopecks,
        300000
    );
});

test("пропорционально уменьшает тариф", () => {
    const result = build(200000);

    assert.equal(
        result.firstHourPriceKopecks,
        120000
    );

    assert.equal(
        result.nextHourPriceKopecks,
        80000
    );

    assert.equal(
        result.agreedMinimumPriceKopecks,
        200000
    );
});

test("сохраняет согласованную сумму до копейки", () => {
    const result = build(250001);

    assert.equal(
        result.agreedMinimumPriceKopecks,
        250001
    );
});

test("сохраняет минимальные два часа", () => {
    const result = build(300000);

    assert.equal(result.minimumHours, 2);
    assert.equal(result.minimumHalfHourBlocks, 4);
    assert.equal(result.roundingMinutes, 30);
});

test("поддерживает дробный минимальный период", () => {
    const result = build(300000, {
        pricingMinimumHours: 2.5,
    });

    assert.equal(result.minimumHalfHourBlocks, 5);
    assert.equal(result.minimumHours, 2.5);
    assert.equal(result.firstHourPriceKopecks, 150000);
    assert.equal(result.nextHourPriceKopecks, 100000);
});

test("округляет минимум до получасового блока", () => {
    const result = build(300000, {
        pricingMinimumHours: 2.1,
    });

    assert.equal(result.minimumHalfHourBlocks, 5);
});

test("поддерживает услуги грузчиков", () => {
    const result = build(300000, {
        pricingCalculator: "loaders",
    });

    assert.equal(result.calculator, "loaders");
});

test("не изменяет фиксированную стоимость", () => {
    assert.equal(
        build(300000, {
            pricingCalculator: "cargo_distance",
        }),
        null
    );
});

test("поддерживает старые заказы без калькулятора", () => {
    assert.equal(
        buildHourlyAgreement({
            serviceDetails: {},
            agreedPriceKopecks: 250000,
        }),
        null
    );
});

test("поддерживает serviceDetails в JSON", () => {
    const result = buildHourlyAgreement({
        serviceDetails: JSON.stringify(details),
        agreedPriceKopecks: 250000,
    });

    assert.equal(result.minimumHalfHourBlocks, 4);
});

test("не изменяет исходные параметры заказа", () => {
    const original = JSON.stringify(details);

    buildHourlyAgreement({
        serviceDetails: details,
        agreedPriceKopecks: 300000,
    });

    assert.equal(
        JSON.stringify(details),
        original
    );
});

test("создаёт независимый снимок тарифа", () => {
    const source = { ...details };

    const result = buildHourlyAgreement({
        serviceDetails: source,
        agreedPriceKopecks: 250000,
    });

    source.pricingFirstHourPrice = 99999;

    assert.equal(result.firstHourPriceKopecks, 150000);
    assert.equal(Object.isFrozen(result), true);
});

for (const price of [
    0,
    -1,
    null,
    NaN,
    Infinity,
    12.5,
    "250000",
    2147483648,
]) {
    test(
        `отклоняет некорректную сумму: ${String(price)}`,
        () => {
            assert.throws(() => build(price));
        }
    );
}

for (const minimum of [
    0,
    -1,
    0.5,
    null,
    NaN,
    Infinity,
]) {
    test(
        `отклоняет некорректный минимум: ${String(minimum)}`,
        () => {
            assert.throws(() => build(250000, {
                pricingMinimumHours: minimum,
            }));
        }
    );
}

for (const rate of [
    0,
    -1,
    null,
    "",
    NaN,
    Infinity,
    "invalid",
]) {
    test(
        `отклоняет некорректный тариф: ${String(rate)}`,
        () => {
            assert.throws(() => build(250000, {
                pricingFirstHourPrice: rate,
            }));

            assert.throws(() => build(250000, {
                pricingNextHourPrice: rate,
            }));
        }
    );
}

test("повторное согласование детерминировано", () => {
    assert.deepEqual(
        build(300000),
        build(300000)
    );
});
