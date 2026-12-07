"use strict";

const PREMIUM_PRICES = Object.freeze({
    "7d": 250000,
    "30d": 900000,
});

function getPremiumBindingInitFields(userId) {
    const id = Number(userId);

    if (
        !Number.isSafeInteger(id) ||
        id <= 0
    ) {
        throw new Error(
            "Некорректный пользователь"
        );
    }

    return {
        CustomerKey: `cargocamp_${id}`,
        Recurrent: "Y",
        PayType: "O",
    };
}

function getCardCredentials(notification) {
    const rebillId = String(
        notification?.RebillId || ""
    );

    const cardId = String(
        notification?.CardId || ""
    );

    if (
        !/^[0-9]{1,128}$/.test(rebillId) ||
        !/^[0-9]{1,128}$/.test(cardId)
    ) {
        return null;
    }

    const pan = String(
        notification?.Pan || ""
    );

    const lastFour = pan
        .replace(/\D/g, "")
        .slice(-4);

    return {
        rebillId,
        cardId,
        cardMask:
            lastFour.length === 4
                ? `•••• ${lastFour}`
                : null,
    };
}

function validatePremiumBindingNotification({
    attempt,
    notification,
    verified,
    terminalKey,
}) {
    if (
        !attempt ||
        !["premium", "debt", "promotion"].includes(attempt.binding_source)
    ) {
        throw new Error(
            "Попытка привязки не найдена"
        );
    }

    const orderId = String(
        attempt.bank_order_id || ""
    );

    let amount = Number(attempt.expected_amount_kopecks);

    if (attempt.binding_source === "premium") {
        const match =
            /^premium_([1-9]\d*)_(7d|30d)_\d+$/.exec(orderId);

        if (!match || Number(match[1]) !== Number(attempt.user_id)) {
            throw new Error("Некорректный заказ Premium");
        }

        amount = PREMIUM_PRICES[match[2]];
    }

    if (attempt.binding_source === "debt") {
        const match =
            /^debt_([1-9]\d*)_[a-f0-9]{32}$/i.exec(orderId);

        if (!match || Number(match[1]) !== Number(attempt.user_id)) {
            throw new Error("Некорректная оплата задолженности");
        }
    }

    if (
        attempt.binding_source === "promotion" &&
        !/^promo_[1-9]\d*_\d+$/.test(orderId)
    ) {
        throw new Error("Некорректная оплата продвижения");
    }

    if (
        !Number.isSafeInteger(amount) ||
        amount <= 0 ||
        Number(attempt.expected_amount_kopecks) !== amount ||
        Number(notification.Amount) !== amount ||
        Number(verified.Amount) !== amount
    ) {
        throw new Error("Сумма платежа не соответствует привязке");
    }

    if (
        !terminalKey ||
        String(notification.TerminalKey) !==
            String(terminalKey) ||
        String(verified.TerminalKey) !==
            String(terminalKey)
    ) {
        throw new Error(
            "Некорректный терминал"
        );
    }

    if (
        String(notification.PaymentId) !==
            String(attempt.payment_id) ||
        String(verified.PaymentId) !==
            String(attempt.payment_id) ||
        String(notification.OrderId) !== orderId ||
        String(verified.OrderId) !== orderId
    ) {
        throw new Error(
            "Платёж не соответствует попытке привязки"
        );
    }

    if (notification.Success !== true) {
        throw new Error(
            "Банк не подтвердил операцию"
        );
    }

    if (
        notification.CustomerKey != null &&
        String(notification.CustomerKey) !==
            `cargocamp_${attempt.user_id}`
    ) {
        throw new Error(
            "Карта не соответствует пользователю"
        );
    }

    if (
        !["AUTHORIZED", "CONFIRMED"]
            .includes(notification.Status) ||
        !["AUTHORIZED", "CONFIRMED"]
            .includes(verified.Status)
    ) {
        throw new Error(
            "Платёж не подтверждён"
        );
    }

    return {
        credentials:
            getCardCredentials(notification),

        paymentConfirmed:
            verified.Status === "CONFIRMED",
    };
}

module.exports = {
    PREMIUM_PRICES,
    getPremiumBindingInitFields,
    getCardCredentials,
    validatePremiumBindingNotification,
};
