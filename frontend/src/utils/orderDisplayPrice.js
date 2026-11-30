const MAX_PRICE_KOPECKS = 2147483647;

function isValidPrice(value) {
    return (
        Number.isSafeInteger(value) &&
        value > 0 &&
        value <= MAX_PRICE_KOPECKS
    );
}

export function hasHourlyAgreement(order) {
    return order?.hourlyAgreement != null;
}

export function hasFrozenHourlySettlement(order) {
    if (
        !hasHourlyAgreement(order) ||
        !order.workEndedAt ||
        !order.hourlySettlement ||
        !isValidPrice(order.settledPriceKopecks)
    ) {
        return false;
    }

    return (
        order.hourlySettlement.payablePriceKopecks ===
            order.settledPriceKopecks
    );
}

export function getDisplayedPriceKopecks(order) {
    if (!order) {
        return null;
    }

    const hasSettlement =
        order.hourlySettlement != null;

    const hasStoredPrice =
        order.settledPriceKopecks != null;

    if (
        hasSettlement ||
        hasStoredPrice ||
        (
            hasHourlyAgreement(order) &&
            (
                order.workEndedAt ||
                order.status === "completed"
            )
        )
    ) {
        return hasFrozenHourlySettlement(order)
            ? order.settledPriceKopecks
            : null;
    }

    const agreedPrice =
        Number(order.finalPriceKopecks ?? 0);

    if (agreedPrice !== 0) {
        return isValidPrice(agreedPrice)
            ? agreedPrice
            : null;
    }

    const legacyPrice =
        Math.round(
            Number(order.proposedSum || 0) * 100
        );

    return isValidPrice(legacyPrice)
        ? legacyPrice
        : null;
}

export function formatOrderDisplayPrice(
    order,
    {
        grouped = true,
    } = {}
) {
    const kopecks =
        getDisplayedPriceKopecks(order);

    if (kopecks == null) {
        return "—";
    }

    return (
        (kopecks / 100).toLocaleString(
            "ru-RU",

            {
                useGrouping: grouped,
                maximumFractionDigits: 2,
            }
        ) + " ₽"
    );
}
