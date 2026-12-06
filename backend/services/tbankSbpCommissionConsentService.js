"use strict";

const { QueryTypes } = require("sequelize");

const {
    sequelize,
    User,
} = require("../models");

const {
    lockActiveSavedSbpAccount,
} = require("./tbankSavedSbpLookupService");

function fail(message, httpStatus = 409) {
    return Object.assign(
        new Error(message),
        { httpStatus }
    );
}

function validId(value) {
    const id = Number(value);

    if (!Number.isSafeInteger(id) || id <= 0) {
        throw fail(
            "Некорректный идентификатор",
            400
        );
    }

    return id;
}

async function getSbpCommissionConsent(userId) {
    const uid = validId(userId);

    const rows = await sequelize.query(
        `
        SELECT
            c.payment_method_id,
            c.consent_at
        FROM user_sbp_commission_consents c
        INNER JOIN user_payment_methods m
            ON m.id = c.payment_method_id
            AND m.user_id = c.user_id
        WHERE c.user_id = :userId
          AND c.enabled = 1
          AND c.revoked_at IS NULL
          AND m.provider = 'tbank'
          AND m.method_type = 'sbp'
          AND m.status = 'active'
          AND m.revoked_at IS NULL
          AND m.account_token_encrypted IS NOT NULL
          AND m.account_token_encrypted <> ''
        LIMIT 1
        `,
        {
            replacements: { userId: uid },
            type: QueryTypes.SELECT,
        }
    );

    const row = rows[0];

    return {
        enabled: Boolean(row),
        paymentMethodId:
            row ? String(row.payment_method_id) : null,
        consentAt:
            row ? row.consent_at : null,
        available:
            process.env.TBANK_SBP_AUTO_COMMISSION_ENABLED
                === "true" &&
            process.env.TBANK_SBP_BINDING_ENABLED
                === "true" &&
            process.env.TBANK_SBP_CHARGE_ENABLED
                === "true",
    };
}

async function setSbpCommissionConsent({
    userId,
    paymentMethodId,
    enabled,
    agreementConfirmed,
} = {}) {
    const uid = validId(userId);

    if (typeof enabled !== "boolean") {
        throw fail(
            "Некорректное состояние автосписания",
            400
        );
    }

    if (enabled) {
        if (agreementConfirmed !== true) {
            throw fail(
                "Подтвердите согласие на автосписание комиссии",
                400
            );
        }

        if (
            process.env.TBANK_SBP_AUTO_COMMISSION_ENABLED !== "true" ||
            process.env.TBANK_SBP_BINDING_ENABLED !== "true" ||
            process.env.TBANK_SBP_CHARGE_ENABLED !== "true"
        ) {
            throw fail(
                "Автосписание через СБП пока недоступно",
                503
            );
        }
    }

    return sequelize.transaction(
        async transaction => {
            const user = await User.findByPk(uid, {
                transaction,
                lock: transaction.LOCK.UPDATE,
            });

            if (!user) {
                throw fail("Пользователь не найден", 404);
            }

            if (!enabled) {
                await sequelize.query(
                    `
                    UPDATE user_sbp_commission_consents
                    SET enabled = 0,
                        revoked_at = CURRENT_TIMESTAMP(3)
                    WHERE user_id = :userId
                    `,
                    {
                        replacements: { userId: uid },
                        transaction,
                    }
                );

                return {
                    enabled: false,
                    paymentMethodId: null,
                };
            }

            const methodId = validId(paymentMethodId);

            await lockActiveSavedSbpAccount({
                userId: uid,
                paymentMethodId: methodId,
                transaction,
            });

            await sequelize.query(
                `
                INSERT INTO user_sbp_commission_consents (
                    user_id,
                    payment_method_id,
                    enabled,
                    consent_version,
                    consent_at
                ) VALUES (
                    :userId,
                    :methodId,
                    1,
                    '1.0',
                    CURRENT_TIMESTAMP(3)
                )
                ON DUPLICATE KEY UPDATE
                    payment_method_id = :methodId,
                    enabled = 1,
                    consent_version = '1.0',
                    consent_at = CURRENT_TIMESTAMP(3),
                    revoked_at = NULL
                `,
                {
                    replacements: {
                        userId: uid,
                        methodId,
                    },
                    transaction,
                }
            );

            // Одновременно может быть выбран только
            // один механизм автоматического списания.
            await user.update(
                { autoCommissionProvider: "none" },
                { transaction }
            );

            return {
                enabled: true,
                paymentMethodId: String(methodId),
            };
        }
    );
}

module.exports = {
    getSbpCommissionConsent,
    setSbpCommissionConsent,
};
