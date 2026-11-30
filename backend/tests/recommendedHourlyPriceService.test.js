const test = require("node:test");
const assert = require("node:assert/strict");

const {
    calculateRecommendedPrice,
} = require("../services/recommendedPriceService");

const loadersConfig = {
    enabled: true,
    calculator: "loaders",

    minimumHours: 2,

    pricePerHelperHour: 500,

    minimumPrice: 0,
    maximumPrice: 300000,

    rangePercent: 10,

    version: 1,
};

function calculateLoaders(
    details = {},
    config = {}
) {
    return calculateRecommendedPrice({
        pricingConfig: {
            ...loadersConfig,
            ...config,
        },

        serviceDetails: {
            helpersCount: 2,
            estimatedHours: 2,
            ...details,
        },
    });
}

test("Грузчики: рассчитывает минимальный период", () => {
    const result = calculateLoaders();

    assert.ok(result);

    assert.equal(result.calculator, "loaders");
    assert.equal(result.pricingModel, "hourly");

    assert.equal(result.recommendedPrice, 2000);

    assert.equal(result.minimumHours, 2);
    assert.equal(result.billedHours, 2);

    assert.equal(result.firstHourPrice, 1000);
    assert.equal(result.nextHourPrice, 1000);

    assert.equal(result.helperHourlyRate, 500);
});

test("Грузчики: учитывает количество исполнителей", () => {
    const result = calculateLoaders({
        helpersCount: 3,
    });

    assert.equal(result.recommendedPrice, 3000);

    assert.equal(result.firstHourPrice, 1500);
    assert.equal(result.nextHourPrice, 1500);
});

test("Грузчики: поддерживает одного исполнителя", () => {
    const result = calculateLoaders({
        helpersCount: 1,
    });

    assert.equal(result.recommendedPrice, 1000);

    assert.equal(result.firstHourPrice, 500);
    assert.equal(result.nextHourPrice, 500);
});

test("Грузчики: учитывает минимальное время тарифа", () => {
    const result = calculateLoaders(
        {},
        {
            minimumHours: 3,
        }
    );

    assert.equal(result.recommendedPrice, 3000);

    assert.equal(result.minimumHours, 3);
    assert.equal(result.billedHours, 3);

    assert.equal(result.nextHourPrice, 1000);
});

test("Грузчики: поддерживает дробный минимальный период", () => {
    const result = calculateLoaders(
        {},
        {
            minimumHours: 2.5,
        }
    );

    assert.equal(result.minimumHours, 2.5);
    assert.equal(result.billedHours, 2.5);

    assert.equal(result.recommendedPrice, 2500);
});

test("Грузчики: рекомендация соответствует минимальному периоду", () => {
    const result = calculateLoaders({
        estimatedHours: 5,
    });

    assert.equal(result.billedHours, 2);
    assert.equal(result.recommendedPrice, 2000);
});

test("Грузчики: формирует диапазон рекомендованной цены", () => {
    const result = calculateLoaders();

    assert.equal(result.minPrice, 1800);
    assert.equal(result.maxPrice, 2200);
});

test("Грузчики: формирует детализацию стоимости", () => {
    const result = calculateLoaders();

    assert.equal(result.breakdown.length, 1);

    assert.equal(
        result.breakdown[0].key,
        "loaders"
    );

    assert.equal(
        result.breakdown[0].amount,
        2000
    );
});

test("Грузчики: сохраняет версию тарифной конфигурации", () => {
    const result = calculateLoaders(
        {},
        { version: 7 }
    );

    assert.equal(result.configVersion, 7);
});

test("Грузчики: отключённый калькулятор не рассчитывает цену", () => {
    assert.equal(
        calculateLoaders(
            {},
            { enabled: false }
        ),
        null
    );
});

for (const helpersCount of [
    0,
    -1,
    undefined,
    "invalid",
]) {
    test(
        `Грузчики: отклоняет количество ${String(helpersCount)}`,
        () => {
            assert.equal(
                calculateLoaders({
                    helpersCount,
                }),
                null
            );
        }
    );
}

for (const estimatedHours of [
    0,
    -1,
    undefined,
    "invalid",
]) {
    test(
        `Грузчики: отклоняет время ${String(estimatedHours)}`,
        () => {
            assert.equal(
                calculateLoaders({
                    estimatedHours,
                }),
                null
            );
        }
    );
}

test("Грузоперевозки: рассчитывает стоимость минимального периода", () => {
    const result = calculateRecommendedPrice({
        pricingConfig: {
            enabled: true,

            calculator: "cargo_hourly",

            minimumHours: 2,

            calloutPrice: 500,
            vehicleHourlyRate: 1000,
            helperHourlyRate: 500,

            minimumPrice: 0,
            maximumPrice: 300000,

            version: 1,
        },

        serviceDetails: {
            helpersRequired: false,
            helpersCount: 0,
        },
    });

    assert.ok(result);

    assert.equal(result.calculator, "cargo_hourly");
    assert.equal(result.pricingModel, "hourly");

    assert.equal(result.minimumHours, 2);
    assert.equal(result.billedHours, 2);

    assert.equal(result.recommendedPrice, 2500);

    assert.equal(result.firstHourPrice, 1500);
    assert.equal(result.nextHourPrice, 1000);
});

test("Рекомендательная стоимость не изменяет исходные данные", () => {
    const pricingConfig = {
        ...loadersConfig,
    };

    const serviceDetails = {
        helpersCount: 2,
        estimatedHours: 2,
    };

    const originalConfig =
        JSON.stringify(pricingConfig);

    const originalDetails =
        JSON.stringify(serviceDetails);

    calculateRecommendedPrice({
        pricingConfig,
        serviceDetails,
    });

    assert.equal(
        JSON.stringify(pricingConfig),
        originalConfig
    );

    assert.equal(
        JSON.stringify(serviceDetails),
        originalDetails
    );
});
