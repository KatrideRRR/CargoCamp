"use strict";

const {
    QueryTypes,
} = require("sequelize");

const {
    sequelize,
    User,
} = require("../models");

const {
    requestTBank,
} = require("../config/tbankClient");

const yooKassa =
    require("../config/yookassaClient");

const {
    applyConfirmedPayment,
} = require("./paymentReceiptService");

const {
    sendBusinessCashPayment,
} = require("./businessCashService");

const {
    verifyPremiumPayment,
} = require("./premiumPaymentVerification");

const {
    fail,
    existingPremiumPaymentResponse,
} = require("./premiumPaymentIntentRules");

async function getPremiumIntent({
    intentId,
    userId,
}) {
    const id = Number(intentId);
    const uid = Number(userId);

    if (
        !Number.isSafeInteger(id) ||
        id <= 0 ||
        !Number.isSafeInteger(uid) ||
        uid <= 0
    ) {
        throw fail(
            "Некорректный идентификатор покупки",
            400
        );
    }

    const rows = await sequelize.query(
        `
        SELECT *
        FROM premium_payment_intents
        WHERE id = :intentId
          AND user_id = :userId
        LIMIT 1
        `,
        {
            replacements: {
                intentId: id,
                userId: uid,
            },
            type: QueryTypes.SELECT,
        }
    );

    if (!rows.length) {
        throw fail(
            "Покупка Premium не найдена",
            404
        );
    }

    return rows[0];
}

async function updateVerifiedPremiumIntent({
    intent,
    result,
}) {
    return sequelize.transaction(
        async transaction => {
            const user = await User.findByPk(
                intent.user_id,
                {
                    transaction,
                    lock:
                        transaction.LOCK.UPDATE,
                }
            );

            if (!user) {
                throw fail(
                    "Пользователь не найден",
                    404
                );
            }

            const rows = await sequelize.query(
                `
                SELECT *
                FROM premium_payment_intents
                WHERE id = :intentId
                  AND user_id = :userId
                LIMIT 1
                FOR UPDATE
                `,
                {
                    replacements: {
                        intentId: intent.id,
                        userId: intent.user_id,
                    },
                    type: QueryTypes.SELECT,
                    transaction,
                }
            );

            const current = rows[0];

            if (
                !current ||
                current.provider !==
                    intent.provider ||
                (
                    current.provider_payment_id &&
                    String(
                        current.provider_payment_id
                    ) !== result.paymentId
                )
            ) {
                throw fail(
                    "Конфликт данных покупки Premium"
                );
            }

            // Не позволяем запоздавшему ответу
            // банка отменить уже учтённую оплату.
            if (
                current.payment_status ===
                    "succeeded" ||
                (
                    current.payment_status ===
                        "failed" &&
                    result.paymentStatus !==
                        "succeeded"
                )
            ) {
                return current;
            }

            await sequelize.query(
                `
                UPDATE premium_payment_intents
                SET
                    provider_payment_id = :paymentId,
                    provider_status = :providerStatus,
                    payment_status = :paymentStatus
                WHERE id = :intentId
                `,
                {
                    replacements: {
                        intentId: current.id,
                        paymentId: result.paymentId,

                        providerStatus:
                            result.providerStatus,

                        paymentStatus:
                            result.paymentStatus,
                    },
                    transaction,
                }
            );

            const updated =
                await sequelize.query(
                    `
                    SELECT *
                    FROM premium_payment_intents
                    WHERE id = :intentId
                    `,
                    {
                        replacements: {
                            intentId: current.id,
                        },
                        transaction,
                        type: QueryTypes.SELECT,
                    }
                );

            return updated[0];
        }
    );
}

async function settleVerifiedPremiumPayment({
    intent,
    payment,
}) {
    const result =
        verifyPremiumPayment({
            intent,
            payment,
            terminalKey:
                process.env.TBANK_TERMINAL_KEY,
        });

    if (result.paymentStatus === "succeeded") {
        // Сначала учитываем деньги и активируем
        // Premium через существующий защищённый
        // журнал payment_receipts.
        await applyConfirmedPayment({
            provider: intent.provider,
            paymentId: result.paymentId,
            userId: Number(intent.user_id),
            purpose: "premium",
            duration: intent.duration,
            amountKopecks:
                result.amountKopecks,
        });
    }

    // Только после успешного учёта разрешаем
    // считать покупку завершённой.
    const updated =
        await updateVerifiedPremiumIntent({
            intent,
            result,
        });

    if (result.paymentStatus === "succeeded") {
        // Используем существующую интеграцию.
        // Повторная передача должна быть
        // идемпотентной по provider + paymentId.
        await sendBusinessCashPayment({
            provider: intent.provider,
            paymentId: result.paymentId,
            kind: "premium",
            amountKopecks:
                result.amountKopecks,
            userId: Number(intent.user_id),
            orderId: null,
            occurredAt:
                new Date().toISOString(),
        });
    }

    return existingPremiumPaymentResponse(
        updated
    );
}

async function reconcilePremiumPayment({
    intentId,
    userId,
}) {
    const intent =
        await getPremiumIntent({
            intentId,
            userId,
        });

    if (
        ["succeeded", "failed"]
            .includes(intent.payment_status)
    ) {
        return existingPremiumPaymentResponse(
            intent
        );
    }

    if (!intent.provider_payment_id) {
        // Отсутствие PaymentId не доказывает,
        // что банк не получил запрос.
        // Новую оплату не создаём.
        return existingPremiumPaymentResponse(
            intent
        );
    }

    let payment;

    if (intent.provider === "tbank") {
        payment = await requestTBank(
            "GetState",
            {
                PaymentId:
                    String(
                        intent.provider_payment_id
                    ),
            }
        );
    } else if (intent.provider === "yookassa") {
        payment = await yooKassa.getPayment(
            String(intent.provider_payment_id)
        );
    } else {
        throw fail(
            "Неизвестный платёжный провайдер"
        );
    }

    return settleVerifiedPremiumPayment({
        intent,
        payment,
    });
}


// Отмена ручной покупки после закрытия банковской страницы.
// Автосписания и авторизованные операции не отменяем.
async function cancelPremiumPayment({
    intentId,
    userId,
}) {
    const intent = await getPremiumIntent({
        intentId,
        userId,
    });

    if (["succeeded", "failed"].includes(
        intent.payment_status
    )) {
        return existingPremiumPaymentResponse(intent);
    }

    if (
        intent.provider !== "tbank" ||
        intent.payment_mode !== "redirect" ||
        !intent.provider_payment_id
    ) {
        return reconcilePremiumPayment({
            intentId,
            userId,
        });
    }

    const paymentId = String(
        intent.provider_payment_id
    );

    const payment = await requestTBank(
        "GetState",
        { PaymentId: paymentId }
    );

    if (payment?.Success !== true) {
        throw fail(
            "Не удалось проверить состояние платежа",
            503
        );
    }

    verifyPremiumPayment({
        intent,
        payment,
        terminalKey: process.env.TBANK_TERMINAL_KEY,
    });

    if (["NEW", "FORM_SHOWED"].includes(payment.Status)) {
        const {
            cancelVerifiedNewPayment,
        } = require("./tbankRejectedChargeQueue");

        await cancelVerifiedNewPayment({
            allowFormShowed: true,
            requestTBank,
            paymentId,
            orderId: intent.provider_order_id,
            terminalKey:
                process.env.TBANK_TERMINAL_KEY,
            amountKopecks:
                Number(intent.amount_kopecks),
        });

        return reconcilePremiumPayment({
            intentId,
            userId,
        });
    }

    // Не считаем закрытие окна доказательством отмены.
    // Остальные состояния обрабатываем штатной сверкой.
    return settleVerifiedPremiumPayment({
        intent,
        payment,
    });
}

module.exports = {
    cancelPremiumPayment,
    getPremiumIntent,
    updateVerifiedPremiumIntent,
    settleVerifiedPremiumPayment,
    reconcilePremiumPayment,
};
