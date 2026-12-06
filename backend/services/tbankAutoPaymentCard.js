"use strict";

const { User } = require("../models");

function hasTbankAutoPaymentCard(user) {
    return Boolean(
        user &&
        user.autoCommissionProvider === "tbank" &&
        user.tbankCardId &&
        user.tbankRebillId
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
};
