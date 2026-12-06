"use strict";

const {
    PREMIUM_PRICES,
} = require("./premiumPaymentIntentRules");

const {
    getSbpPaymentPurpose,
    isConfirmedSbpPayment,
} = require("./tbankSbpPaymentPurposeRules");

function fail() {
    return Object.assign(
        new Error(
            "Привязка банковского счёта не подтверждена"
        ),
        { httpStatus: 409 }
    );
}

function validateConfirmedSbpAccount({
    purpose = "premium",
    purchase,
    binding,
    paymentId,
    requestKey,
    accountToken,
} = {}) {
    if (!purchase || !binding) {
        throw fail();
    }

    getSbpPaymentPurpose(purpose);

    const uid = Number(purchase.user_id);
    const intentId = Number(purchase.id);

    if (
        !Number.isSafeInteger(uid) ||
        uid <= 0 ||
        !Number.isSafeInteger(intentId) ||
        intentId <= 0 ||
        Number(binding.user_id) !== uid ||
        Number(binding.payment_intent_id) !== intentId ||
        binding.purpose !== purpose ||
        purchase.provider !== "tbank" ||
        purchase.payment_mode !== "sbp_bind" ||
        Number(purchase.agreement_confirmed) !== 1 ||
        !isConfirmedSbpPayment({
            purpose,
            purchase,
        }) ||
        binding.status !== "pending" ||
        !binding.consent_version ||
        !binding.consent_at
    ) {
        throw fail();
    }

    const amount =
        purpose === "premium"
            ? PREMIUM_PRICES[purchase.duration]
            : Number(purchase.amount_kopecks);

    if (
        !Number.isSafeInteger(amount) ||
        amount <= 0 ||
        Number(purchase.amount_kopecks) !== amount ||
        Number(binding.expected_amount_kopecks) !== amount ||
        !purchase.provider_order_id ||
        purchase.provider_order_id !==
            binding.provider_order_id ||
        typeof purchase.nspk_bank_id !== "string" ||
        !/^\d{12}$/.test(purchase.nspk_bank_id) ||
        purchase.nspk_bank_id !== binding.nspk_bank_id
    ) {
        throw fail();
    }

    if (
        typeof paymentId !== "string" ||
        !/^\d{1,128}$/.test(paymentId) ||
        String(purchase.provider_payment_id) !== paymentId ||
        String(binding.provider_payment_id) !== paymentId ||
        typeof requestKey !== "string" ||
        !/^[0-9]{1,255}(?![\s\S])/.test(requestKey) ||
        binding.provider_request_key !== requestKey ||
        typeof accountToken !== "string" ||
        !accountToken.trim() ||
        Buffer.byteLength(accountToken, "utf8") > 8192
    ) {
        throw fail();
    }

    // Не возвращаем открытый банковский токен.
    return {
        userId: uid,
        paymentIntentId: intentId,
        bindingId: binding.id,
        nspkBankId: binding.nspk_bank_id,
        consentVersion: binding.consent_version,
        consentAt: binding.consent_at,
    };
}

module.exports = {
    validateConfirmedSbpAccount,
};
