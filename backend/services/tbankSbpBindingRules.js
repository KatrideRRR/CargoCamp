"use strict";

const SBP_CONSENT_VERSION = "1.0";

function validateSbpBindingConsent(value) {
    if (value !== true) {
        throw Object.assign(
            new Error(
                "Подтвердите согласие на сохранение банковского счета"
            ),
            { httpStatus: 400 }
        );
    }

    return {
        version: SBP_CONSENT_VERSION,
        confirmed: true,
    };
}

function normalizeSbpBindingIntent({
    userId,
    purpose,
    paymentIntentId,
    nspkBankId,
    agreementConfirmed,
} = {}) {
    const uid = Number(userId);
    const intentId = Number(paymentIntentId);
    const bankId = String(nspkBankId || "");

    if (
        !Number.isSafeInteger(uid) ||
        uid <= 0 ||
        !Number.isSafeInteger(intentId) ||
        intentId <= 0 ||
        !["premium", "debt", "promotion"].includes(purpose) ||
        !/^\d{12}$/.test(bankId)
    ) {
        throw Object.assign(
            new Error(
                "Некорректные параметры привязки счета"
            ),
            { httpStatus: 400 }
        );
    }

    const consent = validateSbpBindingConsent(
        agreementConfirmed
    );

    return {
        userId: uid,
        purpose,
        paymentIntentId: intentId,
        nspkBankId: bankId,
        consentVersion: consent.version,
    };
}

function validateBindingRequestKey(value) {
    if (
        typeof value !== "string" ||
        !/^[0-9]{1,255}(?![\s\S])/.test(value)
    ) {
        throw new Error(
            "Некорректный RequestKey банка"
        );
    }

    return value;
}

function canCompleteSbpBinding(status) {
    return status === "pending";
}

module.exports = {
    SBP_CONSENT_VERSION,
    validateSbpBindingConsent,
    normalizeSbpBindingIntent,
    validateBindingRequestKey,
    canCompleteSbpBinding,
};
