const HALF_HOUR_MS = 30 * 60 * 1000;

const MAX_PRICE_KOPECKS = 2147483647;

const HOURLY_CALCULATORS = Object.freeze([
    "cargo_hourly",
    "loaders",
]);

function isHourlyCalculator(value) {
    return HOURLY_CALCULATORS.includes(value);
}

function requirePositiveInteger(value, name) {
    if (
        !Number.isSafeInteger(value) ||
        value <= 0
    ) {
        throw new Error(
            `Некорректное значение: ${name}`
        );
    }

    return value;
}

function parseTimestamp(value, name) {
    if (
        !(value instanceof Date) &&
        (
            typeof value !== "string" ||
            !value.trim()
        )
    ) {
        throw new Error(
            `Не указано время: ${name}`
        );
    }

    const timestamp = new Date(value).getTime();

    if (!Number.isSafeInteger(timestamp)) {
        throw new Error(
            `Некорректное время: ${name}`
        );
    }

    return timestamp;
}

function calculateHourlyDuration({
    workStartedAt,
    workEndedAt,
    minimumHalfHourBlocks = 2,
}) {
    const start = parseTimestamp(
        workStartedAt,
        "начало работы"
    );

    const end = parseTimestamp(
        workEndedAt,
        "окончание работы"
    );

    if (end <= start) {
        throw new Error(
            "Окончание работы должно быть позже начала"
        );
    }

    const minimum = requirePositiveInteger(
        minimumHalfHourBlocks,
        "минимальное оплачиваемое время"
    );

    if (minimum < 2) {
        throw new Error(
            "Минимальное время не может быть меньше часа"
        );
    }

    const durationMs = end - start;

    if (!Number.isSafeInteger(durationMs)) {
        throw new Error(
            "Продолжительность выходит за допустимые пределы"
        );
    }

    const actualHalfHourBlocks = Math.ceil(
        durationMs / HALF_HOUR_MS
    );

    const billedHalfHourBlocks = Math.max(
        minimum,
        actualHalfHourBlocks
    );

    return {
        workStartedAt:
            new Date(start).toISOString(),

        workEndedAt:
            new Date(end).toISOString(),

        durationMs,

        actualMinutes:
            Math.ceil(durationMs / 60000),

        minimumHalfHourBlocks:
            minimum,

        billedHalfHourBlocks,

        billedHours:
            billedHalfHourBlocks / 2,
    };
}


function calculateHourlyCompletionPrice({
    calculator,
    workStartedAt,
    workEndedAt,
    firstHourPriceKopecks,
    nextHourPriceKopecks,
    minimumHalfHourBlocks = 2,
}) {
    if (!isHourlyCalculator(calculator)) {
        throw new Error(
            "Заказ не поддерживает почасовой расчёт"
        );
    }

    const duration = calculateHourlyDuration({
        workStartedAt,
        workEndedAt,
        minimumHalfHourBlocks,
    });

    const first = requirePositiveInteger(
        firstHourPriceKopecks,
        "тариф первого часа"
    );

    const next = requirePositiveInteger(
        nextHourPriceKopecks,
        "тариф последующих часов"
    );

    if (
        first > MAX_PRICE_KOPECKS ||
        next > MAX_PRICE_KOPECKS
    ) {
        throw new Error(
            "Тариф превышает допустимую стоимость"
        );
    }

    const {
        billedHalfHourBlocks,
    } = duration;

    const extraHalfHourBlocks = Math.max(
        0,
        billedHalfHourBlocks - 2
    );

    // Целочисленный расчёт в копейках.
    // При нечётном тарифе округляем итоговую
    // стоимость дополнительного времени один раз.

    const extraNumerator =
        BigInt(extraHalfHourBlocks) *
        BigInt(next);

    const extraPrice =
        (extraNumerator + 1n) / 2n;

    const totalPrice =
        BigInt(first) + extraPrice;

    if (
        totalPrice <= 0n ||
        totalPrice > BigInt(MAX_PRICE_KOPECKS)
    ) {
        throw new Error(
            "Итоговая стоимость превышает допустимый диапазон"
        );
    }

    return {
        schemaVersion: 1,

        calculator,

        ...duration,

        extraHalfHourBlocks,

        firstHourPriceKopecks:
            first,

        nextHourPriceKopecks:
            next,

        extraPriceKopecks:
            Number(extraPrice),

        totalPriceKopecks:
            Number(totalPrice),
    };
}

module.exports = {
    HALF_HOUR_MS,
    MAX_PRICE_KOPECKS,
    HOURLY_CALCULATORS,
    isHourlyCalculator,
    calculateHourlyDuration,
    calculateHourlyCompletionPrice,
};
