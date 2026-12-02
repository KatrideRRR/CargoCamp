"use strict";

const { QueryTypes } = require("sequelize");

const { sequelize } = require("../models");

const {
    settleVerifiedPremiumPayment,
} = require("./premiumPaymentReconciliationService");

async function settleYooPremiumIntent(payment) {
    const id = Number(
        payment?.metadata?.premiumIntentId
    );

    if (!Number.isSafeInteger(id) || id <= 0) {
        return false;
    }

    const rows = await sequelize.query(
        `
        SELECT *
        FROM premium_payment_intents
        WHERE id = :id
          AND provider = 'yookassa'
        LIMIT 1
        `,
        {
            replacements: { id },
            type: QueryTypes.SELECT,
        }
    );

    if (!rows.length) {
        throw new Error(
            "Premium payment intent not found"
        );
    }

    await settleVerifiedPremiumPayment({
        intent: rows[0],
        payment,
    });

    return true;
}

async function settleTbankPremiumIntent(payment) {
    const orderId = String(
        payment?.OrderId || ""
    );

    if (!orderId) return false;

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

    if (!rows.length) {
        return false;
    }

    await settleVerifiedPremiumPayment({
        intent: rows[0],
        payment,
    });

    return true;
}

module.exports = {
    settleYooPremiumIntent,
    settleTbankPremiumIntent,
};
