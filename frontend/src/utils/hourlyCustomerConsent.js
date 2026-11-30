import {
    isValidHourlyRequestQuote,
} from "./hourlyRequestQuote";

export function hasHourlyRequest(executor) {
    return (
        executor?.hourlyAgreement != null ||
        executor?.hourlyTermsHash != null
    );
}

export function isValidHourlyCustomerRequest(
    order,
    executor
) {
    if (
        !order ||
        !executor ||
        order.paymentType !== "cash" ||
        order.kind === "express" ||
        !Number.isSafeInteger(Number(order.id)) ||
        Number(order.id) <= 0 ||
        !Number.isSafeInteger(Number(executor.id)) ||
        Number(executor.id) <= 0 ||
        !Number.isSafeInteger(Number(executor.proposedSum)) ||
        Number(executor.proposedSum) < 1 ||
        Number(executor.proposedSum) > 300000
    ) {
        return false;
    }

    return isValidHourlyRequestQuote(
        {
            schemaVersion: 1,

            purpose: "hourly_request_quote",

            paymentType: order.paymentType,

            orderId: order.id,

            proposedSum:
                Number(executor.proposedSum),

            quoteHash:
                executor.hourlyTermsHash,

            agreement:
                executor.hourlyAgreement,
        },
        {
            orderId: order.id,

            proposedSum:
                Number(executor.proposedSum),
        }
    );
}

export function buildHourlyCustomerConsent({
    order,
    executor,
    accepted,
}) {
    if (!hasHourlyRequest(executor)) {
        return {};
    }

    if (
        accepted !== true ||
        !isValidHourlyCustomerRequest(
            order,
            executor
        )
    ) {
        throw new Error(
            "Подтвердите актуальные условия почасовой оплаты"
        );
    }

    return {
        acceptedHourlyTermsHash:
            executor.hourlyTermsHash,
    };
}
