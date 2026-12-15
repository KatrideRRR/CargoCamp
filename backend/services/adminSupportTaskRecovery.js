"use strict";

const { QueryTypes } = require("sequelize");

let running = false;

const UNANSWERED_CONDITION = `
    u.account_deletion_state = 'active'
    AND EXISTS (
        SELECT 1
        FROM SupportMessages m
        WHERE m.userId = u.id
          AND m.senderRole = 'user'

          AND NOT EXISTS (
              SELECT 1
              FROM SupportMessages reply
              WHERE reply.userId = m.userId
                AND reply.senderRole = 'admin'
                AND reply.id > m.id
          )

          AND NOT EXISTS (
              SELECT 1
              FROM admin_tasks previous
              WHERE previous.task_type = 'support'
                AND previous.resource_type =
                    'support_conversation'
                AND previous.resource_id =
                    CAST(u.id AS CHAR)
                AND previous.status IN (
                    'completed', 'cancelled'
                )
                AND COALESCE(
                    previous.completed_at,
                    previous.updated_at
                ) >= m.createdAt
          )
    )

    AND NOT EXISTS (
        SELECT 1
        FROM admin_tasks active
        WHERE active.active_resource_key =
            CONCAT(
                'support:support_conversation:',
                u.id
            )
    )
`;

async function recoverAdminSupportTasks() {
    if (running) {
        return {
            skipped: true,
            recovered: 0,
        };
    }

    running = true;

    let recovered = 0;
    let failed = 0;

    try {
        const { sequelize } = require("../models");

        const {
            sendAdminNotification,
        } = require("./adminNotificationService");

        const candidates = await sequelize.query(`
            SELECT CAST(u.id AS CHAR) AS id
            FROM users u
            WHERE ${UNANSWERED_CONDITION}
            ORDER BY u.id
            LIMIT 25
        `, {
            type: QueryTypes.SELECT,
        });

        for (const candidate of candidates) {
            try {
                const created =
                    await sequelize.transaction(
                        async transaction => {
                            const [user] =
                                await sequelize.query(`
                                    SELECT id
                                    FROM users
                                    WHERE id = :id
                                    FOR UPDATE
                                `, {
                                    replacements: {
                                        id: candidate.id,
                                    },
                                    type: QueryTypes.SELECT,
                                    transaction,
                                });

                            if (!user) return false;

                            const [pending] =
                                await sequelize.query(`
                                    SELECT u.id
                                    FROM users u
                                    WHERE u.id = :id
                                      AND (
                                          ${UNANSWERED_CONDITION}
                                      )
                                `, {
                                    replacements: {
                                        id: candidate.id,
                                    },
                                    type: QueryTypes.SELECT,
                                    transaction,
                                });

                            if (!pending) return false;

                            const result =
                                await sendAdminNotification({
                                    topic: "support",

                                    title:
                                        "Необработанное обращение",

                                    message:
                                        `Ожидает ответа. Пользователь ID: ${candidate.id}`,

                                    buttonText:
                                        "Открыть поддержку",

                                    buttonUrl: "/support",

                                    taskResource: {
                                        kind:
                                            "support_conversation",

                                        id: candidate.id,
                                    },

                                    transaction,
                                });

                            if (!result?.success) {
                                throw new Error(
                                    "SUPPORT_RECOVERY_FAILED"
                                );
                            }

                            return true;
                        }
                    );

                if (created) recovered++;

            } catch (error) {
                failed++;

                console.error(
                    "[AdminSupportRecovery]",
                    candidate.id,
                    error.code || error.name
                );
            }
        }

        return {
            skipped: false,
            recovered,
            failed,
        };

    } finally {
        running = false;
    }
}

module.exports = {
    recoverAdminSupportTasks,
};
