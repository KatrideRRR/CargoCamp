import {
    isValidHourlyRequestQuote,
} from "./hourlyRequestQuote";

export function hasHourlyDebtRequest(request) {
    return Boolean(
        request &&
        (
            request.acceptHourlyTerms === true ||
            request.acceptedQuoteHash != null ||
            request.hourlyAgreement != null
        )
    );
}

export function isValidHourlyDebtRequest(request) {
    if (
        !request ||
        request.acceptHourlyTerms !== true ||
        !Number.isSafeInteger(
            Number(request.orderId)
        ) ||
        Number(request.orderId) <= 0 ||
        !Number.isSafeInteger(
            Number(request.proposedSum)
        ) ||
        Number(request.proposedSum) < 1 ||
        Number(request.proposedSum) > 300000
    ) {
        return false;
    }

    return isValidHourlyRequestQuote(
        {
            schemaVersion: 1,

            purpose: "hourly_request_quote",

            paymentType: "cash",

            orderId: request.orderId,

            proposedSum:
                Number(request.proposedSum),

            quoteHash:
                request.acceptedQuoteHash,

            agreement:
                request.hourlyAgreement,
        },
        {
            orderId: request.orderId,

            proposedSum:
                Number(request.proposedSum),
        }
    );
}

export function buildDebtPaymentRequest(request) {
    if (request == null) {
        return null;
    }

    if (!hasHourlyDebtRequest(request)) {
        return request;
    }

    if (!isValidHourlyDebtRequest(request)) {
        throw new Error(
            "Условия почасового отклика недействительны. " +
            "Согласуйте тариф повторно."
        );
    }

    return {
        orderId: request.orderId,

        proposedSum:
            Number(request.proposedSum),

        comment:
            request.comment || "",

        availableAt:
            request.availableAt || null,

        acceptHourlyTerms: true,

        acceptedQuoteHash:
            request.acceptedQuoteHash,
    };
}
