"use strict";

const { QueryTypes } = require("sequelize");

const SOURCES = Object.freeze([
    {
        kind: "identity",
        table: "identity_verifications",
        title: "Новая заявка на проверку личности",
        target: "/identity",
    },
    {
        kind: "benefits",
        table: "user_benefit_verifications",
        title: "Новая заявка на проверку льгот",
        target: "/benefits",
    },
]);

const BATCH_SIZE = 25;

let running = false;

async function recoverAdminVerificationNotifications() {
    if (running) {
        return { skipped: true, recovered: 0 };
    }

    running = true;

    let recovered = 0;

    try {
        const { sequelize } = require("../models");

        const {
            sendAdminNotification,
        } = require("./adminNotificationService");

        for (const source of SOURCES) {
            const prefix = `verification:${source.kind}:`;

            const candidates = await sequelize.query(`
                SELECT CAST(v.id AS CHAR) AS id
                FROM ${source.table} v
                WHERE v.status = 'pending'
                  AND NOT EXISTS (
                      SELECT 1
                      FROM admin_notifications n
                      WHERE n.event_key = CONCAT(:prefix, v.id)
                  )
                ORDER BY v.id
                LIMIT ${BATCH_SIZE}
            `, {
                replacements: { prefix },
                type: QueryTypes.SELECT,
            });

            for (const candidate of candidates) {
                const created = await sequelize.transaction(
                    async transaction => {
                        // Lock the application and recheck its status.
                        const rows = await sequelize.query(`
                            SELECT
                                CAST(id AS CHAR) AS id,
                                user_id AS userId,
                                status
                            FROM ${source.table}
                            WHERE id = :id
                            FOR UPDATE
                        `, {
                            replacements: {
                                id: candidate.id,
                            },
                            type: QueryTypes.SELECT,
                            transaction,
                        });

                        const application = rows[0];

                        if (
                            !application ||
                            application.status !== "pending"
                        ) {
                            return false;
                        }

                        const eventKey =
                            prefix + application.id;

                        // Current locking read: another worker may
                        // already have recovered this application.
                        const existing = await sequelize.query(`
                            SELECT id
                            FROM admin_notifications
                            WHERE event_key = :eventKey
                            FOR UPDATE
                        `, {
                            replacements: { eventKey },
                            type: QueryTypes.SELECT,
                            transaction,
                        });

                        if (existing.length) {
                            return false;
                        }

                        const result =
                            await sendAdminNotification({
                                topic: "verification",
                                title: source.title,
                                message:
                                    `Пользователь №${application.userId}. ` +
                                    `Заявка №${application.id}.`,
                                buttonUrl: source.target,
                                severity: "info",
                                eventKey,
                                transaction,
                            });

                        if (!result.success) {
                            throw new Error(
                                "VERIFICATION_NOTIFICATION_RECOVERY_FAILED"
                            );
                        }

                        return true;
                    }
                );

                if (created) recovered++;
            }
        }

        return { skipped: false, recovered };
    } finally {
        running = false;
    }
}

module.exports = {
    recoverAdminVerificationNotifications,
};
