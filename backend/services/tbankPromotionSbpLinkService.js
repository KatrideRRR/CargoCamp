"use strict";

const { QueryTypes } = require("sequelize");

const {
    sequelize,
    Order,
} = require("../models");

const {
    requestTBank,
} = require("../config/tbankClient");

const {
    expectedPromotionKopecks,
} = require("./promotionPaymentService");

const {
    resolveSbpBank,
    getSbpPaymentLink,
} = require("./tbankSbpService");

function fail(message, httpStatus = 409) {
    return Object.assign(
        new Error(message),
        { httpStatus }
    );
}

async function createPromotionSbpLink({
    userId,
    orderId,
    platform = "web",
} = {}) {
    if (
        process.env.TBANK_PROMOTION_SBP_ENABLED !== "true"
    ) {
        throw fail(
            "Оплата через СБП пока недоступна",
            503
        );
    }

    const uid = Number(userId);
    const id = Number(orderId);

    if (
        !Number.isSafeInteger(uid) ||
        uid <= 0 ||
        !Number.isSafeInteger(id) ||
        id <= 0 ||
        !["ios", "android", "web"].includes(platform)
    ) {
        throw fail("Некорректные параметры", 400);
    }

    const order = await Order.findByPk(id);

    if (!order || Number(order.creatorId) !== uid) {
        throw fail("Заказ не найден", 404);
    }

    if (
        order.status !== "pending_payment" ||
        order.promotionPaidAt
    ) {
        throw fail("Заказ не ожидает оплату");
    }

    const rows = await sequelize.query(
        `
        SELECT *
        FROM promotion_payment_intents
        WHERE order_id = :orderId
          AND user_id = :userId
        LIMIT 1
        `,
        {
            replacements: {
                orderId: id,
                userId: uid,
            },
            type: QueryTypes.SELECT,
        }
    );

    const intent = rows[0];
    const amount = expectedPromotionKopecks(order);

    if (
        !intent ||
        intent.provider !== "tbank" ||
        intent.payment_mode !== "sbp" ||
        intent.state !== "ready" ||
        !intent.payment_id ||
        order.promotionPaymentProvider !== "tbank" ||
        String(order.promotionPaymentId) !==
            String(intent.payment_id) ||
        !Number.isSafeInteger(amount) ||
        amount <= 0 ||
        Number(intent.amount_kopecks) !== amount ||
        typeof intent.nspk_bank_id !== "string" ||
        !/^[0-9]{12}(?![\s\S])/.test(intent.nspk_bank_id)
    ) {
        throw fail(
            "Платёж недоступен для оплаты через СБП"
        );
    }

    const paymentId = String(intent.payment_id);

    const payment = await requestTBank(
        "GetState",
        { PaymentId: paymentId }
    );

    if (
        payment?.Success !== true ||
        !process.env.TBANK_TERMINAL_KEY ||
        payment.TerminalKey !==
            process.env.TBANK_TERMINAL_KEY ||
        String(payment.PaymentId) !== paymentId ||
        payment.OrderId !== intent.bank_order_id ||
        Number(payment.Amount) !== amount ||
        !["NEW", "FORM_SHOWED"].includes(payment.Status)
    ) {
        throw fail(
            "Сначала необходимо проверить состояние платежа"
        );
    }

    const bank = await resolveSbpBank({
        platform,
        nspkBankId: intent.nspk_bank_id,
        binding: false,
    });

    const result = await getSbpPaymentLink({
        paymentId,
        bankId: bank.bankId,
    });

    let url;

    try {
        url = new URL(result.paymentUrl);
    } catch {
        throw fail("Некорректная банковская ссылка", 502);
    }

    if (
        url.protocol !== "https:" ||
        url.username ||
        url.password
    ) {
        throw fail("Недопустимая банковская ссылка", 502);
    }

    return {
        success: true,
        provider: "tbank",
        paymentMode: "sbp",
        promotionOrderId: id,
        paymentId,
        paymentUrl: result.paymentUrl,
        bankName: bank.name,
        nspkBankId: intent.nspk_bank_id,
        bindingRequested: false,
    };
}

module.exports = {
    createPromotionSbpLink,
};
