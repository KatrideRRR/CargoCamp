export function isHourlyRequestCandidate(order) {
    if (
        !order ||
        order.paymentType !== "cash" ||
        order.express ||
        order.expressId
    ) {
        return false;
    }

    let details = order.serviceDetails;

    if (typeof details === "string") {
        try {
            details = JSON.parse(details);
        } catch {
            return false;
        }
    }

    if (
        !details ||
        typeof details !== "object"
    ) {
        return false;
    }

    return [
        "cargo_hourly",
        "loaders",
    ].includes(details.pricingCalculator);
}

export function isHourlyRequestUiEnabled() {
    return (
        process.env.REACT_APP_HOURLY_REQUESTS_ENABLED ===
        "true"
    );
}

export function isValidHourlyRequestQuote(
    quote,
    {
        orderId,
        proposedSum,
    }
) {
    if (
        !quote ||
        quote.schemaVersion !== 1 ||
        quote.purpose !== "hourly_request_quote" ||
        quote.paymentType !== "cash" ||
        Number(quote.orderId) !== Number(orderId) ||
        !Number.isSafeInteger(quote.proposedSum) ||
        quote.proposedSum !== Number(proposedSum) ||
        !/^[a-f0-9]{64}$/.test(
            String(quote.quoteHash || "")
        )
    ) {
        return false;
    }

    const agreement = quote.agreement;

    if (
        !agreement ||
        agreement.schemaVersion !== 1 ||
        agreement.mode !== "hourly" ||
        !["cargo_hourly", "loaders"].includes(
            agreement.calculator
        ) ||
        agreement.roundingMinutes !== 30 ||
        !Number.isSafeInteger(
            agreement.minimumHalfHourBlocks
        ) ||
        agreement.minimumHalfHourBlocks < 2 ||
        agreement.minimumHours !==
            agreement.minimumHalfHourBlocks / 2 ||
        agreement.agreedMinimumPriceKopecks !==
            quote.proposedSum * 100
    ) {
        return false;
    }

    return [
        agreement.agreedMinimumPriceKopecks,
        agreement.firstHourPriceKopecks,
        agreement.nextHourPriceKopecks,
    ].every(
        value =>
            Number.isSafeInteger(value) &&
            value > 0 &&
            value <= 2147483647
    );
}

export function getHourlyRequestConsentPayload({
    quote,
    accepted,
    orderId,
    proposedSum,
}) {
    if (
        accepted !== true ||
        !isValidHourlyRequestQuote(
            quote,
            {
                orderId,
                proposedSum,
            }
        )
    ) {
        throw new Error(
            "Подтвердите актуальные условия почасовой оплаты"
        );
    }

    return {
        acceptHourlyTerms: true,
        acceptedQuoteHash: quote.quoteHash,
    };
}

export function formatHourlyMoney(kopecks) {
    if (
        !Number.isSafeInteger(kopecks) ||
        kopecks < 0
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
