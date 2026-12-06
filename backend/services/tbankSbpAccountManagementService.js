"use strict";

const { QueryTypes } = require("sequelize");

const {
    sequelize,
    User,
} = require("../models");

function fail(message, httpStatus = 409) {
    return Object.assign(
        new Error(message),
        { httpStatus }
    );
}

function normalizeId(value) {
    if (
        typeof value !== "string" &&
        typeof value !== "number"
    ) {
        throw fail(
            "Некорректный идентификатор",
            400
        );
    }

    const id = String(value);

    if (
        !/^[1-9]\d{0,19}$/.test(id) ||
        BigInt(id) > 18446744073709551615n ||
        (
            typeof value === "number" &&
            !Number.isSafeInteger(value)
        )
    ) {
        throw fail(
            "Некорректный идентификатор",
            400
        );
    }

    return id;
}

async function listSavedSbpAccounts({
    userId,
} = {}) {
    const uid = normalizeId(userId);

    const rows = await sequelize.query(
        `
        SELECT
            id,
            bank_name,
            nspk_bank_id,
            created_at
        FROM user_payment_methods
        WHERE user_id = :userId
          AND provider = 'tbank'
          AND method_type = 'sbp'
          AND status = 'active'
          AND revoked_at IS NULL
          AND account_token_encrypted IS NOT NULL
          AND account_token_encrypted <> ''
        ORDER BY created_at DESC, id DESC
        `,
        {
            replacements: {
                userId: uid,
            },
            type: QueryTypes.SELECT,
        }
    );

    return rows.map(row => ({
        id: String(row.id),
        provider: "tbank",
        methodType: "sbp",
        bankName: row.bank_name || null,
        nspkBankId: row.nspk_bank_id || null,
        createdAt: row.created_at,
    }));
}

async function revokeSavedSbpAccount({
    userId,
    paymentMethodId,
} = {}) {
    const uid = normalizeId(userId);

    const methodId =
        normalizeId(paymentMethodId);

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
            SELECT
                id,
                status,
                revoked_at
            FROM user_payment_methods
            WHERE id = :methodId
              AND user_id = :userId
              AND provider = 'tbank'
              AND method_type = 'sbp'
            LIMIT 1
            FOR UPDATE
            `,
            {
                replacements: {
                    methodId,
                    userId: uid,
                },
                type: QueryTypes.SELECT,
                transaction,
            }
        );

        const method = rows[0];

        if (!method) {
            throw fail(
                "Банковский счёт не найден",
                404
            );
        }

        if (
            method.status === "revoked" &&
            method.revoked_at
        ) {
            return {
                success: true,
                revoked: true,
                alreadyRevoked: true,
                paymentMethodId: methodId,
            };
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
                    methodId,
                    userId: uid,
                },
                transaction,
            }
        );

        // Отзываем связанные попытки и все
        // незавершённые привязки СБП пользователя.
        // Остальные сохранённые счета не удаляем.
        await sequelize.query(
            `
            UPDATE tbank_sbp_binding_intents
            SET status = 'revoked'
            WHERE user_id = :userId
              AND (
                  status IN ('creating', 'pending')
                  OR (
                      status = 'bound'
                      AND payment_method_id = :methodId
                  )
              )
            `,
            {
                replacements: {
                    userId: uid,
                    methodId,
                },
                transaction,
            }
        );

        return {
            success: true,
            revoked: true,
            alreadyRevoked: false,
            paymentMethodId: methodId,
        };
    });
}

module.exports = {
    listSavedSbpAccounts,
    revokeSavedSbpAccount,
};
