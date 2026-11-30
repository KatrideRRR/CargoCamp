const test = require("node:test");
const assert = require("node:assert/strict");

const {
    buildHourlyAgreement,
} = require("../services/hourlyAgreementService");

const {
    validateHourlyAgreement,
    calculateHourlySettlement,
} = require("../services/hourlySettlementService");

const START = Date.parse(
    "2026-11-29T10:00:00.000Z"
);

function agreement(price = 300000, overrides = {}) {
    return buildHourlyAgreement({
        agreedPriceKopecks: price,

        serviceDetails: {
            pricingCalculator: "cargo_hourly",
            pricingMinimumHours: 2,
            pricingFirstHourPrice: 1500,
            pricingNextHourPrice: 1000,
            pricingConfigVersion: 1,

            ...overrides,
        },
    });
}

function settle(minutes, terms = agreement()) {
    return calculateHourlySettlement({
        agreement: terms,

        workStartedAt:
            new Date(START),

        workEndedAt:
            new Date(START + minutes * 60000),
    });
}

const scenarios = [
    [1,   2,   300000],
    [30,  2,   300000],
    [60,  2,   300000],
    [90,  2,   300000],
    [119, 2,   300000],
    [120, 2,   300000],
    [121, 2.5, 360000],
    [150, 2.5, 360000],
    [151, 3,   420000],
    [180, 3,   420000],
    [181, 3.5, 480000],
    [210, 3.5, 480000],
    [211, 4,   540000],
    [240, 4,   540000],
    [300, 5,   660000],
];

for (const [minutes, hours, price] of scenarios) {
    test(
        `${minutes} мин: ${hours} ч, ${price} коп.`,
        () => {
            const result = settle(minutes);

            assert.equal(
                result.actualMinutes,
                minutes
            );

            assert.equal(
                result.billedHours,
                hours
            );

            assert.equal(
                result.totalPriceKopecks,
                price
            );

            assert.equal(
                result.agreedMinimumPriceKopecks,
                300000
            );
        }
    );
}

test("сохраняет согласованную стоимость до копейки", () => {
    const terms = agreement(250001);

    for (const minutes of [1, 60, 119, 120]) {
        const result = settle(minutes, terms);

        assert.equal(
            result.totalPriceKopecks,
            250001
        );

        assert.equal(
            result.excessPriceKopecks,
            0
        );
    }
});

test("добавляет стоимость только сверх минимума", () => {
    const terms = agreement(250001);
    const result = settle(150, terms);

    const expectedExtra = Math.round(
        terms.nextHourPriceKopecks / 2
    );

    assert.equal(
        result.totalPriceKopecks,
        250001 + expectedExtra
    );

    assert.equal(result.excessHalfHourBlocks, 1);
    assert.equal(result.excessHours, 0.5);
});

test("поддерживает уменьшенную согласованную цену", () => {
    const result = settle(
        180,
        agreement(200000)
    );

    assert.equal(
        result.totalPriceKopecks,
        280000
    );
});

test("поддерживает увеличенную согласованную цену", () => {
    const result = settle(
        180,
        agreement(400000)
    );

    assert.equal(
        result.totalPriceKopecks,
        560000
    );
});

test("поддерживает минимальный период один час", () => {
    const terms = agreement(150000, {
        pricingMinimumHours: 1,
    });

    assert.equal(
        settle(45, terms).totalPriceKopecks,
        150000
    );

    assert.equal(
        settle(61, terms).totalPriceKopecks,
        200000
    );
});

test("поддерживает минимальный период 2,5 часа", () => {
    const terms = agreement(300000, {
        pricingMinimumHours: 2.5,
    });

    assert.equal(
        settle(120, terms).totalPriceKopecks,
        300000
    );

    assert.equal(
        settle(150, terms).totalPriceKopecks,
        300000
    );

    assert.equal(
        settle(151, terms).totalPriceKopecks,
        350000
    );
});

test("поддерживает почасовую работу грузчиков", () => {
    const terms = agreement(300000, {
        pricingCalculator: "loaders",
    });

    const result = settle(180, terms);

    assert.equal(result.calculator, "loaders");
    assert.equal(result.totalPriceKopecks, 420000);
});

test("не изменяет исходное соглашение", () => {
    const terms = agreement();
    const snapshot = JSON.stringify(terms);

    settle(180, terms);

    assert.equal(
        JSON.stringify(terms),
        snapshot
    );
});

test("при повторном расчёте возвращает тот же результат", () => {
    const terms = agreement();

    assert.deepEqual(
        settle(181, terms),
        settle(181, terms)
    );
});

test("результат содержит серверные даты работы", () => {
    const result = settle(180);

    assert.equal(
        result.workStartedAt,
        "2026-11-29T10:00:00.000Z"
    );

    assert.equal(
        result.workEndedAt,
        "2026-11-29T13:00:00.000Z"
    );

    assert.equal(
        result.durationMs,
        10800000
    );
});

test("результат не допускает случайного изменения", () => {
    assert.equal(
        Object.isFrozen(settle(180)),
        true
    );
});

test("не принимает заказ без тарифного соглашения", () => {
    assert.throws(() => settle(120, null));
    assert.throws(() => settle(120, {}));
});

test("не принимает неподдерживаемую версию соглашения", () => {
    assert.throws(() => settle(120, {
        ...agreement(),
        schemaVersion: 2,
    }));
});

test("не принимает фиксированный режим вместо почасового", () => {
    assert.throws(() => settle(120, {
        ...agreement(),
        mode: "fixed",
    }));
});

test("не принимает изменённый интервал округления", () => {
    assert.throws(() => settle(120, {
        ...agreement(),
        roundingMinutes: 60,
    }));
});

test("не принимает несогласованное минимальное время", () => {
    assert.throws(() => settle(120, {
        ...agreement(),
        minimumHours: 3,
    }));
});

test("не принимает нулевую согласованную стоимость", () => {
    assert.throws(() => settle(120, {
        ...agreement(),
        agreedMinimumPriceKopecks: 0,
    }));
});

test("не принимает отрицательный почасовой тариф", () => {
    assert.throws(() => settle(120, {
        ...agreement(),
        nextHourPriceKopecks: -100,
    }));
});

test("не принимает нулевую или отрицательную длительность", () => {
    assert.throws(() => settle(0));
    assert.throws(() => settle(-1));
});

test("отклоняет переполнение итоговой суммы", () => {
    assert.throws(() => settle(180, {
        ...agreement(),
        agreedMinimumPriceKopecks: 2147483647,
    }));
});

test("валидирует корректное соглашение", () => {
    const terms = agreement();

    assert.equal(
        validateHourlyAgreement(terms),
        terms
    );
});


test(
    "не отклоняет допустимую согласованную стоимость из-за промежуточного расчёта",
    () => {
        const terms = agreement(
            2147483647,
            {
                pricingMinimumHours: 2,
                pricingFirstHourPrice: 1,
                pricingNextHourPrice: 1,
            }
        );

        const result = settle(60, terms);

        assert.equal(
            result.totalPriceKopecks,
            2147483647
        );

        assert.equal(
            result.excessPriceKopecks,
            0
        );
    }
);

test(
    "отклоняет реальное переполнение согласованной стоимости",
    () => {
        const terms = agreement(
            2147483647
        );

        assert.throws(
            () => settle(121, terms)
        );
    }
);

test(
    "согласованная минимальная цена не зависит от округления первого часа",
    () => {
        const terms = agreement(
            250001
        );

        assert.equal(
            settle(120, terms).totalPriceKopecks,
            250001
        );

        assert.equal(
            settle(121, terms).totalPriceKopecks,
            250001 +
                Math.round(
                    terms.nextHourPriceKopecks / 2
                )
        );
    }
);
