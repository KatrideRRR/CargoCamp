"use strict";

const { QueryTypes } = require("sequelize");

const SOURCES = Object.freeze([
    {
        table: "users",
        type: "vehicle",
        resource: "user_vehicle",
        topic: "vehicles",
        title: "Проверить автомобиль",
        target: "/users",
        statusColumn: "vehicle_verification_status",
        condition: `
            r.vehicle_verification_status = 'pending'
            AND r.account_deletion_state = 'active'
        `,
        statuses: ["pending"],
        ownerColumn: null,
    },
    {
        table: "disputes",
        type: "dispute",
        resource: "dispute",
        topic: "disputes",
        title: "Рассмотреть спор",
        target: "/orders",
        statusColumn: "status",
        condition: `
            r.status IN (
                'open', 'in_review',
                'waiting_creator', 'waiting_executor'
            )
        `,
        statuses: [
            "open", "in_review",
            "waiting_creator", "waiting_executor",
        ],
        ownerColumn: "takenByAdminId",
    },
    {
        table: "account_deletion_requests",
        type: "account_deletion",
        resource: "account_deletion_request",
        topic: "account_deletion",
        title: "Рассмотреть заявление на удаление аккаунта",
        target: "/account-deletion",
        statusColumn: "status",
        condition: `
            r.status IN ('requested', 'processing')
        `,
        statuses: ["requested", "processing"],
        ownerColumn: "processing_admin_id",
    },
]);

let running = false;

async function recoverAdminResourceTasks() {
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

        const {
            ensureAdminTask,
            mutateAdminTask,
        } = require("./adminTaskService");

        for (const source of SOURCES) {
            const prefix =
                `${source.type}:${source.resource}:`;

            const candidates = await sequelize.query(`
                SELECT CAST(r.id AS CHAR) AS id
                FROM ${source.table} r
                WHERE (${source.condition})
                  AND NOT EXISTS (
                      SELECT 1
                      FROM admin_tasks t
                      WHERE t.active_resource_key =
                          CONCAT(:prefix, r.id)
                  )
                ORDER BY r.id
                LIMIT 25
            `, {
                replacements: { prefix },
                type: QueryTypes.SELECT,
            });

            for (const candidate of candidates) {
                const created = await sequelize.transaction(
                    async transaction => {
                        const [resource] =
                            await sequelize.query(`
                                SELECT
                                    CAST(r.id AS CHAR) AS id,
                                    ${source.statusColumn} AS status,
                                    ${source.ownerColumn || "NULL"}
                                        AS legacy_owner
                                FROM ${source.table} r
                                WHERE r.id = :id
                                  AND (${source.condition})
                                FOR UPDATE
                            `, {
                                replacements: {
                                    id: candidate.id,
                                },
                                type: QueryTypes.SELECT,
                                transaction,
                            });

                        if (
                            !resource ||
                            !source.statuses.includes(
                                resource.status
                            )
                        ) {
                            return false;
                        }

                        const activeKey =
                            prefix + resource.id;

                        const [existing] =
                            await sequelize.query(`
                                SELECT id
                                FROM admin_tasks
                                WHERE active_resource_key =
                                    :activeKey
                                FOR UPDATE
                            `, {
                                replacements: { activeKey },
                                type: QueryTypes.SELECT,
                                transaction,
                            });

                        if (existing) return false;

                        if (resource.legacy_owner != null) {
                            const [owner] =
                                await sequelize.query(`
                                    SELECT id
                                    FROM users
                                    WHERE id = :id
                                      AND role = 'admin'
                                      AND account_deletion_state =
                                          'active'
                                    FOR UPDATE
                                `, {
                                    replacements: {
                                        id: resource.legacy_owner,
                                    },
                                    type: QueryTypes.SELECT,
                                    transaction,
                                });

                            if (!owner) {
                                // Do not silently replace an
                                // unavailable legacy owner.
                                return false;
                            }

                            const { task } =
                                await ensureAdminTask({
                                    taskType: source.type,
                                    resourceType: source.resource,
                                    resourceId: resource.id,
                                    title: source.title,
                                    transaction,
                                });

                            await mutateAdminTask({
                                taskId: task.id,
                                expectedVersion: task.version,
                                adminId: owner.id,
                                action: "claim",
                                transaction,
                            });

                            // Existing assigned work should not
                            // generate another shared push.
                            return true;
                        }

                        const result =
                            await sendAdminNotification({
                                topic: source.topic,
                                title: source.title,
                                message:
                                    `Ожидает рассмотрения. Объект №${resource.id}.`,
                                buttonUrl: source.target,
                                taskResource: {
                                    kind: source.resource,
                                    id: resource.id,
                                },
                                transaction,
                            });

                        if (!result.success) {
                            throw new Error(
                                "ADMIN_RESOURCE_RECOVERY_FAILED"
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
    recoverAdminResourceTasks,
};
