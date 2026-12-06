"use strict";

const { QueryTypes } = require("sequelize");

const {
    sequelize,
    User,
    Order,
} = require("../models");

const {
    decryptPaymentToken,
} = require("./paymentTokenCrypto");

const {
    chargeSavedSbpAccount,
} = require("./tbankSbpChargeService");

const {
    verifyBeforeTbankCharge,
} = require("./tbankChargeVerificationService");

const {
    expectedPromotionKopecks,
} = require("./promotionPaymentService");

function fail(message, httpStatus = 409) {
    return Object.assign(
        new Error(message),
        { httpStatus }
    );
}

function assertEnabled() {
    if (
        process.env.TBANK_PROMOTION_SBP_ENABLED !== "true" ||
        process.env.TBANK_SBP_BINDING_ENABLED !== "true" ||
        process.env.TBANK_SBP_CHARGE_ENABLED !== "true"
    ) {
        throw fail(
            "Оплата сохранённым счётом пока недоступна",
            503
        );
    }
}

async function lockPayment({
    userId,
    orderId,
    paymentId,
    transaction,
}) {
    const order = await Order.findByPk(orderId, {
        transaction,
        lock: transaction.LOCK.UPDATE,
    });

    if (
        !order ||
        Number(order.creatorId) !== userId ||
        order.status !== "pending_payment" ||
        order.promotionPaidAt ||
        order.promotionPaymentProvider !== "tbank" ||
        String(order.promotionPaymentId) !== paymentId
    ) {
        throw fail("Заказ недоступен для оплаты");
    }

    const rows = await sequelize.query(
        `
        SELECT *
        FROM promotion_payment_intents
        WHERE order_id = :orderId
          AND user_id = :userId
        FOR UPDATE
        `,
        {
            replacements: { orderId, userId },
            transaction,
            type: QueryTypes.SELECT,
        }
    );

    const intent = rows[0];

    if (
        !intent ||
        intent.provider !== "tbank" ||
        intent.payment_mode !== "saved_sbp" ||
        intent.state !== "ready" ||
        intent.payment_status !== "NEW" ||
        String(intent.payment_id) !== paymentId ||
        Number(intent.amount_kopecks) !==
            expectedPromotionKopecks(order)
    ) {
        throw fail(
            "Параметры оплаты продвижения изменились"
        );
    }

    return intent;
}

async function lockMethod({
    userId,
    intent,
    transaction,
}) {
    const user = await User.findByPk(userId, {
        transaction,
        lock: transaction.LOCK.UPDATE,
    });

    if (!user) {
        throw fail("Пользователь не найден");
    }

    const rows = await sequelize.query(
        `
        SELECT *
        FROM user_payment_methods
        WHERE id = :methodId
          AND user_id = :userId
          AND provider = 'tbank'
          AND method_type = 'sbp'
          AND status = 'active'
          AND revoked_at IS NULL
          AND account_token_encrypted IS NOT NULL
          AND account_token_encrypted <> ''
        LIMIT 1
        FOR UPDATE
        `,
        {
            replacements: {
                userId,
                methodId:
                    intent.saved_payment_method_id,
            },
            transaction,
            type: QueryTypes.SELECT,
        }
    );

    const method = rows[0];

    if (
        !method ||
        !/^[0-9]{12}(?![\s\S])/
            .test(String(method.nspk_bank_id))
    ) {
        throw fail(
            "Сохранённый банковский счёт недоступен"
        );
    }

    return method;
}

async function chargePromotionSavedSbp({
    userId,
    orderId,
    paymentId,
} = {}) {
    assertEnabled();

    userId = Number(userId);
    orderId = Number(orderId);
    paymentId = String(paymentId || "");

    if (
        !Number.isSafeInteger(userId) ||
        userId <= 0 ||
        !Number.isSafeInteger(orderId) ||
        orderId <= 0 ||
        !/^[0-9]{1,128}(?![\s\S])/.test(paymentId)
    ) {
        throw fail("Некорректные данные платежа", 400);
    }

    // Сначала фиксируем намерение списания.
    // При неопределённом результате повторный ChargeQr
    // не допускается.

    const claim = await sequelize.transaction(
        async transaction => {
            const intent = await lockPayment({
                userId,
                orderId,
                paymentId,
                transaction,
            });

            if (intent.sbp_charge_started_at) {
                return null;
            }

            await lockMethod({
                userId,
                intent,
                transaction,
            });

            await sequelize.query(
                `
                UPDATE promotion_payment_intents
                SET sbp_charge_started_at =
                    CURRENT_TIMESTAMP(3)
                WHERE order_id = :orderId
                  AND attempt_id = :attemptId
                  AND sbp_charge_started_at IS NULL
                `,
                {
                    replacements: {
                        orderId,
                        attemptId: intent.attempt_id,
                    },
                    transaction,
                }
            );

            return String(intent.attempt_id);
        }
    );

    if (!claim) {
        return {
            attempted: false,
            status: "verification_required",
        };
    }

    return sequelize.transaction(
        async transaction => {
            assertEnabled();

            const intent = await lockPayment({
                userId,
                orderId,
                paymentId,
                transaction,
            });

            if (
                !intent.sbp_charge_started_at ||
                String(intent.attempt_id) !== claim
            ) {
                throw fail("Платёжная попытка изменилась");
            }

            const method = await lockMethod({
                userId,
                intent,
                transaction,
            });

            await verifyBeforeTbankCharge({
                paymentId,
                orderId: intent.bank_order_id,
                amountKopecks:
                    Number(intent.amount_kopecks),
            });

            const accountToken =
                decryptPaymentToken(
                    method.account_token_encrypted,
                    {
                        userId,
                        methodType: "sbp",
                    }
                );

            await chargeSavedSbpAccount({
                paymentId,
                accountToken,
                nspkBankId: method.nspk_bank_id,
            });

            return {
                attempted: true,
                status: "verification_required",
            };
        }
    );
}

module.exports = {
    chargePromotionSavedSbp,
};
