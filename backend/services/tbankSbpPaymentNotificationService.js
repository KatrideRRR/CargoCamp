"use strict";

const { QueryTypes } = require("sequelize");

const { sequelize } = require("../models");

const {
    verifyNotificationToken,
} = require("../config/tbankClient");

const {
    verifyPremiumPayment,
} = require("./premiumPaymentVerification");

const {
    validateBindingRequestKey,
} = require("./tbankSbpBindingRules");

const {
    recordPremiumSbpBindingIdentifiers,
} = require("./tbankSbpBindingService");

async function processPremiumSbpRequestKey({
    notification,
    verifiedPayment,
} = {}) {
    // Без RequestKey обычное уведомление
    // не относится к регистрации привязки.
    if (notification?.RequestKey == null) {
        return {
            handled: false,
            reason: "no_request_key",
        };
    }

    if (!verifyNotificationToken(notification)) {
        throw new Error(
            "Invalid TBank notification signature"
        );
    }

    if (
        notification.Status !== "CONFIRMED" ||
        notification.Success !== true ||
        verifiedPayment?.Status !== "CONFIRMED"
    ) {
        return {
            handled: false,
            reason: "payment_not_confirmed",
        };
    }

    const orderId = notification.OrderId;

    if (
        typeof orderId !== "string" ||
        !orderId.startsWith("premium_") ||
        orderId.length > 128
    ) {
        return {
            handled: false,
            reason: "not_premium",
        };
    }

    const rows = await sequelize.query(
        `
        SELECT *
        FROM premium_payment_intents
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

    // Не затрагиваем обычные платежи,
    // карты и исторические покупки.
    if (
        !intent ||
        intent.payment_mode !== "sbp_bind"
    ) {
        return {
            handled: false,
            reason: "not_sbp_binding",
        };
    }

    if (
        Number(intent.agreement_confirmed) !== 1 ||
        intent.payment_status !== "succeeded"
    ) {
        throw new Error(
            "SBP binding purchase is not confirmed"
        );
    }

    const verified = verifyPremiumPayment({
        intent,
        payment: verifiedPayment,
        terminalKey:
            process.env.TBANK_TERMINAL_KEY,
    });

    if (
        verified.paymentStatus !== "succeeded" ||
        String(notification.PaymentId) !==
            verified.paymentId ||
        String(intent.provider_payment_id) !==
            verified.paymentId ||
        verifiedPayment.OrderId !== orderId ||
        Number(notification.Amount) !==
            verified.amountKopecks
    ) {
        throw new Error(
            "SBP binding payment identity mismatch"
        );
    }

    const rawKey = notification.RequestKey;

    // Числовые JSON-значения принимаем только
    // если JavaScript сохранил их точность.
    if (
        typeof rawKey !== "string" &&
        (
            typeof rawKey !== "number" ||
            !Number.isSafeInteger(rawKey)
        )
    ) {
        throw new Error(
            "Invalid bank RequestKey"
        );
    }

    const requestKey =
        validateBindingRequestKey(
            String(rawKey)
        );

    const result =
        await recordPremiumSbpBindingIdentifiers({
            userId: Number(intent.user_id),
            paymentIntentId: Number(intent.id),
            paymentId: verified.paymentId,
            requestKey,
        });

    // Не возвращаем банковские идентификаторы
    // привязки в публичный ответ.
    return {
        handled: true,
        status: result.status,
        updated: result.updated,
    };
}

module.exports = {
    processPremiumSbpRequestKey,
};
