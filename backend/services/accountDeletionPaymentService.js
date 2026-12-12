"use strict";

const { QueryTypes } = require("sequelize");

const {
    sequelize,
    User,
} = require("../models");

const {
    withLockedUser,
    readCards,
    importLegacyCard,
    removeSavedCard,
} = require("./tbankSavedCardService");

const {
    revokeSavedSbpAccount,
} = require("./tbankSbpAccountManagementService");

const {
    setSbpCommissionConsent,
} = require("./tbankSbpCommissionConsentService");

function assertDeleting(user) {
    if (
        !user ||
        user.role === "admin" ||
        user.accountDeletionState !== "deleting"
    ) {
        throw new Error(
            "Account is not undergoing deletion"
        );
    }
}

async function revokeAccountPaymentMethods({
    userId,
}) {
    const cards = await withLockedUser(
        userId,
        async (user, transaction) => {
            assertDeleting(user);

            await user.update({
                autoCommissionProvider: "none",
            }, {
                transaction,
            });

            await importLegacyCard(
                user,
                transaction
            );

            const rows = await readCards(
                userId,
                transaction
            );

            return rows.filter(
                row => row.status !== "revoked"
            ).map(row => String(row.id));
        }
    );

    await setSbpCommissionConsent({
        userId,
        enabled: false,
    });

    const failedCards = [];

    for (const paymentMethodId of cards) {
        try {
            const result = await removeSavedCard({
                userId,
                paymentMethodId,
            });

            if (result?.success !== true) {
                failedCards.push(paymentMethodId);
            }
        } catch {
            failedCards.push(paymentMethodId);
        }
    }

    const sbpAccounts = await sequelize.query(`
        SELECT CAST(id AS CHAR) AS id
        FROM user_payment_methods
        WHERE user_id = :userId
          AND provider = 'tbank'
          AND method_type = 'sbp'
          AND status <> 'revoked'
    `, {
        replacements: { userId },
        type: QueryTypes.SELECT,
    });

    for (const account of sbpAccounts) {
        await revokeSavedSbpAccount({
            userId,
            paymentMethodId: account.id,
        });
    }

    return sequelize.transaction(
        async transaction => {
            const user = await User.findByPk(
                userId,
                {
                    transaction,
                    lock: transaction.LOCK.UPDATE,
                }
            );

            assertDeleting(user);

            await sequelize.query(`
                UPDATE users
                SET tbank_binding_generation =
                    tbank_binding_generation + 1
                WHERE id = :userId
            `, {
                replacements: { userId },
                transaction,
            });


            await sequelize.query(`
                UPDATE tbank_sbp_binding_intents
                SET status = 'revoked'
                WHERE user_id = :userId
                  AND status IN (
                      'creating', 'pending', 'bound'
                  )
            `, {
                replacements: { userId },
                transaction,
            });

            const [remaining] =
                await sequelize.query(`
                    SELECT COUNT(*) AS count
                    FROM user_payment_methods
                    WHERE user_id = :userId
                      AND (
                          status <> 'revoked'
                          OR provider_rebill_id_encrypted
                              IS NOT NULL
                          OR account_token_encrypted
                              IS NOT NULL
                      )
                `, {
                    replacements: { userId },
                    type: QueryTypes.SELECT,
                    transaction,
                });

            const remainingCount =
                Number(remaining?.count);

            if (
                !Number.isSafeInteger(remainingCount) ||
                remainingCount < 0
            ) {
                throw new Error(
                    "Invalid payment method count"
                );
            }

            await user.update({
                autoCommissionProvider: "none",
            }, {
                transaction,
            });

            if (
                failedCards.length > 0 ||
                remainingCount > 0
            ) {
                return {
                    completed: false,
                    failedCards,
                    remainingCount,
                };
            }

            await user.update({
                tbankCardId: null,
                tbankRebillId: null,
                tbankCardMask: null,
                tbankCardBoundAt: null,
                cardLastFour: null,
                cardType: null,
                yookassa_payment_method_id: null,
                yookassa_payment_method_saved_at: null,
            }, {
                transaction,
            });

            return {
                completed: true,
                failedCards: [],
                remainingCount: 0,
            };
        }
    );
}

module.exports = {
    revokeAccountPaymentMethods,
};
