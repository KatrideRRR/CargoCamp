"use strict";

const {
    randomUUID,
} = require("node:crypto");

const {
    QueryTypes,
} = require("sequelize");

const {
    sequelize,
    User,
} = require("../models");

const {
    fail,
    normalizePremiumRequest,
    assertSamePremiumPurchase,
} = require("./premiumPaymentIntentRules");

async function claimPremiumPaymentIntent(input) {
    const request =
        normalizePremiumRequest(input);

    const {
        userId,
        provider,
        duration,
        paymentMode,
        requestKey,
        agreementConfirmed,
        amountKopecks,
        nspkBankId,
        savedPaymentMethodId,
    } = request;

    return sequelize.transaction(
        async transaction => {
            const user = await User.findByPk(
                userId,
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

            if (
                user.accountDeletionState === "deleting" ||
                user.accountDeletionState === "deleted"
            ) {
                throw fail(
                    "Оплата для удаляемого аккаунта недоступна",
                    409
                );
            }

            // Повтор ранее созданной покупки,
            // даже если она уже завершена.
            const repeated = await sequelize.query(
                `
                SELECT *
                FROM premium_payment_intents
                WHERE user_id = :userId
                  AND request_key = :requestKey
                LIMIT 1
                FOR UPDATE
                `,
                {
                    replacements: {
                        userId,
                        requestKey,
                    },
                    transaction,
                    type: QueryTypes.SELECT,
                }
            );

            if (repeated.length) {
                assertSamePremiumPurchase(
                    repeated[0],
                    request
                );

                return {
                    created: false,
                    intent: repeated[0],
                };
            }

            // Не создаём новую покупку поверх
            // незавершённой банковской операции.
            const active = await sequelize.query(
                `
                SELECT *
                FROM premium_payment_intents
                WHERE user_id = :userId
                  AND active_slot = 1
                LIMIT 1
                FOR UPDATE
                `,
                {
                    replacements: {
                        userId,
                    },
                    transaction,
                    type: QueryTypes.SELECT,
                }
            );

            if (active.length) {
                return {
                    created: false,
                    conflict: true,
                    intent: active[0],
                };
            }

            if (paymentMode === "saved_card") {
                const hasCard =
                    provider === "yookassa"
                        ? Boolean(
                            user.yookassa_payment_method_id
                        )
                        : Boolean(
                            user.autoCommissionProvider === "tbank" &&
                            user.tbankRebillId &&
                            user.tbankCardId
                        );

                if (!hasCard) {
                    throw fail(
                        "Сохранённая карта недоступна"
                    );
                }
            }

            if (paymentMode === "saved_sbp") {
                const methods = await sequelize.query(
                    `
                    SELECT id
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
                            methodId: savedPaymentMethodId,
                            userId,
                        },
                        transaction,
                        type: QueryTypes.SELECT,
                    }
                );

                if (methods.length !== 1) {
                    throw fail(
                        "Сохранённый банковский счёт недоступен"
                    );
                }
            }

            const idempotencyKey =
                randomUUID();

            const bankOrderId =
                provider === "tbank"
                    ? `premium_${userId}_${duration}_` +
                        Date.now()
                    : null;

            await sequelize.query(
                `
                INSERT INTO premium_payment_intents (
                    user_id,
                    provider,
                    duration,
                    payment_mode,
                    nspk_bank_id,
                    saved_payment_method_id,
                    amount_kopecks,
                    agreement_confirmed,
                    request_key,
                    idempotency_key,
                    provider_order_id,
                    payment_status
                )
                VALUES (
                    :userId,
                    :provider,
                    :duration,
                    :paymentMode,
                    :nspkBankId,
                    :savedPaymentMethodId,
                    :amountKopecks,
                    :agreementConfirmed,
                    :requestKey,
                    :idempotencyKey,
                    :bankOrderId,
                    'creating'
                )
                `,
                {
                    replacements: {
                        userId,
                        provider,
                        duration,
                        paymentMode,
                        nspkBankId: nspkBankId ?? null,
                        savedPaymentMethodId:
                            savedPaymentMethodId ?? null,
                        amountKopecks,

                        agreementConfirmed:
                            agreementConfirmed
                                ? 1
                                : 0,

                        requestKey,
                        idempotencyKey,
                        bankOrderId,
                    },
                    transaction,
                }
            );

            const rows = await sequelize.query(
                `
                SELECT *
                FROM premium_payment_intents
                WHERE user_id = :userId
                  AND request_key = :requestKey
                LIMIT 1
                `,
                {
                    replacements: {
                        userId,
                        requestKey,
                    },
                    transaction,
                    type: QueryTypes.SELECT,
                }
            );

            if (rows.length !== 1) {
                throw fail(
                    "Не удалось зарегистрировать покупку Premium"
                );
            }

            return {
                created: true,
                intent: rows[0],
            };
        }
    );
}

async function recordPremiumProviderPayment({
    intentId,
    userId,
    provider,
    paymentId,
    confirmationUrl = null,
    providerStatus = null,
}) {
    const id = Number(intentId);
    const uid = Number(userId);

    const bankPaymentId =
        String(paymentId || "").trim();

    if (
        !Number.isSafeInteger(id) ||
        id <= 0 ||
        !Number.isSafeInteger(uid) ||
        uid <= 0 ||
        !["yookassa", "tbank"].includes(provider) ||
        !bankPaymentId ||
        bankPaymentId.length > 128 ||
        (
            confirmationUrl &&
            (
                typeof confirmationUrl !== "string" ||
                confirmationUrl.length > 4096 ||
                !confirmationUrl.startsWith("https://")
            )
        )
    ) {
        throw fail(
            "Некорректные параметры банковского платежа"
        );
    }

    return sequelize.transaction(
        async transaction => {
            const user = await User.findByPk(
                uid,
                {
                    transaction,
                    lock: transaction.LOCK.UPDATE,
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
                        intentId: id,
                        userId: uid,
                    },
                    transaction,
                    type: QueryTypes.SELECT,
                }
            );

            const intent = rows[0];

            if (
                !intent ||
                intent.provider !== provider ||
                (
                    intent.provider_payment_id &&
                    String(
                        intent.provider_payment_id
                    ) !== bankPaymentId
                )
            ) {
                throw fail(
                    "Банковская операция не соответствует покупке"
                );
            }

            // Запоздавший ответ Init не должен
            // изменять завершённую покупку.
            if (
                ["succeeded", "failed"]
                    .includes(intent.payment_status)
            ) {
                return intent;
            }

            await sequelize.query(
                `
                UPDATE premium_payment_intents
                SET
                    provider_payment_id = :paymentId,
                    confirmation_url = COALESCE(
                        :confirmationUrl,
                        confirmation_url
                    ),
                    provider_status = :providerStatus,
                    payment_status = CASE
                        WHEN payment_status = 'unknown'
                        THEN 'unknown'
                        ELSE 'pending'
                    END
                WHERE id = :intentId
                `,
                {
                    replacements: {
                        intentId: id,
                        paymentId: bankPaymentId,
                        confirmationUrl:
                            confirmationUrl || null,
                        providerStatus:
                            providerStatus || null,
                    },
                    transaction,
                }
            );

            const updated = await sequelize.query(
                `
                SELECT *
                FROM premium_payment_intents
                WHERE id = :intentId
                `,
                {
                    replacements: {
                        intentId: id,
                    },
                    transaction,
                    type: QueryTypes.SELECT,
                }
            );

            return updated[0];
        }
    );
}

async function markPremiumPaymentUnknown({
    intentId,
    userId,
}) {
    await sequelize.query(
        `
        UPDATE premium_payment_intents
        SET payment_status = 'unknown'
        WHERE id = :intentId
          AND user_id = :userId
          AND payment_status IN (
              'creating',
              'pending'
          )
        `,
        {
            replacements: {
                intentId,
                userId,
            },
        }
    );
}

async function getActivePremiumPaymentIntent({
    userId,
    requestKey = null,
}) {
    if (
        requestKey !== null &&
        (
            typeof requestKey !== "string" ||
            !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(requestKey)
        )
    ) {
        throw fail("Некорректный идентификатор покупки", 400);
    }

    const rows = await sequelize.query(
        `
        SELECT *
        FROM premium_payment_intents
        WHERE user_id = :userId
          AND ${requestKey === null
              ? "active_slot = 1"
              : "request_key = :requestKey"}
        LIMIT 1
        `,
        {
            replacements: {
                userId,
                ...(requestKey !== null ? { requestKey } : {}),
            },
            type: QueryTypes.SELECT,
        }
    );

    return rows[0] || null;
}

// Используется исключительно до первой попытки
// отправить запрос Init в банк.
async function failPremiumBeforeBankRequest({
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

    return sequelize.transaction(async transaction => {
        const user = await User.findByPk(uid, {
            transaction,
            lock: transaction.LOCK.UPDATE,
        });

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
                    intentId: id,
                    userId: uid,
                },
                type: QueryTypes.SELECT,
                transaction,
            }
        );

        const intent = rows[0];

        if (
            !intent ||
            intent.provider !== "tbank" ||
            intent.payment_status !== "creating" ||
            intent.provider_payment_id
        ) {
            return false;
        }

        if (intent.payment_mode === "sbp_bind") {
            await sequelize.query(
                `
                UPDATE tbank_sbp_binding_intents
                SET status = 'failed'
                WHERE purpose = 'premium'
                  AND payment_intent_id = :intentId
                  AND user_id = :userId
                  AND status = 'creating'
                  AND provider_payment_id IS NULL
                  AND provider_request_key IS NULL
                `,
                {
                    replacements: {
                        intentId: id,
                        userId: uid,
                    },
                    transaction,
                }
            );
        }

        await sequelize.query(
            `
            UPDATE premium_payment_intents
            SET
                payment_status = 'failed',
                provider_status = 'LOCAL_PRE_INIT_FAILED'
            WHERE id = :intentId
              AND user_id = :userId
              AND payment_status = 'creating'
              AND provider_payment_id IS NULL
            `,
            {
                replacements: {
                    intentId: id,
                    userId: uid,
                },
                transaction,
            }
        );

        return true;
    });
}

module.exports = {
    failPremiumBeforeBankRequest,
    claimPremiumPaymentIntent,
    recordPremiumProviderPayment,
    markPremiumPaymentUnknown,
    getActivePremiumPaymentIntent,
};
