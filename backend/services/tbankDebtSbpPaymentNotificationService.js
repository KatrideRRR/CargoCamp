"use strict";

const { QueryTypes } = require("sequelize");
const { sequelize } = require("../models");

const {
    verifyNotificationToken,
} = require("../config/tbankClient");

const {
    validateBindingRequestKey,
} = require("./tbankSbpBindingRules");

const {
    recordDebtSbpBindingIdentifiers,
} = require("./tbankSbpBindingService");

async function processDebtSbpRequestKey({
    notification,
    verifiedPayment,
} = {}) {
    if (
        process.env.TBANK_SBP_BINDING_ENABLED !== "true" ||
        notification?.RequestKey == null
    ) {
        return { handled: false };
    }

    if (!verifyNotificationToken(notification)) {
        throw new Error("Invalid bank notification signature");
    }

    const orderId = notification.OrderId;
    const paymentId = String(notification.PaymentId || "");

    if (
        typeof orderId !== "string" ||
        !/^debt_[1-9][0-9]*_[a-f0-9]{32}$/i.test(orderId)
    ) {
        return { handled: false };
    }

    const rows = await sequelize.query(
        `
        SELECT *
        FROM debt_payment_intents
        WHERE provider = 'tbank'
          AND provider_order_id = :orderId
        LIMIT 1
        `,
        {
            replacements: { orderId },
            type: QueryTypes.SELECT,
        }
    );

    const intent = rows[0];

    if (!intent || intent.payment_mode !== "sbp_bind") {
        return { handled: false };
    }

    if (
        Number(intent.agreement_confirmed) !== 1 ||
        intent.payment_status !== "succeeded" ||
        notification.Success !== true ||
        notification.Status !== "CONFIRMED" ||
        verifiedPayment?.Success !== true ||
        verifiedPayment.Status !== "CONFIRMED" ||
        !process.env.TBANK_TERMINAL_KEY ||
        verifiedPayment.TerminalKey !==
            process.env.TBANK_TERMINAL_KEY ||
        !/^[0-9]{1,128}(?![\s\S])/.test(paymentId) ||
        String(intent.provider_payment_id) !== paymentId ||
        String(verifiedPayment.PaymentId) !== paymentId ||
        verifiedPayment.OrderId !== orderId ||
        !Number.isSafeInteger(Number(intent.amount_kopecks)) ||
        Number(intent.amount_kopecks) <= 0 ||
        Number(notification.Amount) !==
            Number(intent.amount_kopecks) ||
        Number(verifiedPayment.Amount) !==
            Number(intent.amount_kopecks)
    ) {
        throw new Error("Debt SBP payment verification failed");
    }

    const rawKey = notification.RequestKey;

    if (
        typeof rawKey !== "string" &&
        (
            typeof rawKey !== "number" ||
            !Number.isSafeInteger(rawKey)
        )
    ) {
        throw new Error("Invalid bank RequestKey");
    }

    const requestKey =
        validateBindingRequestKey(String(rawKey));

    const result =
        await recordDebtSbpBindingIdentifiers({
            userId: Number(intent.user_id),
            paymentIntentId: Number(intent.id),
            paymentId,
            requestKey,
        });

    return {
        handled: true,
        status: result.status,
        updated: result.updated,
    };
}

module.exports = {
    processDebtSbpRequestKey,
};
