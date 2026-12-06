"use strict";

const { QueryTypes } = require("sequelize");

const { sequelize } = require("../models");

async function lockActiveSavedSbpAccount({
    userId,
    paymentMethodId,
    transaction,
} = {}) {
    const uid = Number(userId);
    const methodId = Number(paymentMethodId);

    if (
        !transaction ||
        !Number.isSafeInteger(uid) ||
        uid <= 0 ||
        !Number.isSafeInteger(methodId) ||
        methodId <= 0
    ) {
        throw Object.assign(
            new Error(
                "Некорректные данные платёжного средства"
            ),
            { httpStatus: 400 }
        );
    }

    const rows = await sequelize.query(
        `
        SELECT
            id,
            nspk_bank_id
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
                userId: uid,
                methodId,
            },
            transaction,
            type: QueryTypes.SELECT,
        }
    );

    const method = rows[0];

    if (
        rows.length !== 1 ||
        typeof method.nspk_bank_id !== "string" ||
        !/^[0-9]{12}(?![\s\S])/
            .test(method.nspk_bank_id)
    ) {
        throw Object.assign(
            new Error(
                "Сохранённый банковский счёт недоступен"
            ),
            { httpStatus: 409 }
        );
    }

    return {
        id: Number(method.id),
        nspkBankId: method.nspk_bank_id,
    };
}

module.exports = {
    lockActiveSavedSbpAccount,
};
