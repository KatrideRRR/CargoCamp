const {
    isCurrentBindingGeneration,
} = require("./tbankBindingGenerationService");

"use strict";

const { QueryTypes } = require("sequelize");

const {
    sequelize,
    User,
} = require("../models");

const {
    requestTBank,
} = require("../config/tbankClient");

const {
    validatePremiumBindingNotification,
} = require("./tbankPremiumBindingValidation");

async function registerPremiumBinding({
    userId,
    paymentId,
    orderId,
    amountKopecks,
    bindingGeneration,
    bindingSource = "premium",
}) {
    if (!["premium", "debt", "promotion"].includes(bindingSource)) {
        throw new Error("Некорректное назначение привязки");
    }
    const id = String(paymentId || "");

    if (
        !id ||
        id.length > 128 ||
        !orderId ||
        String(orderId).length > 128
    ) {
        throw new Error(
            "Некорректные данные платежа"
        );
    }

    await sequelize.transaction(
        async transaction => {
            const user = await User.findByPk(
                userId,
                {
                    transaction,
                    lock: transaction.LOCK.UPDATE,
                }
            );

            if (!user) {
                throw new Error(
                    "Пользователь не найден"
                );
            }

            if (
                !await isCurrentBindingGeneration({
                    userId,
                    generation: bindingGeneration,
                    transaction,
                })
            ) {
                throw new Error(
                    "Попытка привязки больше не актуальна"
                );
            }

            // Более старые попытки не должны
            // восстанавливать предыдущую карту.
            await sequelize.query(
                `
                UPDATE tbank_card_bind_attempts
                SET confirmed = 1
                WHERE user_id = :userId
                  AND confirmed = 0
                `,
                {
                    replacements: { userId },
                    transaction,
                }
            );

            await sequelize.query(
                `
                INSERT INTO tbank_card_bind_attempts (
                    payment_id,
                    user_id,
                    binding_source,
                    bank_order_id,
                    expected_amount_kopecks,
                    binding_generation
                )
                VALUES (
                    :paymentId,
                    :userId,
                    :bindingSource,
                    :orderId,
                    :amountKopecks,
                    :bindingGeneration
                )
                `,
                {
                    replacements: {
                        paymentId: id,
                        userId,
                        orderId,
                        amountKopecks,
                        bindingGeneration,
                        bindingSource,
                    },
                    transaction,
                }
            );
        }
    );
}

async function processPremiumBindingNotification(
    notification
) {
    if (
        !["AUTHORIZED", "CONFIRMED"]
            .includes(notification?.Status)
    ) {
        return false;
    }

    const paymentId = String(
        notification.PaymentId || ""
    );

    if (!paymentId || paymentId.length > 128) {
        return false;
    }

    const attempts = await sequelize.query(
        `
        SELECT *
        FROM tbank_card_bind_attempts
        WHERE payment_id = :paymentId
          AND binding_source IN ('premium', 'debt', 'promotion')
        LIMIT 1
        `,
        {
            replacements: { paymentId },
            type: QueryTypes.SELECT,
        }
    );

    const initialAttempt = attempts[0];

    if (!initialAttempt) {
        return false;
    }

    if (Number(initialAttempt.confirmed) === 1) {
        return true;
    }

    // Не доверяем только входящему webhook.
    const verified = await requestTBank(
        "GetState",
        {
            PaymentId: paymentId,
        }
    );

    return sequelize.transaction(
        async transaction => {
            const user = await User.findByPk(
                initialAttempt.user_id,
                {
                    transaction,
                    lock: transaction.LOCK.UPDATE,
                }
            );

            if (!user) {
                throw new Error(
                    "Пользователь не найден"
                );
            }

            const rows = await sequelize.query(
                `
                SELECT *
                FROM tbank_card_bind_attempts
                WHERE payment_id = :paymentId
                  AND binding_source IN ('premium', 'debt', 'promotion')
                FOR UPDATE
                `,
                {
                    replacements: { paymentId },
                    type: QueryTypes.SELECT,
                    transaction,
                }
            );

            const attempt = rows[0];

            if (!attempt) {
                return false;
            }

            // Повторное уведомление или
            // отменённая пользователем привязка.
            if (Number(attempt.confirmed) === 1) {
                return true;
            }

            if (
                !await isCurrentBindingGeneration({
                    userId: attempt.user_id,
                    generation: attempt.binding_generation,
                    transaction,
                })
            ) {
                return true;
            }

            const result =
                validatePremiumBindingNotification({
                    attempt,
                    notification,
                    verified,
                    terminalKey:
                        process.env.TBANK_TERMINAL_KEY,
                });

            const credentials =
                result.credentials;

            const rebillId =
                credentials?.rebillId ||
                attempt.rebill_id;

            const cardId =
                credentials?.cardId ||
                attempt.card_id;

            const cardMask =
                credentials?.cardMask ||
                attempt.card_mask ||
                null;

            const paymentConfirmed =
                result.paymentConfirmed ||
                Number(attempt.payment_confirmed) === 1;

            const ready = Boolean(
                paymentConfirmed &&
                rebillId &&
                cardId
            );

            if (ready) {
                const previousBindingAt =
                    user.tbankCardBoundAt
                        ? new Date(
                            user.tbankCardBoundAt
                        ).getTime()
                        : 0;

                const attemptCreatedAt =
                    new Date(
                        attempt.created_at
                    ).getTime();

                if (
                    Number.isFinite(attemptCreatedAt) &&
                    attemptCreatedAt > previousBindingAt
                ) {
                    await user.update(
                        {
                            ...(user.autoCommissionProvider === "tbank" &&
                                String(user.tbankCardId || "") !== cardId
                                ? { autoCommissionProvider: "none" }
                                : {}),
                            tbankRebillId: rebillId,
                            tbankCardId: cardId,
                            tbankCardMask: cardMask,
                            tbankCardBoundAt:
                                new Date(),
                        },
                        { transaction }
                    );
                }
            }

            await sequelize.query(
                `
                UPDATE tbank_card_bind_attempts
                SET
                    rebill_id = :rebillId,
                    card_id = :cardId,
                    card_mask = :cardMask,
                    payment_confirmed = :paymentConfirmed,
                    confirmed = :confirmed
                WHERE payment_id = :paymentId
                `,
                {
                    replacements: {
                        rebillId: rebillId || null,
                        cardId: cardId || null,
                        cardMask,
                        paymentConfirmed:
                            paymentConfirmed ? 1 : 0,
                        confirmed: ready ? 1 : 0,
                        paymentId,
                    },
                    transaction,
                }
            );

            return true;
        }
    );
}

module.exports = {
    registerPremiumBinding,
    processPremiumBindingNotification,
};
