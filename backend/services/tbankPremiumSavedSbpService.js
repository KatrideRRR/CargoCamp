"use strict";

const { QueryTypes } = require("sequelize");

const {
    sequelize,
    User,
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

const PAYMENT_TABLES = Object.freeze({
    premium: "premium_payment_intents",
    debt: "debt_payment_intents",
});

function fail() {
    return Object.assign(
        new Error(
            "Оплата сохранённым банковским счётом недоступна"
        ),
        {
            code: "TBANK_SAVED_SBP_UNAVAILABLE",
        }
    );
}

function isEnabled() {
    return (
        process.env.TBANK_SBP_BINDING_ENABLED === "true" &&
        process.env.TBANK_SBP_CHARGE_ENABLED === "true"
    );
}

async function lockPurchase({
    purpose,
    userId,
    paymentIntentId,
    paymentId,
    transaction,
}) {
    const user = await User.findByPk(userId, {
        transaction,
        lock: transaction.LOCK.UPDATE,
    });

    if (!user) {
        throw fail();
    }

    const rows = await sequelize.query(
        `
        SELECT *
        FROM ${PAYMENT_TABLES[purpose]}
        WHERE id = :intentId
          AND user_id = :userId
        LIMIT 1
        FOR UPDATE
        `,
        {
            replacements: {
                intentId: paymentIntentId,
                userId,
            },
            transaction,
            type: QueryTypes.SELECT,
        }
    );

    const purchase = rows[0];

    if (
        !purchase ||
        purchase.provider !== "tbank" ||
        purchase.payment_mode !== "saved_sbp" ||
        String(purchase.provider_payment_id) !==
            paymentId ||
        !purchase.saved_payment_method_id
    ) {
        throw fail();
    }

    return purchase;
}

async function lockSavedAccount({
    purchase,
    userId,
    transaction,
}) {
    const methods = await sequelize.query(
        `
        SELECT
            id,
            nspk_bank_id,
            account_token_encrypted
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
                methodId:
                    purchase.saved_payment_method_id,
                userId,
            },
            transaction,
            type: QueryTypes.SELECT,
        }
    );

    const method = methods[0];

    if (
        !method ||
        typeof method.nspk_bank_id !== "string" ||
        !/^[0-9]{12}(?![\s\S])/
            .test(method.nspk_bank_id)
    ) {
        throw fail();
    }

    return method;
}

async function chargeSavedSbp({
    purpose,
    userId,
    paymentIntentId,
    paymentId,
} = {}) {
    const uid = Number(userId);
    const intentId = Number(paymentIntentId);

    if (
        !isEnabled() ||
        !Object.hasOwn(PAYMENT_TABLES, purpose) ||
        !Number.isSafeInteger(uid) ||
        uid <= 0 ||
        !Number.isSafeInteger(intentId) ||
        intentId <= 0 ||
        typeof paymentId !== "string" ||
        !/^[0-9]{1,128}(?![\s\S])/
            .test(paymentId)
    ) {
        throw fail();
    }

    const input = {
        purpose,
        userId: uid,
        paymentIntentId: intentId,
        paymentId,
    };

    // Сначала регистрируем попытку списания.
    // Эта транзакция должна завершиться ДО
    // обращения к банковскому ChargeQr.

    const claimed = await sequelize.transaction(
        async transaction => {
            const purchase = await lockPurchase({
                ...input,
                transaction,
            });

            if (purchase.sbp_charge_started_at) {
                return false;
            }

            if (
                purchase.payment_status !== "pending" ||
                (
                    purpose === "premium" &&
                    purchase.provider_status !== "NEW"
                )
            ) {
                return false;
            }

            await lockSavedAccount({
                purchase,
                userId: uid,
                transaction,
            });

            await sequelize.query(
                `
                UPDATE ${PAYMENT_TABLES[purpose]}
                SET sbp_charge_started_at =
                    CURRENT_TIMESTAMP(3)
                WHERE id = :intentId
                  AND user_id = :userId
                  AND sbp_charge_started_at IS NULL
                `,
                {
                    replacements: {
                        intentId,
                        userId: uid,
                    },
                    transaction,
                }
            );

            return true;
        }
    );

    if (!claimed) {
        return {
            attempted: false,
            status: "verification_required",
        };
    }

    // Повторно проверяем счёт после сохранения
    // постоянной отметки о попытке списания.
    //
    // Блокировка пользователя согласована
    // с сервисом удаления сохранённых счетов.

    return sequelize.transaction(
        async transaction => {
            const purchase = await lockPurchase({
                ...input,
                transaction,
            });

            if (
                !isEnabled() ||
                !purchase.sbp_charge_started_at ||
                purchase.payment_status !== "pending" ||
                (
                    purpose === "premium" &&
                    purchase.provider_status !== "NEW"
                )
            ) {
                return {
                    attempted: false,
                    status: "verification_required",
                };
            }

            const method = await lockSavedAccount({
                purchase,
                userId: uid,
                transaction,
            });

            await verifyBeforeTbankCharge({
                paymentId,
                orderId: purchase.provider_order_id,
                amountKopecks:
                    Number(purchase.amount_kopecks),
            });

            const accountToken =
                decryptPaymentToken(
                    method.account_token_encrypted,
                    {
                        userId: uid,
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

async function chargePremiumSavedSbp(input) {
    return chargeSavedSbp({
        ...input,
        purpose: "premium",
    });
}

async function chargeDebtSavedSbp(input) {
    return chargeSavedSbp({
        ...input,
        purpose: "debt",
    });
}

module.exports = {
    chargePremiumSavedSbp,
    chargeDebtSavedSbp,
};
