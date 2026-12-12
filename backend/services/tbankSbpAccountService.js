"use strict";

const { QueryTypes } = require("sequelize");

const {
    sequelize,
    User,
} = require("../models");

const {
    validateConfirmedSbpAccount,
} = require("./tbankSbpAccountRules");

const {
    encryptPaymentToken,
    fingerprintPaymentToken,
} = require("./paymentTokenCrypto");

const {
    getSbpPaymentPurpose,
} = require("./tbankSbpPaymentPurposeRules");

function fail() {
    return Object.assign(
        new Error(
            "Не удалось подтвердить сохранение банковского счёта"
        ),
        { httpStatus: 409 }
    );
}

// Внутренний сервис.
// Вызывается исключительно после проверки
// подлинности банковского подтверждения.
// Не подключать напрямую к пользовательскому API.

async function saveConfirmedSbpAccount({
    purpose = "premium",
    userId,
    paymentIntentId,
    paymentId,
    requestKey,
    accountToken,
} = {}) {
    const { table } = getSbpPaymentPurpose(purpose);

    const uid = Number(userId);
    const intentId = Number(paymentIntentId);

    if (
        !Number.isSafeInteger(uid) ||
        uid <= 0 ||
        !Number.isSafeInteger(intentId) ||
        intentId <= 0
    ) {
        throw fail();
    }

    return sequelize.transaction(async transaction => {
        const user = await User.findByPk(uid, {
            transaction,
            lock: transaction.LOCK.UPDATE,
        });

        if (
            !user ||
            user.accountDeletionState === "deleting" ||
            user.accountDeletionState === "deleted"
        ) {
            throw fail();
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
                    intentId,
                    userId: uid,
                },
                type: QueryTypes.SELECT,
                transaction,
            }
        );

        const purchase = purchases[0];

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

        if (!purchase || !binding) {
            throw fail();
        }

        // Отозванную или отклонённую попытку
        // нельзя восстановить поздним уведомлением.
        if (
            ["revoked", "failed"]
                .includes(binding.status)
        ) {
            return {
                saved: false,
                status: binding.status,
            };
        }

        const alreadyBound =
            binding.status === "bound";

        const verified = validateConfirmedSbpAccount({
            purpose,
            purchase,

            binding: alreadyBound
                ? {
                    ...binding,
                    status: "pending",
                }
                : binding,

            paymentId,
            requestKey,
            accountToken,
        });

        const context = {
            userId: verified.userId,
            methodType: "sbp",
        };

        const fingerprint = fingerprintPaymentToken(
            accountToken,
            context
        );

        const methods = await sequelize.query(
            `
            SELECT
                id,
                status,
                revoked_at,
                nspk_bank_id
            FROM user_payment_methods
            WHERE user_id = :userId
              AND provider = 'tbank'
              AND method_type = 'sbp'
              AND token_fingerprint = :fingerprint
            LIMIT 1
            FOR UPDATE
            `,
            {
                replacements: {
                    userId: uid,
                    fingerprint,
                },
                type: QueryTypes.SELECT,
                transaction,
            }
        );

        const existing = methods[0];

        // Повторная доставка уведомления
        // после завершения привязки.
        if (alreadyBound) {
            if (
                !existing ||
                String(existing.id) !==
                    String(binding.payment_method_id) ||
                existing.nspk_bank_id !==
                    verified.nspkBankId
            ) {
                throw fail();
            }

            return {
                saved:
                    existing.status === "active" &&
                    !existing.revoked_at,
                reused: true,
                status: existing.revoked_at
                    ? "revoked"
                    : existing.status,
                paymentMethodId: String(existing.id),
            };
        }

        // Старый токен удалённого счёта
        // не должен автоматически активироваться.
        if (
            existing &&
            (
                existing.status !== "active" ||
                existing.revoked_at
            )
        ) {
            await sequelize.query(
                `
                UPDATE tbank_sbp_binding_intents
                SET status = 'revoked'
                WHERE id = :bindingId
                  AND user_id = :userId
                  AND status = 'pending'
                `,
                {
                    replacements: {
                        bindingId: binding.id,
                        userId: uid,
                    },
                    transaction,
                }
            );

            return {
                saved: false,
                status: "revoked",
            };
        }

        if (
            existing &&
            existing.nspk_bank_id !==
                verified.nspkBankId
        ) {
            throw fail();
        }

        let methodId = existing
            ? existing.id
            : null;

        if (!methodId) {
            const encrypted = encryptPaymentToken(
                accountToken,
                context
            );

            await sequelize.query(
                `
                INSERT INTO user_payment_methods (
                    user_id,
                    provider,
                    method_type,
                    bank_name,
                    nspk_bank_id,
                    account_token_encrypted,
                    token_fingerprint,
                    status,
                    consent_version,
                    consent_at
                )
                VALUES (
                    :userId,
                    'tbank',
                    'sbp',
                    :bankName,
                    :bankId,
                    :encrypted,
                    :fingerprint,
                    'active',
                    :consentVersion,
                    :consentAt
                )
                `,
                {
                    replacements: {
                        userId: uid,
                        bankName:
                            binding.bank_name || null,
                        bankId:
                            verified.nspkBankId,
                        encrypted,
                        fingerprint,
                        consentVersion:
                            verified.consentVersion,
                        consentAt:
                            verified.consentAt,
                    },
                    transaction,
                }
            );

            const created = await sequelize.query(
                `
                SELECT id
                FROM user_payment_methods
                WHERE user_id = :userId
                  AND provider = 'tbank'
                  AND method_type = 'sbp'
                  AND token_fingerprint = :fingerprint
                LIMIT 1
                FOR UPDATE
                `,
                {
                    replacements: {
                        userId: uid,
                        fingerprint,
                    },
                    type: QueryTypes.SELECT,
                    transaction,
                }
            );

            if (created.length !== 1) {
                throw fail();
            }

            methodId = created[0].id;
        }

        await sequelize.query(
            `
            UPDATE tbank_sbp_binding_intents
            SET
                status = 'bound',
                payment_method_id = :methodId
            WHERE id = :bindingId
              AND user_id = :userId
              AND status = 'pending'
            `,
            {
                replacements: {
                    methodId,
                    bindingId: binding.id,
                    userId: uid,
                },
                transaction,
            }
        );

        return {
            saved: true,
            reused: Boolean(existing),
            status: "active",
            paymentMethodId: String(methodId),
        };
    });
}

module.exports = {
    saveConfirmedSbpAccount,
};
