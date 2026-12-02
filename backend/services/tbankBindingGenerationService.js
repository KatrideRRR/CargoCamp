"use strict";

const { QueryTypes } = require("sequelize");

const {
    sequelize,
    User,
} = require("../models");

async function nextBindingGeneration(userId) {
    return sequelize.transaction(
        async transaction => {
            const user = await User.findByPk(userId, {
                transaction,
                lock: transaction.LOCK.UPDATE,
            });

            if (!user) {
                throw new Error(
                    "Пользователь не найден"
                );
            }

            await sequelize.query(
                `
                UPDATE users
                SET tbank_binding_generation =
                    tbank_binding_generation + 1
                WHERE id = :userId
                `,
                {
                    replacements: { userId },
                    transaction,
                }
            );

            await sequelize.query(
                `
                UPDATE tbank_card_bind_attempts
                SET confirmed = 1
                WHERE user_id = :userId
                  AND confirmed = 0
                `,
                {
                    replacements: { userId },
                    transaction,
                }
            );

            const rows = await sequelize.query(
                `
                SELECT tbank_binding_generation
                FROM users
                WHERE id = :userId
                `,
                {
                    replacements: { userId },
                    transaction,
                    type: QueryTypes.SELECT,
                }
            );

            return String(
                rows[0].tbank_binding_generation
            );
        }
    );
}

async function isCurrentBindingGeneration({
    userId,
    generation,
    transaction,
}) {
    const rows = await sequelize.query(
        `
        SELECT tbank_binding_generation
        FROM users
        WHERE id = :userId
        FOR UPDATE
        `,
        {
            replacements: { userId },
            transaction,
            type: QueryTypes.SELECT,
        }
    );

    return Boolean(
        rows.length &&
        String(
            rows[0].tbank_binding_generation
        ) === String(generation)
    );
}

module.exports = {
    nextBindingGeneration,
    isCurrentBindingGeneration,
};
