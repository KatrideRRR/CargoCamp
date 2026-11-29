const test = require("node:test");
const assert = require("node:assert/strict");

const {
    calculateHourlyCompletionPrice,
    isHourlyCalculator,
    MAX_PRICE_KOPECKS,
} = require(
    "../services/hourlyCompletionPriceService"
);

const START = Date.parse(
    "2026-11-29T10:00:00.000Z"
);

function calculate(minutes, overrides = {}) {
    return calculateHourlyCompletionPrice({
        calculator: "cargo_hourly",

        workStartedAt:
            new Date(START),

        workEndedAt:
            new Date(START + minutes * 60000),

        firstHourPriceKopecks: 150000,

        nextHourPriceKopecks: 100000,

        minimumHalfHourBlocks: 2,

        ...overrides,
    });
}

const scenarios = [
    [1,   1,   150000],
    [15,  1,   150000],
    [30,  1,   150000],
    [59,  1,   150000],
    [60,  1,   150000],
    [61,  1.5, 200000],
    [90,  1.5, 200000],
    [91,  2,   250000],
    [120, 2,   250000],
    [121, 2.5, 300000],
    [145, 2.5, 300000],
    [150, 2.5, 300000],
    [151, 3,   350000],
    [180, 3,   350000],
    [190, 3.5, 400000],
    [240, 4,   450000],
    [480, 8,   850000],
];

for (const [minutes, hours, price] of scenarios) {
    test(
        `${minutes} мин: ${hours} оплачиваемых ч`,
        () => {
            const result = calculate(minutes);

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
                result.firstHourPriceKopecks,
                150000
            );
        }
    );
}

test("учитывает минимум два часа", () => {
    const result = calculate(20, {
        minimumHalfHourBlocks: 4,
    });

    assert.equal(result.billedHours, 2);
    assert.equal(result.totalPriceKopecks, 250000);
});

test("учитывает минимум три часа", () => {
    const result = calculate(75, {
        minimumHalfHourBlocks: 6,
    });

    assert.equal(result.billedHours, 3);
    assert.equal(result.totalPriceKopecks, 350000);
});

test("учитывает дробный минимальный период", () => {
    const result = calculate(20, {
        minimumHalfHourBlocks: 5,
    });

    assert.equal(result.billedHours, 2.5);
    assert.equal(result.totalPriceKopecks, 300000);
});

test("не повторяет разовое начисление первого часа", () => {
    const result = calculate(180, {
        firstHourPriceKopecks: 250000,
        nextHourPriceKopecks: 100000,
    });

    assert.equal(result.extraPriceKopecks, 200000);
    assert.equal(result.totalPriceKopecks, 450000);
});

test("поддерживает почасовую работу грузчиков", () => {
    const result = calculate(90, {
        calculator: "loaders",
    });

    assert.equal(result.totalPriceKopecks, 200000);
});

test("округляет половину копейки только в итоге", () => {
    const result = calculate(90, {
        nextHourPriceKopecks: 100001,
    });

    assert.equal(result.extraPriceKopecks, 50001);
    assert.equal(result.totalPriceKopecks, 200001);
});

test("не накапливает округление отдельных блоков", () => {
    const result = calculate(120, {
        nextHourPriceKopecks: 100001,
    });

    assert.equal(result.extraPriceKopecks, 100001);
    assert.equal(result.totalPriceKopecks, 250001);
});

test("одна миллисекунда сверх часа округляется вверх", () => {
    const result = calculate(60, {
        workEndedAt:
            new Date(START + 3600001),
    });

    assert.equal(result.billedHours, 1.5);
    assert.equal(result.totalPriceKopecks, 200000);
});

test("сохраняет неизменяемые даты расчёта", () => {
    const result = calculate(90);

    assert.equal(
        result.workStartedAt,
        "2026-11-29T10:00:00.000Z"
    );

    assert.equal(
        result.workEndedAt,
        "2026-11-29T11:30:00.000Z"
    );

    assert.equal(result.durationMs, 5400000);
});

test("различает почасовые и фиксированные услуги", () => {
    assert.equal(isHourlyCalculator("cargo_hourly"), true);
    assert.equal(isHourlyCalculator("loaders"), true);
    assert.equal(isHourlyCalculator("cargo_distance"), false);
    assert.equal(isHourlyCalculator(null), false);
});

test("отклоняет неподдерживаемый калькулятор", () => {
    assert.throws(() => calculate(60, {
        calculator: "cargo_distance",
    }));
});

test("отклоняет нулевую продолжительность", () => {
    assert.throws(() => calculate(0));
});

test("отклоняет отрицательную продолжительность", () => {
    assert.throws(() => calculate(-10));
});

for (const value of [
    null,
    undefined,
    "",
    "invalid-date",
    0,
]) {
    test(
        `отклоняет некорректное время: ${String(value)}`,
        () => {
            assert.throws(() => calculate(60, {
                workStartedAt: value,
            }));

            assert.throws(() => calculate(60, {
                workEndedAt: value,
            }));
        }
    );
}

for (const value of [
    0,
    -1,
    12.5,
    NaN,
    Infinity,
    null,
    "100000",
]) {
    test(
        `отклоняет некорректный тариф: ${String(value)}`,
        () => {
            assert.throws(() => calculate(60, {
                firstHourPriceKopecks: value,
            }));

            assert.throws(() => calculate(60, {
                nextHourPriceKopecks: value,
            }));
        }
    );
}

for (const value of [0, 1, -2, 2.5, NaN, "2"]) {
    test(
        `отклоняет некорректный минимум: ${String(value)}`,
        () => {
            assert.throws(() => calculate(60, {
                minimumHalfHourBlocks: value,
            }));
        }
    );
}

test("допускает максимально разрешённую стоимость", () => {
    const result = calculate(60, {
        firstHourPriceKopecks: MAX_PRICE_KOPECKS,
    });

    assert.equal(
        result.totalPriceKopecks,
        MAX_PRICE_KOPECKS
    );
});

test("отклоняет переполнение итоговой стоимости", () => {
    assert.throws(() => calculate(120, {
        firstHourPriceKopecks: MAX_PRICE_KOPECKS,
    }));
});

test("повторный расчёт даёт идентичный результат", () => {
    assert.deepEqual(
        calculate(145),
        calculate(145)
    );
});
