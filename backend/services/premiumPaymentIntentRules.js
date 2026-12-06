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
    nspkBankId = null,
    savedPaymentMethodId = null,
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
            "sbp",
            "sbp_bind",
            "saved_sbp",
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

    const isSbp = [
        "sbp",
        "sbp_bind",
        "saved_sbp",
    ].includes(paymentMode);

    if (isSbp && provider !== "tbank") {
        throw fail(
            "СБП доступна только через Т-Банк",
            400
        );
    }

    const bindingRequested = [
        "redirect_bind",
        "sbp_bind",
    ].includes(paymentMode);

    if (
        bindingRequested &&
        agreementConfirmed !== true
    ) {
        throw fail(
            "Подтвердите согласие с условиями сохранения платёжного средства",
            400
        );
    }

    let normalizedBankId = null;
    let normalizedMethodId = null;

    if (
        ["sbp", "sbp_bind"].includes(paymentMode)
    ) {
        if (
            typeof nspkBankId !== "string" ||
            !/^\d{12}$/.test(nspkBankId)
        ) {
            throw fail(
                "Выберите банк для оплаты через СБП",
                400
            );
        }

        normalizedBankId = nspkBankId;
    } else if (nspkBankId != null) {
        throw fail(
            "Банк не соответствует способу оплаты",
            400
        );
    }

    if (paymentMode === "saved_sbp") {
        const id = Number(savedPaymentMethodId);

        if (
            !Number.isSafeInteger(id) ||
            id <= 0
        ) {
            throw fail(
                "Выберите сохранённый банковский счёт",
                400
            );
        }

        normalizedMethodId = id;
    } else if (savedPaymentMethodId != null) {
        throw fail(
            "Сохранённый счёт не соответствует способу оплаты",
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
            bindingRequested,
        nspkBankId: normalizedBankId,
        savedPaymentMethodId: normalizedMethodId,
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
        (intent.nspk_bank_id || null) !==
            (request.nspkBankId || null) ||
        (
            intent.saved_payment_method_id == null
                ? null
                : Number(intent.saved_payment_method_id)
        ) !== (request.savedPaymentMethodId ?? null) ||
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
            ["CANCELED", "REJECTED", "AUTH_FAIL", "DEADLINE_EXPIRED"]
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
        duration: intent.duration,
        intentId: Number(intent.id),
        paymentId:
            intent.provider_payment_id || null,
        requestKey: intent.request_key,
        reused: true,
        paidBySavedCard:
            intent.payment_mode === "saved_card",
        paidBySavedSbp:
            intent.payment_mode === "saved_sbp",
        paymentMode: intent.payment_mode,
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

        nspkBankId:
            intent.nspk_bank_id || null,

        requiresSbpLink:
            status === "pending" &&
            ["sbp", "sbp_bind"]
                .includes(intent.payment_mode) &&
            Boolean(intent.provider_payment_id),

        confirmationUrl:
            status === "pending" &&
            ![
                "saved_card",
                "saved_sbp",
                "sbp",
                "sbp_bind",
            ].includes(intent.payment_mode)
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
