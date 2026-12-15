"use strict";

const express = require("express");
const { QueryTypes } = require("sequelize");

const { sequelize } = require("../models");

const {
    authMiddleware,
    adminMiddleware,
} = require("../middlewares/adminAuth");

const {
    mutateAuthenticatedAdminTask,
} = require("../services/adminTaskService");

const router = express.Router();

router.use(authMiddleware, adminMiddleware);

router.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
});

const COLUMNS = `
    CAST(t.id AS CHAR) AS id,
    t.task_type,
    t.resource_type,
    t.resource_id,
    t.title,
    t.priority,
    t.status,
    t.owner_admin_id,
    owner.username AS owner_name,
    t.claimed_at,
    t.completed_at,
    t.completed_by_admin_id,
    t.resolution,
    CAST(t.version AS CHAR) AS version,
    t.created_at,
    t.updated_at
`;

function validId(value) {
    return typeof value === "string" &&
        /^[1-9]\d{0,19}$/.test(value) &&
        BigInt(value) <= 18446744073709551615n;
}

function fail(status, code, message) {
    throw Object.assign(
        new Error(message),
        { status, code }
    );
}

function handleError(res, error) {
    const status = [
        400, 401, 403, 404, 409,
    ].includes(error.status)
        ? error.status
        : 500;

    if (status === 500) {
        console.error(
            "[AdminTasks]",
            error.code || error.name
        );
    }

    return res.status(status).json({
        success: false,
        code: status === 500
            ? "INTERNAL_ERROR"
            : error.code,
        message: status === 500
            ? "Ошибка обработки задачи"
            : error.message,
    });
}

async function select(
    sql,
    replacements = {},
    transaction
) {
    return sequelize.query(sql, {
        replacements,
        type: QueryTypes.SELECT,
        transaction,
    });
}

const FILTERS = {
    available: `
        t.status = 'open'
        AND t.owner_admin_id IS NULL
    `,

    mine: `
        t.status = 'in_progress'
        AND t.owner_admin_id = :adminId
    `,

    participating: `
        t.status = 'in_progress'
        AND EXISTS (
            SELECT 1
            FROM admin_task_participants p
            WHERE p.task_id = t.id
              AND p.admin_id = :adminId
        )
    `,

    assigned: `
        t.status = 'in_progress'
    `,

    completed: `
        t.status IN ('completed', 'cancelled')
    `,
};

router.get("/summary", async (req, res) => {
    try {
        const [summary] = await select(`
            SELECT
                COALESCE(SUM(
                    t.status = 'open'
                    AND t.owner_admin_id IS NULL
                ), 0) AS available,

                COALESCE(SUM(
                    t.status = 'in_progress'
                    AND t.owner_admin_id = :adminId
                ), 0) AS mine,

                COALESCE(SUM(
                    t.status = 'in_progress'
                    AND EXISTS (
                        SELECT 1
                        FROM admin_task_participants p
                        WHERE p.task_id = t.id
                          AND p.admin_id = :adminId
                    )
                ), 0) AS participating,

                COALESCE(SUM(
                    t.status = 'in_progress'
                ), 0) AS assigned,

                COALESCE(SUM(
                    t.status IN ('completed', 'cancelled')
                ), 0) AS completed

            FROM admin_tasks t
        `, {
            adminId: req.user.id,
        });

        return res.json({
            success: true,
            summary: Object.fromEntries(
                Object.entries(summary).map(
                    ([key, value]) => [
                        key,
                        Number(value),
                    ]
                )
            ),
        });

    } catch (error) {
        return handleError(res, error);
    }
});

router.get("/administrators", async (req, res) => {
    try {
        const administrators = await select(`
            SELECT id, username
            FROM users
            WHERE role = 'admin'
              AND account_deletion_state = 'active'
            ORDER BY username, id
        `);

        return res.json({
            success: true,
            administrators,
        });

    } catch (error) {
        return handleError(res, error);
    }
});

router.get("/", async (req, res) => {
    try {
        const scope = req.query.scope ?? "mine";
        const limit = Number(req.query.limit ?? 30);
        const before = req.query.before ?? null;

        if (
            !Object.hasOwn(FILTERS, scope) ||
            !Number.isInteger(limit) ||
            limit < 1 ||
            limit > 100 ||
            (before !== null && !validId(before))
        ) {
            fail(
                400,
                "INVALID_FILTER",
                "Некорректные параметры списка"
            );
        }

        const rows = await select(`
            SELECT ${COLUMNS}
            FROM admin_tasks t
            LEFT JOIN users owner
                ON owner.id = t.owner_admin_id
            WHERE (${FILTERS[scope]})
              AND (:before IS NULL OR t.id < :before)
            ORDER BY t.id DESC
            LIMIT :fetchLimit
        `, {
            adminId: req.user.id,
            before,
            fetchLimit: limit + 1,
        });

        const hasMore = rows.length > limit;
        const tasks = rows.slice(0, limit);

        return res.json({
            success: true,
            tasks,
            hasMore,
            nextCursor: hasMore
                ? tasks.at(-1).id
                : null,
        });

    } catch (error) {
        return handleError(res, error);
    }
});

router.get("/support/:userId", async (req, res) => {
    try {
        const userId = req.params.userId;

        if (
            !validId(userId) ||
            Number(userId) > 2147483647
        ) {
            fail(
                400,
                "INVALID_ID",
                "Некорректный ID пользователя"
            );
        }

        const [task] = await select(`
            SELECT ${COLUMNS}
            FROM admin_tasks t
            LEFT JOIN users owner
                ON owner.id = t.owner_admin_id
            WHERE t.active_resource_key = :resourceKey
            LIMIT 1
        `, {
            resourceKey:
                `support:support_conversation:${userId}`,
        });

        const participants = task
            ? await select(`
                SELECT p.admin_id, u.username
                FROM admin_task_participants p
                JOIN users u ON u.id = p.admin_id
                WHERE p.task_id = :id
                ORDER BY p.created_at, p.admin_id
            `, { id: task.id })
            : [];

        return res.json({
            success: true,
            task: task || null,
            participants,
        });

    } catch (error) {
        return handleError(res, error);
    }
});

router.get("/:id", async (req, res) => {
    try {
        const id = req.params.id;

        if (!validId(id)) {
            fail(400, "INVALID_ID", "Некорректный ID");
        }

        const [task] = await select(`
            SELECT ${COLUMNS}
            FROM admin_tasks t
            LEFT JOIN users owner
                ON owner.id = t.owner_admin_id
            WHERE t.id = :id
        `, { id });

        if (!task) {
            fail(
                404,
                "TASK_NOT_FOUND",
                "Задача не найдена"
            );
        }

        const participants = await select(`
            SELECT
                p.admin_id,
                u.username,
                p.created_at
            FROM admin_task_participants p
            JOIN users u ON u.id = p.admin_id
            WHERE p.task_id = :id
            ORDER BY p.created_at, p.admin_id
        `, { id });

        const events = await select(`
            SELECT
                CAST(e.id AS CHAR) AS id,
                e.event_type,
                e.actor_admin_id,
                u.username AS actor_name,
                e.previous_owner_admin_id,
                e.next_owner_admin_id,
                e.previous_status,
                e.next_status,
                e.details,
                e.created_at
            FROM admin_task_events e
            LEFT JOIN users u
                ON u.id = e.actor_admin_id
            WHERE e.task_id = :id
            ORDER BY e.id DESC
            LIMIT 200
        `, { id });

        const [notice] = await select(`
            SELECT
                CAST(id AS CHAR) AS id,
                target_path
            FROM admin_notifications
            WHERE task_id = :id
            ORDER BY id DESC
            LIMIT 1
        `, { id });

        return res.json({
            success: true,
            task,
            participants,
            events,
            notification: notice || null,
        });

    } catch (error) {
        return handleError(res, error);
    }
});

async function lockResource(
    task,
    transaction
) {
    const id = task.resource_id;

    let sql;

    if (task.task_type === "support") {
        sql = `
            SELECT id
            FROM users
            WHERE id = :id
            FOR UPDATE
        `;
    }

    if (task.task_type === "dispute") {
        sql = `
            SELECT
                status,
                takenByAdminId AS legacy_owner
            FROM disputes
            WHERE id = :id
            FOR UPDATE
        `;
    }

    if (task.task_type === "account_deletion") {
        sql = `
            SELECT
                status,
                processing_admin_id AS legacy_owner
            FROM account_deletion_requests
            WHERE id = :id
            FOR UPDATE
        `;
    }

    if (task.task_type === "vehicle") {
        sql = `
            SELECT
                vehicle_verification_status AS status
            FROM users
            WHERE id = :id
              AND account_deletion_state = 'active'
            FOR UPDATE
        `;
    }

    if (task.task_type === "identity") {
        sql = `
            SELECT status
            FROM identity_verifications
            WHERE id = :id
            FOR UPDATE
        `;
    }

    if (task.task_type === "benefits") {
        sql = `
            SELECT status
            FROM user_benefit_verifications
            WHERE id = :id
            FOR UPDATE
        `;
    }

    if (!sql) {
        return null;
    }

    const [resource] = await select(
        sql,
        { id },
        transaction
    );

    if (!resource) {
        fail(
            404,
            "RESOURCE_NOT_FOUND",
            "Объект задачи не найден"
        );
    }

    return resource;
}

router.post("/:id/action", async (req, res) => {
    try {
        const id = req.params.id;

        const {
            action,
            expectedVersion,
            targetAdminId,
            resolution,
        } = req.body || {};

        if (
            !validId(id) ||
            !validId(expectedVersion) ||
            ![
                "claim",
                "release",
                "transfer",
                "add_participant",
                "remove_participant",
                "complete",
            ].includes(action)
        ) {
            fail(
                400,
                "INVALID_TASK_ACTION",
                "Некорректное действие"
            );
        }

        const result = await sequelize.transaction(
            async transaction => {
                const [snapshot] = await select(`
                    SELECT
                        task_type,
                        resource_type,
                        resource_id
                    FROM admin_tasks
                    WHERE id = :id
                `, { id }, transaction);

                if (!snapshot) {
                    fail(
                        404,
                        "TASK_NOT_FOUND",
                        "Задача не найдена"
                    );
                }

                // Domain resources are locked before
                // task rows to match decision routes.

                const resource = await lockResource(
                    snapshot,
                    transaction
                );

                const [task] = await select(`
                    SELECT
                        status,
                        owner_admin_id,
                        CAST(version AS CHAR) AS version
                    FROM admin_tasks
                    WHERE id = :id
                    FOR UPDATE
                `, { id }, transaction);

                const type = snapshot.task_type;

                if (
                    action === "complete" &&
                    !["support", "payment", "system"]
                        .includes(type)
                ) {
                    fail(
                        409,
                        "DOMAIN_ACTION_REQUIRED",
                        "Завершите задачу через соответствующую заявку"
                    );
                }

                if (
                    ["identity", "benefits"].includes(type) &&
                    resource.status !== "pending"
                ) {
                    fail(
                        409,
                        "RESOURCE_ALREADY_REVIEWED",
                        "Заявка уже рассмотрена"
                    );
                }

                if (
                    type === "vehicle" &&
                    resource.status !== "pending"
                ) {
                    fail(
                        409,
                        "RESOURCE_ALREADY_REVIEWED",
                        "Автомобиль уже рассмотрен"
                    );
                }

                if (
                    type === "dispute" &&
                    ["resolved", "closed"]
                        .includes(resource.status)
                ) {
                    fail(
                        409,
                        "RESOURCE_ALREADY_REVIEWED",
                        "Спор уже завершён"
                    );
                }

                if (
                    type === "account_deletion" &&
                    !["requested", "processing"]
                        .includes(resource.status)
                ) {
                    fail(
                        409,
                        "RESOURCE_ALREADY_REVIEWED",
                        "Заявление уже рассмотрено"
                    );
                }

                if (
                    type === "account_deletion" &&
                    ["release", "transfer"].includes(action)
                ) {
                    fail(
                        409,
                        "DELETION_OWNER_LOCKED",
                        "Передача заявления на удаление недоступна"
                    );
                }

                if (
                    resource?.legacy_owner != null &&
                    String(resource.legacy_owner) !==
                    String(req.user.id)
                ) {
                    fail(
                        403,
                        "RESOURCE_OWNER_CONFLICT",
                        "Объект закреплён за другим администратором"
                    );
                }

                if (
                    resource?.legacy_owner != null &&
                    task.owner_admin_id != null &&
                    String(resource.legacy_owner) !==
                    String(task.owner_admin_id)
                ) {
                    fail(
                        409,
                        "RESOURCE_OWNER_MISMATCH",
                        "Требуется синхронизация ответственного"
                    );
                }

                const updated =
                    await mutateAuthenticatedAdminTask({
                        taskId: id,
                        expectedVersion,
                        adminId: req.user.id,
                        sessionId: String(
                            req.adminSession.id
                        ),
                        action,
                        targetAdminId,
                        resolution,
                        transaction,
                    });

                if (
                    type === "dispute" &&
                    [
                        "claim",
                        "release",
                        "transfer",
                    ].includes(action)
                ) {
                    await sequelize.query(`
                        UPDATE disputes
                        SET
                            takenByAdminId = :owner,
                            takenAt = CASE
                                WHEN :owner IS NULL
                                    THEN NULL
                                WHEN takenAt IS NULL
                                    THEN CURRENT_TIMESTAMP(3)
                                ELSE takenAt
                            END,
                            status = CASE
                                WHEN :action = 'release'
                                    THEN 'open'
                                WHEN status = 'open'
                                    THEN 'in_review'
                                ELSE status
                            END
                        WHERE id = :resourceId
                    `, {
                        replacements: {
                            owner:
                                updated.task.owner_admin_id,
                            action,
                            resourceId:
                                snapshot.resource_id,
                        },
                        transaction,
                    });
                }

                if (
                    type === "account_deletion" &&
                    action === "claim"
                ) {
                    await sequelize.query(`
                        UPDATE account_deletion_requests
                        SET
                            status = 'processing',
                            processing_admin_id = :owner,
                            processing_started_at =
                                COALESCE(
                                    processing_started_at,
                                    CURRENT_TIMESTAMP(3)
                                )
                        WHERE id = :resourceId
                    `, {
                        replacements: {
                            owner:
                                updated.task.owner_admin_id,
                            resourceId:
                                snapshot.resource_id,
                        },
                        transaction,
                    });
                }

                return updated;
            }
        );

        return res.json({
            success: true,
            ...result,
        });

    } catch (error) {
        return handleError(res, error);
    }
});

module.exports = router;
