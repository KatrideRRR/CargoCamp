const MAX_PRICE_KOPECKS = 2147483647;

function validPrice(value) {
    return (
        Number.isSafeInteger(value) &&
        value > 0 &&
        value <= MAX_PRICE_KOPECKS
    );
}

export function formatAdminMoney(kopecks) {
    if (
        !Number.isSafeInteger(kopecks) ||
        kopecks < 0 ||
        kopecks > MAX_PRICE_KOPECKS
    ) {
        return "—";
    }

    return (
        (kopecks / 100).toLocaleString(
            "ru-RU",

            {
                maximumFractionDigits: 2,
            }
        ) + " ₽"
    );
}

export function getOrderFinancialSummary(order) {
    if (!order) {
        return null;
    }

    const agreement =
        order.hourlyAgreement;

    const settlement =
        order.hourlySettlement;

    const isHourly =
        agreement != null;

    const savedAgreedPrice =
        Number(order.finalPriceKopecks ?? 0);

    const legacyPrice =
        Math.round(
            Number(order.proposedSum || 0) * 100
        );

    const agreedPrice =
        savedAgreedPrice !== 0
            ? (
                validPrice(savedAgreedPrice)
                    ? savedAgreedPrice
                    : null
            )
            : (
                validPrice(legacyPrice)
                    ? legacyPrice
                    : null
            );

    const hasSettlement =
        settlement != null ||
        order.settledPriceKopecks != null;

    const frozen =
        isHourly &&
        Boolean(order.workEndedAt) &&
        settlement != null &&
        validPrice(order.settledPriceKopecks) &&
        settlement.payablePriceKopecks ===
            order.settledPriceKopecks;

    const settlementRequired =
        isHourly &&
        (
            Boolean(order.workEndedAt) ||
            order.status === "completed"
        );

    const inconsistent =
        (hasSettlement || settlementRequired) &&
        !frozen;

    const commission =
        order.commissionAmountKopecks;

    return {
        isHourly,

        frozen: Boolean(frozen),

        inconsistent,

        agreedPriceKopecks:
            agreedPrice,

        payablePriceKopecks:
            inconsistent
                ? null
                : frozen
                    ? order.settledPriceKopecks
                    : agreedPrice,

        minimumHours:
            agreement?.minimumHours ?? null,

        nextHourPriceKopecks:
            agreement?.nextHourPriceKopecks ?? null,

        billedHours:
            frozen
                ? settlement.billedHours
                : null,

        excessHours:
            frozen
                ? settlement.excessHours
                : null,

        excessPriceKopecks:
            frozen
                ? settlement.excessPriceKopecks
                : null,

        commissionKopecks:
            Number.isSafeInteger(commission) &&
            commission >= 0
                ? commission
                : null,

        commissionAccruedAt:
            order.commissionAccruedAt || null,
    };
}
