"use strict";

const PREMIUM_PRICES = Object.freeze({
    "7d": 250000,
    "30d": 900000,
});

const ACTIVE_STATUSES = Object.freeze([
    "creating",
    "pending",
    "unknown",
]);

const UUID_PATTERN =
    /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

function fail(message, status = 409) {
    return Object.assign(
        new Error(message),
        { httpStatus: status }
    );
}

function normalizePremiumRequest({
    userId,
    provider,
    duration,
    paymentMode,
    requestKey,
    agreementConfirmed,
} = {}) {
    const uid = Number(userId);

    if (
        !Number.isSafeInteger(uid) ||
        uid <= 0 ||
        !["yookassa", "tbank"].includes(provider) ||
        !["7d", "30d"].includes(duration) ||
        ![
            "redirect",
            "saved_card",
            "redirect_bind",
        ].includes(paymentMode)
    ) {
        throw fail(
            "Некорректные параметры оплаты Premium",
            400
        );
    }

    if (
        typeof requestKey !== "string" ||
        !UUID_PATTERN.test(requestKey)
    ) {
        throw fail(
            "Некорректный идентификатор покупки",
            400
        );
    }

    if (
        paymentMode === "redirect_bind" &&
        agreementConfirmed !== true
    ) {
        throw fail(
            "Подтвердите согласие с условиями привязки карты",
            400
        );
    }

    return {
        userId: uid,
        provider,
        duration,
        paymentMode,
        requestKey: requestKey.toLowerCase(),
        agreementConfirmed:
            paymentMode === "redirect_bind",
        amountKopecks:
            PREMIUM_PRICES[duration],
    };
}

function assertSamePremiumPurchase(
    intent,
    request
) {
    if (
        Number(intent.user_id) !== request.userId ||
        intent.provider !== request.provider ||
        intent.duration !== request.duration ||
        intent.payment_mode !== request.paymentMode ||
        Number(intent.amount_kopecks) !==
            request.amountKopecks ||
        Boolean(Number(intent.agreement_confirmed)) !==
            request.agreementConfirmed
    ) {
        throw fail(
            "Параметры существующей покупки Premium отличаются"
        );
    }
}

function isActivePremiumStatus(status) {
    return ACTIVE_STATUSES.includes(status);
}

function classifyProviderStatus(
    provider,
    status
) {
    if (provider === "yookassa") {
        if (status === "succeeded") {
            return "succeeded";
        }

        if (status === "canceled") {
            return "failed";
        }

        if (
            ["pending", "waiting_for_capture"]
                .includes(status)
        ) {
            return "pending";
        }
    }

    if (provider === "tbank") {
        if (status === "CONFIRMED") {
            return "succeeded";
        }

        if (
            ["CANCELED", "REJECTED", "AUTH_FAIL"]
                .includes(status)
        ) {
            return "failed";
        }

        if (
            [
                "NEW",
                "FORM_SHOWED",
                "AUTHORIZING",
                "3DS_CHECKING",
                "3DS_CHECKED",
                "AUTHORIZED",
                "CONFIRMING",
            ].includes(status)
        ) {
            return "pending";
        }
    }

    return "unknown";
}

function existingPremiumPaymentResponse(intent) {
    const status = intent.payment_status;

    const common = {
        provider: intent.provider,
        intentId: Number(intent.id),
        paymentId:
            intent.provider_payment_id || null,
        requestKey: intent.request_key,
        reused: true,
        paidBySavedCard:
            intent.payment_mode === "saved_card",
        status:
            intent.provider_status || status,
    };

    if (status === "succeeded") {
        return {
            ...common,
            success: true,
            paid: true,
            paymentProcessing: false,
        };
    }

    if (status === "failed") {
        return {
            ...common,
            success: false,
            paid: false,
            paymentProcessing: false,
            error:
                "Предыдущий платёж не состоялся",
        };
    }

    return {
        ...common,
        success: true,
        paid: false,
        paymentProcessing: true,

        confirmationUrl:
            status === "pending" &&
            intent.payment_mode !== "saved_card"
                ? intent.confirmation_url || null
                : null,
    };
}

module.exports = {
    PREMIUM_PRICES,
    ACTIVE_STATUSES,
    fail,
    normalizePremiumRequest,
    assertSamePremiumPurchase,
    isActivePremiumStatus,
    classifyProviderStatus,
    existingPremiumPaymentResponse,
};
