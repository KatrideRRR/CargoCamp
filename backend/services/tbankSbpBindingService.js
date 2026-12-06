"use strict";

const { QueryTypes } = require("sequelize");

const {
    sequelize,
    User,
} = require("../models");

const {
    normalizeSbpBindingIntent,
} = require("./tbankSbpBindingRules");

const {
    getSbpPaymentPurpose,
} = require("./tbankSbpPaymentPurposeRules");

function fail(message, httpStatus = 409) {
    return Object.assign(
        new Error(message),
        { httpStatus }
    );
}

async function registerSbpBinding(input) {
    const data = normalizeSbpBindingIntent({
        ...input,
    });

    const purpose = data.purpose;
    const { table } = getSbpPaymentPurpose(purpose);

    return sequelize.transaction(async transaction => {
        const user = await User.findByPk(
            data.userId,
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

        const purchases = await sequelize.query(
            `
            SELECT *
            FROM ${table}
            WHERE id = :intentId
              AND user_id = :userId
            LIMIT 1
            FOR UPDATE
            `,
            {
                replacements: {
                    purpose,
                    intentId: data.paymentIntentId,
                    userId: data.userId,
                },
                type: QueryTypes.SELECT,
                transaction,
            }
        );

        const purchase = purchases[0];

        if (!purchase) {
            throw fail("Покупка не найдена", 404);
        }

        if (
            purchase.provider !== "tbank" ||
            purchase.payment_mode !== "sbp_bind" ||
            Number(purchase.agreement_confirmed) !== 1 ||
            purchase.nspk_bank_id !== data.nspkBankId ||
            !purchase.provider_order_id ||
            !Number.isSafeInteger(
                Number(purchase.amount_kopecks)
            ) ||
            Number(purchase.amount_kopecks) <= 0
        ) {
            throw fail(
                "Некорректная банковская операция"
            );
        }

        const rows = await sequelize.query(
            `
            SELECT *
            FROM tbank_sbp_binding_intents
            WHERE purpose = :purpose
              AND payment_intent_id = :intentId
            LIMIT 1
            FOR UPDATE
            `,
            {
                replacements: {
                    purpose,
                    intentId: data.paymentIntentId,
                },
                type: QueryTypes.SELECT,
                transaction,
            }
        );

        const existing = rows[0];

        if (existing) {
            if (
                Number(existing.user_id) !== data.userId ||
                existing.nspk_bank_id !== data.nspkBankId ||
                existing.provider_order_id !==
                    purchase.provider_order_id ||
                Number(existing.expected_amount_kopecks) !==
                    Number(purchase.amount_kopecks)
            ) {
                throw fail(
                    "Параметры привязки уже зарегистрированы"
                );
            }

            return {
                id: Number(existing.id),
                created: false,
                status: existing.status,
            };
        }

        if (
            purchase.payment_status !== "creating" ||
            purchase.provider_payment_id
        ) {
            throw fail(
                "Нельзя добавить привязку после создания платежа"
            );
        }

        await sequelize.query(
            `
            INSERT INTO tbank_sbp_binding_intents (
                user_id,
                purpose,
                payment_intent_id,
                provider_order_id,
                expected_amount_kopecks,
                nspk_bank_id,
                consent_version,
                consent_at,
                status
            )
            VALUES (
                :userId,
                :purpose,
                :intentId,
                :orderId,
                :amount,
                :bankId,
                :consentVersion,
                CURRENT_TIMESTAMP(3),
                'creating'
            )
            `,
            {
                replacements: {
                    purpose,
                    userId: data.userId,
                    intentId: data.paymentIntentId,
                    orderId: purchase.provider_order_id,
                    amount: Number(
                        purchase.amount_kopecks
                    ),
                    bankId: data.nspkBankId,
                    consentVersion: data.consentVersion,
                },
                transaction,
            }
        );

        const created = await sequelize.query(
            `
            SELECT id, status
            FROM tbank_sbp_binding_intents
            WHERE purpose = :purpose
              AND payment_intent_id = :intentId
              AND user_id = :userId
            `,
            {
                replacements: {
                    purpose,
                    intentId: data.paymentIntentId,
                    userId: data.userId,
                },
                type: QueryTypes.SELECT,
                transaction,
            }
        );

        if (created.length !== 1) {
            throw fail(
                "Не удалось зарегистрировать привязку"
            );
        }

        return {
            id: Number(created[0].id),
            created: true,
            status: created[0].status,
        };
    });
}

async function recordSbpBindingIdentifiers({
    purpose,
    userId,
    paymentIntentId,
    paymentId,
    requestKey = null,
} = {}) {
    const uid = Number(userId);
    const intentId = Number(paymentIntentId);
    const bankPaymentId = String(paymentId || "");

    const { table } = getSbpPaymentPurpose(purpose);

    if (
        !Number.isSafeInteger(uid) ||
        uid <= 0 ||
        !Number.isSafeInteger(intentId) ||
        intentId <= 0 ||
        !/^\d{1,128}$/.test(bankPaymentId) ||
        (
            requestKey !== null &&
            (
                typeof requestKey !== "string" ||
                !/^[0-9]{1,255}(?![\s\S])/.test(requestKey)
            )
        )
    ) {
        throw fail(
            "Некорректные идентификаторы привязки",
            400
        );
    }

    return sequelize.transaction(async transaction => {
        const user = await User.findByPk(uid, {
            transaction,
            lock: transaction.LOCK.UPDATE,
        });

        if (!user) {
            throw fail("Пользователь не найден", 404);
        }

        const purchases = await sequelize.query(
            `
            SELECT *
            FROM ${table}
            WHERE id = :intentId
              AND user_id = :userId
            LIMIT 1
            FOR UPDATE
            `,
            {
                replacements: {
                    purpose,
                    intentId,
                    userId: uid,
                },
                type: QueryTypes.SELECT,
                transaction,
            }
        );

        const purchase = purchases[0];

        if (
            !purchase ||
            purchase.provider !== "tbank" ||
            purchase.payment_mode !== "sbp_bind" ||
            Number(purchase.agreement_confirmed) !== 1 ||
            String(purchase.provider_payment_id) !==
                bankPaymentId
        ) {
            throw fail(
                "Банковская операция не соответствует покупке"
            );
        }

        const bindings = await sequelize.query(
            `
            SELECT *
            FROM tbank_sbp_binding_intents
            WHERE purpose = :purpose
              AND payment_intent_id = :intentId
              AND user_id = :userId
            LIMIT 1
            FOR UPDATE
            `,
            {
                replacements: {
                    purpose,
                    intentId,
                    userId: uid,
                },
                type: QueryTypes.SELECT,
                transaction,
            }
        );

        const binding = bindings[0];

        if (
            !binding ||
            binding.provider_order_id !==
                purchase.provider_order_id ||
            Number(binding.expected_amount_kopecks) !==
                Number(purchase.amount_kopecks) ||
            binding.nspk_bank_id !==
                purchase.nspk_bank_id
        ) {
            throw fail(
                "Попытка привязки не соответствует покупке"
            );
        }

        if (
            binding.provider_payment_id &&
            String(binding.provider_payment_id) !==
                bankPaymentId
        ) {
            throw fail(
                "Конфликт PaymentId привязки"
            );
        }

        if (
            requestKey !== null &&
            binding.provider_request_key &&
            binding.provider_request_key !== requestKey
        ) {
            throw fail(
                "Конфликт RequestKey привязки"
            );
        }

        if (
            !["creating", "pending"]
                .includes(binding.status)
        ) {
            return {
                id: Number(binding.id),
                status: binding.status,
                updated: false,
            };
        }

        if (purchase.payment_status === "failed") {
            throw fail(
                "Покупка завершилась неуспешно"
            );
        }

        await sequelize.query(
            `
            UPDATE tbank_sbp_binding_intents
            SET
                provider_payment_id = :paymentId,
                provider_request_key = COALESCE(
                    provider_request_key,
                    :requestKey
                ),
                status = 'pending'
            WHERE id = :bindingId
              AND user_id = :userId
              AND status IN ('creating', 'pending')
            `,
            {
                replacements: {
                    bindingId: binding.id,
                    userId: uid,
                    paymentId: bankPaymentId,
                    requestKey,
                },
                transaction,
            }
        );

        return {
            id: Number(binding.id),
            status: "pending",
            updated: true,
        };
    });
}

function registerPremiumSbpBinding(input) {
    return registerSbpBinding({
        ...input,
        purpose: "premium",
    });
}

function recordPremiumSbpBindingIdentifiers(input) {
    return recordSbpBindingIdentifiers({
        ...input,
        purpose: "premium",
    });
}

function registerDebtSbpBinding(input) {
    return registerSbpBinding({
        ...input,
        purpose: "debt",
    });
}

function recordDebtSbpBindingIdentifiers(input) {
    return recordSbpBindingIdentifiers({
        ...input,
        purpose: "debt",
    });
}

module.exports = {
    registerPremiumSbpBinding,
    recordPremiumSbpBindingIdentifiers,
    registerDebtSbpBinding,
    recordDebtSbpBindingIdentifiers,
};
