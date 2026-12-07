"use strict";

const { User } = require("../models");

function hasTbankAutoPaymentCard(user, expectedSelection) {
    const available = Boolean(
        user &&
        user.autoCommissionProvider === "tbank" &&
        user.tbankCardId &&
        user.tbankRebillId
    );

    if (!available || expectedSelection === undefined) {
        return available;
    }

    return (
        typeof expectedSelection === "string" &&
        /^[a-f0-9]{64}$/.test(expectedSelection) &&
        expectedSelection === getAutoPaymentCardSelectionKey(user)
    );
}

function getAutoPaymentCardSelectionKey(user) {
    if (!hasTbankAutoPaymentCard(user)) {
        return null;
    }

    const {
        fingerprintPaymentToken,
    } = require("./paymentTokenCrypto");

    return fingerprintPaymentToken(
        JSON.stringify([
            "auto-payment-selection-v1",
            String(user.tbankCardId),
            String(user.tbankRebillId),
        ]),
        {
            userId: Number(user.id),
            methodType: "card",
        }
    );
}

async function requireCurrentAutoPaymentCard(user) {
    const current = await User.findByPk(user.id);

    if (
        !hasTbankAutoPaymentCard(current) ||
        String(current.tbankCardId) !== String(user.tbankCardId) ||
        String(current.tbankRebillId) !== String(user.tbankRebillId)
    ) {
        throw Object.assign(
            new Error("Карта для автосписания недоступна или изменена"),
            { code: "AUTO_PAYMENT_CARD_CHANGED" }
        );
    }

    return current;
}

module.exports = {
    hasTbankAutoPaymentCard,
    requireCurrentAutoPaymentCard,
    getAutoPaymentCardSelectionKey,
};
