const {
    MAX_PRICE_KOPECKS,
} = require("./hourlyCompletionPriceService");

const {
    validateHourlyAgreement,
    calculateHourlySettlement,
} = require("./hourlySettlementService");

function validPrice(value) {
    return Number.isSafeInteger(value) &&
        value > 0 &&
        value <= MAX_PRICE_KOPECKS;
}

function requirePrice(value, name) {
    if (!validPrice(value)) {
        throw new Error(
            `Некорректная стоимость: ${name}`
        );
    }

    return value;
}

function getAgreedPriceKopecks(order) {
    if (!order) {
        throw new Error("Заказ не указан");
    }

    const saved = Number(
        order.finalPriceKopecks ?? 0
    );

    if (saved !== 0) {
        return requirePrice(
            saved,
            "согласованная сумма"
        );
    }

    const fallback = Math.round(
        Number(order.proposedSum || 0) * 100
    );

    return requirePrice(
        fallback,
        "стоимость заказа"
    );
}

function buildHourlyPayablePrice({
    agreement,
    agreedPriceKopecks,
    workStartedAt,
    workEndedAt,
}) {
    const terms =
        validateHourlyAgreement(agreement);

    const agreed = requirePrice(
        agreedPriceKopecks,
        "стоимость с дополнительными соглашениями"
    );

    const settlement =
        calculateHourlySettlement({
            agreement: terms,
            workStartedAt,
            workEndedAt,
        });

    const adjustmentKopecks =
        agreed -
        terms.agreedMinimumPriceKopecks;

    const total =
        BigInt(agreed) +
        BigInt(settlement.excessPriceKopecks);

    if (
        total <= 0n ||
        total > BigInt(MAX_PRICE_KOPECKS)
    ) {
        throw new Error(
            "Окончательная стоимость выходит за допустимые пределы"
        );
    }

    return Object.freeze({
        ...settlement,

        originalAgreedPriceKopecks:
            terms.agreedMinimumPriceKopecks,

        agreedPriceKopecks:
            agreed,

        agreedAdjustmentKopecks:
            adjustmentKopecks,

        payablePriceKopecks:
            Number(total),
    });
}

function getOrderPayablePriceKopecks(order) {
    const agreed = getAgreedPriceKopecks(order);

    const agreement = order.hourlyAgreement;

    const settlement = order.hourlySettlement;

    const storedPrice = order.settledPriceKopecks;

    const hasAgreement = agreement != null;

    const hasSettlement = settlement != null;

    const hasStoredPrice = storedPrice != null;

    if (!hasAgreement) {
        if (hasSettlement || hasStoredPrice) {
            throw new Error(
                "Почасовой расчёт без согласованных условий"
            );
        }

        return agreed;
    }

    validateHourlyAgreement(agreement);

    if (!hasSettlement && !hasStoredPrice) {
        return agreed;
    }

    if (!hasSettlement || !hasStoredPrice) {
        throw new Error(
            "Почасовой расчёт сохранён не полностью"
        );
    }

    const expected = buildHourlyPayablePrice({
        agreement,

        agreedPriceKopecks:
            agreed,

        workStartedAt:
            order.workStartedAt,

        workEndedAt:
            order.workEndedAt,
    });

    for (const [key, value] of Object.entries(expected)) {
        if (settlement[key] !== value) {
            throw new Error(
                `Несоответствие почасового расчёта: ${key}`
            );
        }
    }

    const finalPrice = requirePrice(
        storedPrice,
        "окончательная сумма"
    );

    if (
        finalPrice !== expected.payablePriceKopecks
    ) {
        throw new Error(
            "Окончательная сумма не совпадает с почасовым расчётом"
        );
    }

    return finalPrice;
}

module.exports = {
    getAgreedPriceKopecks,
    buildHourlyPayablePrice,
    getOrderPayablePriceKopecks,
};
