const {
    isHourlyCalculator,
    MAX_PRICE_KOPECKS,
} = require("./hourlyCompletionPriceService");

function asObject(value) {
    if (
        value &&
        typeof value === "object" &&
        !Array.isArray(value)
    ) {
        return value;
    }

    if (typeof value === "string") {
        try {
            return asObject(JSON.parse(value));
        } catch {
            return {};
        }
    }

    return {};
}

function positiveInteger(value, name) {
    if (
        !Number.isSafeInteger(value) ||
        value <= 0 ||
        value > MAX_PRICE_KOPECKS
    ) {
        throw new Error(
            `Некорректное значение: ${name}`
        );
    }

    return value;
}

function rublesToKopecks(value, name) {
    if (
        !["number", "string"].includes(typeof value) ||
        !String(value).trim()
    ) {
        throw new Error(
            `Некорректный тариф: ${name}`
        );
    }

    const number = Number(value);

    if (!Number.isFinite(number) || number <= 0) {
        throw new Error(
            `Некорректный тариф: ${name}`
        );
    }

    return positiveInteger(
        Math.round(number * 100),
        name
    );
}

function roundDivision(numerator, denominator) {
    return Number(
        (numerator + denominator / 2n) /
        denominator
    );
}

function buildHourlyAgreement({
    serviceDetails,
    agreedPriceKopecks,
}) {
    const details = asObject(serviceDetails);

    const calculator =
        details.pricingCalculator;

    if (!isHourlyCalculator(calculator)) {
        return null;
    }

    const agreed = positiveInteger(
        agreedPriceKopecks,
        "согласованная стоимость"
    );

    const minimumHours = Number(
        details.pricingMinimumHours
    );

    if (
        !Number.isFinite(minimumHours) ||
        minimumHours < 1
    ) {
        throw new Error(
            "Некорректное минимальное время"
        );
    }

    const minimumHalfHourBlocks =
        Math.ceil(minimumHours * 2);

    if (
        !Number.isSafeInteger(
            minimumHalfHourBlocks
        ) ||
        minimumHalfHourBlocks < 2
    ) {
        throw new Error(
            "Некорректное число расчётных блоков"
        );
    }

    const recommendedFirst =
        rublesToKopecks(
            details.pricingFirstHourPrice,
            "первый час"
        );

    const recommendedNext =
        rublesToKopecks(
            details.pricingNextHourPrice,
            "последующие часы"
        );

    const minimumExtraBlocks =
        minimumHalfHourBlocks - 2;

    // Стоимость минимального периода
    // в удвоенных копейках.

    const baseNumerator =
        BigInt(recommendedFirst) * 2n +
        BigInt(minimumExtraBlocks) *
        BigInt(recommendedNext);

    const scaleNumerator =
        BigInt(agreed) * 2n;

    const firstHourPriceKopecks =
        positiveInteger(
            roundDivision(
                BigInt(recommendedFirst) *
                    scaleNumerator,
                baseNumerator
            ),
            "согласованный первый час"
        );

    const nextHourPriceKopecks =
        positiveInteger(
            roundDivision(
                BigInt(recommendedNext) *
                    scaleNumerator,
                baseNumerator
            ),
            "согласованные последующие часы"
        );

    return Object.freeze({
        schemaVersion: 1,

        mode: "hourly",

        calculator,

        roundingMinutes: 30,

        minimumHalfHourBlocks,

        minimumHours:
            minimumHalfHourBlocks / 2,

        agreedMinimumPriceKopecks:
            agreed,

        firstHourPriceKopecks,

        nextHourPriceKopecks,

        recommendedFirstHourPriceKopecks:
            recommendedFirst,

        recommendedNextHourPriceKopecks:
            recommendedNext,

        priceConfigVersion:
            details.pricingConfigVersion ?? null,
    });
}

module.exports = {
    buildHourlyAgreement,
};
