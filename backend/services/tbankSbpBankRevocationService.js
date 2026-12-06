"use strict";

const { QueryTypes } = require("sequelize");

const {
    sequelize,
    User,
} = require("../models");

const {
    fingerprintPaymentToken,
} = require("./paymentTokenCrypto");

const {
    validateBindingRequestKey,
} = require("./tbankSbpBindingRules");

const {
    getSbpPaymentPurpose,
} = require("./tbankSbpPaymentPurposeRules");

async function revokeBankSbpBinding({
    purpose = "premium",
    userId,
    paymentIntentId,
    requestKey,
    accountToken,
} = {}) {
    getSbpPaymentPurpose(purpose);

    const uid = Number(userId);
    const intentId = Number(paymentIntentId);

    validateBindingRequestKey(requestKey);

    if (
        !Number.isSafeInteger(uid) ||
        uid <= 0 ||
        !Number.isSafeInteger(intentId) ||
        intentId <= 0 ||
        typeof accountToken !== "string" ||
        !accountToken.trim()
    ) {
        throw new Error(
            "Invalid SBP revocation parameters"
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
                throw new Error(
                    "SBP binding owner not found"
                );
            }

            const rows = await sequelize.query(
                `
                SELECT *
                FROM tbank_sbp_binding_intents
                WHERE user_id = :userId
                  AND purpose = :purpose
                  AND payment_intent_id = :intentId
                  AND provider_request_key = :requestKey
                LIMIT 1
                FOR UPDATE
                `,
                {
                    replacements: {
                        purpose,
                        userId: uid,
                        intentId,
                        requestKey,
                    },
                    type: QueryTypes.SELECT,
                    transaction,
                }
            );

            const binding = rows[0];

            if (!binding) {
                throw new Error(
                    "SBP binding not found"
                );
            }

            if (
                binding.status === "revoked" ||
                binding.status === "failed"
            ) {
                return {
                    revoked: true,
                    alreadyRevoked: true,
                };
            }

            if (binding.payment_method_id) {
                const fingerprint =
                    fingerprintPaymentToken(
                        accountToken,
                        {
                            userId: uid,
                            methodType: "sbp",
                        }
                    );

                const methods =
                    await sequelize.query(
                        `
                        SELECT id
                        FROM user_payment_methods
                        WHERE id = :methodId
                          AND user_id = :userId
                          AND provider = 'tbank'
                          AND method_type = 'sbp'
                          AND token_fingerprint = :fingerprint
                        LIMIT 1
                        FOR UPDATE
                        `,
                        {
                            replacements: {
                                methodId:
                                    binding.payment_method_id,
                                userId: uid,
                                fingerprint,
                            },
                            type: QueryTypes.SELECT,
                            transaction,
                        }
                    );

                if (methods.length !== 1) {
                    throw new Error(
                        "SBP revocation token mismatch"
                    );
                }

                await sequelize.query(
                    `
                    UPDATE user_payment_methods
                    SET
                        status = 'revoked',
                        account_token_encrypted = NULL,
                        revoked_at = COALESCE(
                            revoked_at,
                            CURRENT_TIMESTAMP(3)
                        )
                    WHERE id = :methodId
                      AND user_id = :userId
                      AND provider = 'tbank'
                      AND method_type = 'sbp'
                    `,
                    {
                        replacements: {
                            methodId:
                                binding.payment_method_id,
                            userId: uid,
                        },
                        transaction,
                    }
                );

                await sequelize.query(
                    `
                    UPDATE tbank_sbp_binding_intents
                    SET status = 'revoked'
                    WHERE user_id = :userId
                      AND payment_method_id = :methodId
                      AND status = 'bound'
                    `,
                    {
                        replacements: {
                            userId: uid,
                            methodId:
                                binding.payment_method_id,
                        },
                        transaction,
                    }
                );
            }

            await sequelize.query(
                `
                UPDATE tbank_sbp_binding_intents
                SET status = 'revoked'
                WHERE id = :bindingId
                  AND user_id = :userId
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
                revoked: true,
                alreadyRevoked: false,
            };
        }
    );
}

module.exports = {
    revokeBankSbpBinding,
};
