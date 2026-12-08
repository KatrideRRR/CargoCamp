"use strict";

const { matchesTbankReconciledAmount } = require("./tbankReconciledAmount");



const {
    PREMIUM_PRICES,
    classifyProviderStatus,
    fail,
} = require("./premiumPaymentIntentRules");

function parseRublesToKopecks(value) {
    if (
        typeof value !== "string" ||
        !/^\d{1,8}\.\d{2}$/.test(value)
    ) {
        throw fail(
            "Некорректная сумма платежа"
        );
    }

    const [rubles, kopecks] =
        value.split(".");

    return (
        Number(rubles) * 100 +
        Number(kopecks)
    );
}

function verifyPremiumPayment({
    intent,
    payment,
    terminalKey,
}) {
    if (!intent || !payment) {
        throw fail(
            "Не получены данные платежа"
        );
    }

    const expectedAmount =
        PREMIUM_PRICES[intent.duration];

    if (
        !["7d", "30d"].includes(
            intent.duration
        ) ||
        Number(intent.amount_kopecks) !==
            expectedAmount
    ) {
        throw fail(
            "Некорректная стоимость Premium"
        );
    }

    let paymentId;
    let providerStatus;

    if (intent.provider === "yookassa") {
        paymentId = String(
            payment.id || ""
        );

        providerStatus = payment.status;

        if (
            payment.amount?.currency !== "RUB" ||
            parseRublesToKopecks(
                payment.amount?.value
            ) !== expectedAmount
        ) {
            throw fail(
                "Сумма платежа ЮKassa не соответствует тарифу"
            );
        }

        const metadata =
            payment.metadata || {};

        if (
            metadata.type !== "premium" ||
            String(metadata.userId) !==
                String(intent.user_id) ||
            metadata.duration !==
                intent.duration ||
            String(metadata.premiumIntentId) !==
                String(intent.id)
        ) {
            throw fail(
                "Платёж ЮKassa не соответствует покупке"
            );
        }

        if (
            providerStatus === "succeeded" &&
            payment.paid !== true
        ) {
            throw fail(
                "ЮKassa не подтвердила оплату"
            );
        }

    } else if (intent.provider === "tbank") {
        paymentId = String(
            payment.PaymentId || ""
        );

        providerStatus =
            payment.Status;

        if (
            !terminalKey ||
            String(payment.TerminalKey) !==
                String(terminalKey)
        ) {
            throw fail(
                "Некорректный терминал Т-Банка"
            );
        }

        if (
            !intent.provider_order_id ||
            String(payment.OrderId) !==
                String(intent.provider_order_id)
        ) {
            throw fail(
                "Платёж Т-Банка не соответствует покупке"
            );
        }

        if (
            !matchesTbankReconciledAmount(payment, expectedAmount)
        ) {
            throw fail(
                "Сумма Т-Банка не соответствует тарифу"
            );
        }

    } else {
        throw fail(
            "Неизвестный платёжный провайдер"
        );
    }

    if (
        !paymentId ||
        paymentId.length > 128 ||
        (
            intent.provider_payment_id &&
            String(intent.provider_payment_id) !==
                paymentId
        )
    ) {
        throw fail(
            "Некорректный идентификатор платежа"
        );
    }

    return {
        paymentId,

        providerStatus:
            providerStatus || null,

        paymentStatus:
            classifyProviderStatus(
                intent.provider,
                providerStatus
            ),

        amountKopecks:
            expectedAmount,
    };
}

module.exports = {
    parseRublesToKopecks,
    verifyPremiumPayment,
};
