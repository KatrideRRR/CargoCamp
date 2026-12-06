"use strict";

const PURPOSES = Object.freeze({
    premium: Object.freeze({
        table: "premium_payment_intents",
        requiresProviderStatus: true,
    }),

    debt: Object.freeze({
        table: "debt_payment_intents",
        requiresProviderStatus: false,
    }),
});

function getSbpPaymentPurpose(purpose) {
    if (
        typeof purpose !== "string" ||
        !Object.hasOwn(PURPOSES, purpose)
    ) {
        throw Object.assign(
            new Error(
                "Неподдерживаемое назначение платежа"
            ),
            { httpStatus: 400 }
        );
    }

    return PURPOSES[purpose];
}

function isConfirmedSbpPayment({
    purpose,
    purchase,
} = {}) {
    const config =
        getSbpPaymentPurpose(purpose);

    return Boolean(
        purchase &&
        purchase.provider === "tbank" &&
        purchase.payment_status === "succeeded" &&
        (
            !config.requiresProviderStatus ||
            purchase.provider_status === "CONFIRMED"
        )
    );
}

module.exports = {
    getSbpPaymentPurpose,
    isConfirmedSbpPayment,
};
