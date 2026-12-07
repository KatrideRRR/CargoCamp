"use strict";

const {
    claimPremiumPaymentIntent,
    recordPremiumProviderPayment,
    markPremiumPaymentUnknown,
} = require("./premiumPaymentIntentService");

const {
    existingPremiumPaymentResponse,
} = require("./premiumPaymentIntentRules");

const {
    reconcilePremiumPayment,
    settleVerifiedPremiumPayment,
} = require("./premiumPaymentReconciliationService");

async function beginPremiumPurchase({
    userId,
    provider,
    duration,
    paymentMode,
    requestKey,
    agreementConfirmed,
    nspkBankId = null,
    savedPaymentMethodId = null,
}) {
    const result =
        await claimPremiumPaymentIntent({
            userId,
            provider,
            duration,
            paymentMode,
            requestKey,
            agreementConfirmed,
            nspkBankId,
            savedPaymentMethodId,
        });

    if (result.created) {
        return result;
    }

    let response;

    try {
        response = await reconcilePremiumPayment({
            intentId: result.intent.id,
            userId,
        });
    } catch {
        response =
            existingPremiumPaymentResponse(
                result.intent
            );
    }

    // Нельзя использовать оплату другого тарифа.
    if (result.intent.duration !== duration) {
        throw Object.assign(
            new Error(
                "Есть предыдущая покупка Premium на другой срок. " +
                "Завершите или отмените её перед новой оплатой."
            ),
            { httpStatus: 409 }
        );
    }

    return {
        ...result,
        response,
    };
}

async function recordPremiumPurchase({
    intent,
    paymentId,
    confirmationUrl,
    providerStatus,
}) {
    return recordPremiumProviderPayment({
        intentId: intent.id,
        userId: intent.user_id,
        provider: intent.provider,
        paymentId,
        confirmationUrl:
            confirmationUrl || null,
        providerStatus,
    });
}

async function markPurchaseUnknown(intent) {
    if (!intent) return;

    try {
        await markPremiumPaymentUnknown({
            intentId: intent.id,
            userId: intent.user_id,
        });
    } catch (error) {
        console.error(
            "Premium intent recovery failed:",
            error?.name || "Error"
        );
    }
}

module.exports = {
    beginPremiumPurchase,
    recordPremiumPurchase,
    markPurchaseUnknown,
    settleVerifiedPremiumPayment,
};
