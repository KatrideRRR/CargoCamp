const {
    calculateHourlyCompletionPrice,
    isHourlyCalculator,
    MAX_PRICE_KOPECKS,
} = require("./hourlyCompletionPriceService");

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

function validateHourlyAgreement(agreement) {
    if (
        !agreement ||
        typeof agreement !== "object" ||
        Array.isArray(agreement) ||
        agreement.schemaVersion !== 1 ||
        agreement.mode !== "hourly" ||
        agreement.roundingMinutes !== 30 ||
        !isHourlyCalculator(agreement.calculator)
    ) {
        throw new Error(
            "Некорректные условия почасовой оплаты"
        );
    }

    const minimum = positiveInteger(
        agreement.minimumHalfHourBlocks,
        "минимальный оплачиваемый период"
    );

    if (
        minimum < 2 ||
        agreement.minimumHours !== minimum / 2
    ) {
        throw new Error(
            "Несогласованное минимальное время"
        );
    }

    positiveInteger(
        agreement.agreedMinimumPriceKopecks,
        "согласованная минимальная стоимость"
    );

    positiveInteger(
        agreement.firstHourPriceKopecks,
        "согласованный первый час"
    );

    positiveInteger(
        agreement.nextHourPriceKopecks,
        "согласованные последующие часы"
    );

    return agreement;
}

function calculateHourlySettlement({
    agreement,
    workStartedAt,
    workEndedAt,
}) {
    const terms =
        validateHourlyAgreement(agreement);

    /*
     * Используем общий калькулятор для определения
     * продолжительности и оплачиваемых блоков.
     */

    const calculation =
        calculateHourlyCompletionPrice({
            calculator: terms.calculator,

            workStartedAt,

            workEndedAt,

            firstHourPriceKopecks:
                terms.firstHourPriceKopecks,

            nextHourPriceKopecks:
                terms.nextHourPriceKopecks,

            minimumHalfHourBlocks:
                terms.minimumHalfHourBlocks,
        });

    const excessHalfHourBlocks =
        Math.max(
            0,
            calculation.billedHalfHourBlocks -
                terms.minimumHalfHourBlocks
        );

    /*
     * Минимальная стоимость согласована сторонами
     * и не пересчитывается из округлённых тарифов.
     *
     * Дополнительное время оплачивается сверх
     * минимального периода.
     */

    const extraNumerator =
        BigInt(excessHalfHourBlocks) *
        BigInt(terms.nextHourPriceKopecks);

    const excessPrice =
        (extraNumerator + 1n) / 2n;

    const totalPrice =
        BigInt(terms.agreedMinimumPriceKopecks) +
        excessPrice;

    if (
        totalPrice <= 0n ||
        totalPrice > BigInt(MAX_PRICE_KOPECKS)
    ) {
        throw new Error(
            "Итоговая стоимость выходит за допустимые пределы"
        );
    }

    return Object.freeze({
        schemaVersion: 1,

        mode: "hourly",

        calculator: terms.calculator,

        roundingMinutes: 30,

        workStartedAt:
            calculation.workStartedAt,

        workEndedAt:
            calculation.workEndedAt,

        durationMs:
            calculation.durationMs,

        actualMinutes:
            calculation.actualMinutes,

        minimumHalfHourBlocks:
            terms.minimumHalfHourBlocks,

        minimumHours:
            terms.minimumHours,

        billedHalfHourBlocks:
            calculation.billedHalfHourBlocks,

        billedHours:
            calculation.billedHours,

        agreedMinimumPriceKopecks:
            terms.agreedMinimumPriceKopecks,

        firstHourPriceKopecks:
            terms.firstHourPriceKopecks,

        nextHourPriceKopecks:
            terms.nextHourPriceKopecks,

        excessHalfHourBlocks,

        excessHours:
            excessHalfHourBlocks / 2,

        excessPriceKopecks:
            Number(excessPrice),

        totalPriceKopecks:
            Number(totalPrice),
    });
}

module.exports = {
    validateHourlyAgreement,
    calculateHourlySettlement,
};
