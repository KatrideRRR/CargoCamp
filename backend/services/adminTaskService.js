"use strict";

const { QueryTypes } = require("sequelize");

const TASK_TYPES = Object.freeze({
    support: "support_conversation",
    ideas: "support_conversation",
    identity: "identity_verification",
    benefits: "benefit_verification",
    vehicle: "user_vehicle",
    dispute: "dispute",
    account_deletion: "account_deletion_request",
    payment: "payment_incident",
    system: "system_incident",
});

const PRIORITIES = new Set([
    "normal",
    "high",
    "critical",
]);

function database() {
    return require("../models").sequelize;
}

function fail(status, code, message) {
    return Object.assign(new Error(message), {
        status,
        code,
    });
}

function validId(value) {
    const id = String(value ?? "");

    if (
        !/^[1-9]\d{0,19}$/.test(id) ||
        BigInt(id) > 18446744073709551615n
    ) {
        throw fail(
            400,
            "INVALID_ID",
            "Некорректный идентификатор"
        );
    }

    return id;
}

function validAdminId(value) {
    const id = Number(validId(value));

    if (
        !Number.isSafeInteger(id) ||
        id > 2147483647
    ) {
        throw fail(
            400,
            "INVALID_ADMIN_ID",
            "Некорректный ID администратора"
        );
    }

    return id;
}

function sameId(left, right) {
    return left != null &&
        right != null &&
        String(left) === String(right);
}

async function select(sql, replacements, transaction) {
    return database().query(sql, {
        replacements,
        transaction,
        type: QueryTypes.SELECT,
    });
}

async function execute(sql, replacements, transaction) {
    return database().query(sql, {
        replacements,
        transaction,
    });
}

async function assertAdmin(adminId, transaction) {
    const id = validAdminId(adminId);

    const rows = await select(`
        SELECT id
        FROM users
        WHERE id = :id
          AND role = 'admin'
          AND account_deletion_state = 'active'
        FOR UPDATE
    `, { id }, transaction);

    if (!rows.length) {
        throw fail(
            403,
            "ADMIN_NOT_AVAILABLE",
            "Администратор недоступен"
        );
    }

    return id;
}

async function assertAdminTaskSession({
    adminId,
    sessionId,
    transaction,
}) {
    const id = validAdminId(adminId);
    const sid = validId(sessionId);

    await assertAdmin(id, transaction);

    const sessions = await select(`
        SELECT id
        FROM auth_sessions
        WHERE id = :sessionId
          AND user_id = :adminId
          AND scope = 'admin'
          AND revoked_at IS NULL
          AND expires_at > CURRENT_TIMESTAMP(3)
          AND absolute_expires_at > CURRENT_TIMESTAMP(3)
        FOR UPDATE
    `, {
        sessionId: sid,
        adminId: id,
    }, transaction);

    if (sessions.length !== 1) {
        throw fail(
            401,
            "ADMIN_SESSION_INACTIVE",
            "Административная сессия завершена"
        );
    }
}

async function lockTask(taskId, transaction) {
    const id = validId(taskId);

    const [task] = await select(`
        SELECT
            CAST(id AS CHAR) AS id,
            task_type,
            resource_type,
            resource_id,
            title,
            priority,
            status,
            owner_admin_id,
            claimed_at,
            completed_at,
            completed_by_admin_id,
            resolution,
            CAST(version AS CHAR) AS version
        FROM admin_tasks
        WHERE id = :id
        FOR UPDATE
    `, { id }, transaction);

    if (!task) {
        throw fail(
            404,
            "TASK_NOT_FOUND",
            "Задача не найдена"
        );
    }

    return task;
}

function assertVersion(task, expectedVersion) {
    if (
        validId(expectedVersion) !==
        String(task.version)
    ) {
        throw fail(
            409,
            "TASK_VERSION_CONFLICT",
            "Задача изменилась. Обновите данные."
        );
    }
}

function assertActive(task) {
    if (
        !["open", "in_progress"].includes(task.status)
    ) {
        throw fail(
            409,
            "TASK_ALREADY_FINISHED",
            "Задача уже завершена"
        );
    }
}

function assertOwner(task, adminId) {
    if (
        task.status !== "in_progress" ||
        !sameId(task.owner_admin_id, adminId)
    ) {
        throw fail(
            403,
            "TASK_OWNER_REQUIRED",
            "Действие доступно ответственному администратору"
        );
    }
}

async function appendEvent({
    task,
    actorAdminId = null,
    eventType,
    nextStatus = task.status,
    nextOwner = task.owner_admin_id,
    details = null,
    transaction,
}) {
    await execute(`
        INSERT INTO admin_task_events (
            task_id,
            actor_admin_id,
            event_type,
            previous_owner_admin_id,
            next_owner_admin_id,
            previous_status,
            next_status,
            details
        )
        VALUES (
            :taskId,
            :actorAdminId,
            :eventType,
            :previousOwner,
            :nextOwner,
            :previousStatus,
            :nextStatus,
            :details
        )
    `, {
        taskId: task.id,
        actorAdminId,
        eventType,
        previousOwner: task.owner_admin_id,
        nextOwner,
        previousStatus: task.status,
        nextStatus,
        details: details === null
            ? null
            : JSON.stringify(details),
    }, transaction);
}

function publishAfterCommit(transaction) {
    transaction.afterCommit(() => {
        try {
            const { getIo } = require("../socket");

            getIo()
                ?.to("admin_notification_updates")
                .emit("admin_notifications_changed");
        } catch {
            // HTTP polling remains available.
        }
    });
}

async function ensureAdminTask({
    taskType,
    resourceType,
    resourceId,
    title,
    priority = "normal",
    transaction: existingTransaction = null,
}) {
    if (
        !Object.hasOwn(TASK_TYPES, taskType) ||
        TASK_TYPES[taskType] !== resourceType ||
        !PRIORITIES.has(priority)
    ) {
        throw fail(
            400,
            "INVALID_TASK_TYPE",
            "Некорректный тип задачи"
        );
    }

    const normalizedResourceId =
        String(resourceId ?? "");

    if (
        !/^[A-Za-z0-9_-]{1,191}$/
            .test(normalizedResourceId)
    ) {
        throw fail(
            400,
            "INVALID_RESOURCE_ID",
            "Некорректный объект задачи"
        );
    }

    const normalizedTitle =
        String(title ?? "").trim();

    if (
        !normalizedTitle ||
        normalizedTitle.length > 200
    ) {
        throw fail(
            400,
            "INVALID_TASK_TITLE",
            "Некорректное название задачи"
        );
    }

    const run = async transaction => {
        const activeKey =
            `${taskType}:${resourceType}:${normalizedResourceId}`;

        await execute(`
            INSERT INTO admin_tasks (
                task_type,
                resource_type,
                resource_id,
                title,
                priority
            )
            VALUES (
                :taskType,
                :resourceType,
                :resourceId,
                :title,
                :priority
            )
            ON DUPLICATE KEY UPDATE
                id = admin_tasks.id
        `, {
            taskType,
            resourceType,
            resourceId: normalizedResourceId,
            title: normalizedTitle,
            priority,
        }, transaction);

        const [row] = await select(`
            SELECT CAST(id AS CHAR) AS id
            FROM admin_tasks
            WHERE active_resource_key = :activeKey
            FOR UPDATE
        `, { activeKey }, transaction);

        if (!row) {
            throw new Error(
                "ADMIN_TASK_CREATION_FAILED"
            );
        }

        let task = await lockTask(
            row.id,
            transaction
        );

        const events = await select(`
            SELECT id
            FROM admin_task_events
            WHERE task_id = :taskId
              AND event_type = 'created'
            LIMIT 1
        `, { taskId: task.id }, transaction);

        const created = events.length === 0;

        if (created) {
            await appendEvent({
                task: {
                    ...task,
                    status: null,
                    owner_admin_id: null,
                },
                eventType: "created",
                nextStatus: task.status,
                nextOwner: null,
                transaction,
            });
        } else {
            const ranks = {
                normal: 0,
                high: 1,
                critical: 2,
            };

            const nextPriority =
                ranks[priority] > ranks[task.priority]
                    ? priority
                    : task.priority;

            await execute(`
                UPDATE admin_tasks
                SET priority = :priority,
                    version = version + 1,
                    updated_at = CURRENT_TIMESTAMP(3)
                WHERE id = :id
            `, {
                id: task.id,
                priority: nextPriority,
            }, transaction);

            await appendEvent({
                task,
                eventType: "activity_received",
                transaction,
            });

            task = await lockTask(
                task.id,
                transaction
            );
        }

        publishAfterCommit(transaction);

        return { task, created };
    };

    return existingTransaction
        ? run(existingTransaction)
        : database().transaction(run);
}

async function mutateAdminTask({
    taskId,
    adminId,
    expectedVersion,
    action,
    targetAdminId = null,
    resolution = null,
    transaction: existingTransaction = null,
    sessionId = null,
}) {
    const actor = validAdminId(adminId);

    const allowedActions = [
        "claim",
        "release",
        "transfer",
        "add_participant",
        "remove_participant",
        "complete",
    ];

    if (!allowedActions.includes(action)) {
        throw fail(
            400,
            "INVALID_TASK_ACTION",
            "Неизвестное действие"
        );
    }

    const run = async transaction => {
        const task = await lockTask(
            taskId,
            transaction
        );

        const needsTarget = [
            "transfer",
            "add_participant",
            "remove_participant",
        ].includes(action);

        const target = needsTarget
            ? validAdminId(targetAdminId)
            : null;

        const admins = [...new Set([
            actor,
            ...(target !== null &&
                action !== "remove_participant"
                ? [target]
                : []),
        ])].sort((a, b) => a - b);

        for (const id of admins) {
            await assertAdmin(id, transaction);
        }

        if (sessionId !== null) {
            await assertAdminTaskSession({
                adminId: actor,
                sessionId,
                transaction,
            });
        }

        assertActive(task);

        // A repeated claim by the current owner is safe.
        if (
            action === "claim" &&
            task.status === "in_progress" &&
            sameId(task.owner_admin_id, actor)
        ) {
            return { task, changed: false };
        }

        assertVersion(task, expectedVersion);

        let nextStatus = task.status;
        let nextOwner = task.owner_admin_id;
        let eventType;
        let details = null;

        if (action === "claim") {
            if (
                task.status !== "open" ||
                task.owner_admin_id !== null
            ) {
                throw fail(
                    409,
                    "TASK_ALREADY_CLAIMED",
                    "Задачу уже взял другой администратор"
                );
            }

            nextStatus = "in_progress";
            nextOwner = actor;
            eventType = "claimed";

        } else {
            assertOwner(task, actor);

            if (action === "release") {
                nextStatus = "open";
                nextOwner = null;
                eventType = "released";

            } else if (action === "transfer") {
                if (sameId(target, actor)) {
                    return { task, changed: false };
                }

                nextOwner = target;
                eventType = "transferred";

                await execute(`
                    DELETE FROM admin_task_participants
                    WHERE task_id = :id
                      AND admin_id = :target
                `, {
                    id: task.id,
                    target,
                }, transaction);

            } else if (
                action === "add_participant" ||
                action === "remove_participant"
            ) {
                if (sameId(target, actor)) {
                    throw fail(
                        400,
                        "OWNER_IS_NOT_PARTICIPANT",
                        "Ответственный не является дополнительным участником"
                    );
                }

                const existing = await select(`
                    SELECT admin_id
                    FROM admin_task_participants
                    WHERE task_id = :id
                      AND admin_id = :target
                `, {
                    id: task.id,
                    target,
                }, transaction);

                if (action === "add_participant") {
                    if (existing.length) {
                        return { task, changed: false };
                    }

                    await execute(`
                        INSERT INTO admin_task_participants (
                            task_id,
                            admin_id,
                            added_by_admin_id
                        )
                        VALUES (:id, :target, :actor)
                    `, {
                        id: task.id,
                        target,
                        actor,
                    }, transaction);

                    eventType = "participant_added";
                } else {
                    if (!existing.length) {
                        return { task, changed: false };
                    }

                    await execute(`
                        DELETE FROM admin_task_participants
                        WHERE task_id = :id
                          AND admin_id = :target
                    `, {
                        id: task.id,
                        target,
                    }, transaction);

                    eventType = "participant_removed";
                }

                details = { adminId: target };

            } else if (action === "complete") {
                const reason = typeof resolution === "string"
                    ? resolution.trim()
                    : "";

                if (!reason || reason.length > 1000) {
                    throw fail(
                        400,
                        "TASK_RESOLUTION_REQUIRED",
                        "Укажите результат выполнения задачи"
                    );
                }

                nextStatus = "completed";
                eventType = "completed";

                details = { resolution: reason };
            }
        }

        if (action === "release") {
            await execute(`
                DELETE FROM admin_task_participants
                WHERE task_id = :id
            `, { id: task.id }, transaction);
        }

        await execute(`
            UPDATE admin_tasks
            SET status = :nextStatus,
                owner_admin_id = :nextOwner,
                claimed_at = CASE
                    WHEN :action = 'claim'
                    THEN CURRENT_TIMESTAMP(3)
                    WHEN :action = 'release'
                    THEN NULL
                    ELSE claimed_at
                END,
                completed_at = CASE
                    WHEN :action = 'complete'
                    THEN CURRENT_TIMESTAMP(3)
                    ELSE completed_at
                END,
                completed_by_admin_id = CASE
                    WHEN :action = 'complete'
                    THEN :actor
                    ELSE completed_by_admin_id
                END,
                resolution = CASE
                    WHEN :action = 'complete'
                    THEN :resolution
                    ELSE resolution
                END,
                version = version + 1
            WHERE id = :id
        `, {
            id: task.id,
            actor,
            action,
            nextStatus,
            nextOwner,
            resolution: details?.resolution || null,
        }, transaction);

        await appendEvent({
            task,
            actorAdminId: actor,
            eventType,
            nextStatus,
            nextOwner,
            details,
            transaction,
        });

        publishAfterCommit(transaction);

        return {
            task: await lockTask(
                task.id,
                transaction
            ),
            changed: true,
        };
    };

    return existingTransaction
        ? run(existingTransaction)
        : database().transaction(run);
}

async function mutateAuthenticatedAdminTask(options) {
    if (
        options.sessionId === null ||
        options.sessionId === undefined
    ) {
        throw fail(
            401,
            "ADMIN_SESSION_REQUIRED",
            "Требуется административная сессия"
        );
    }

    return mutateAdminTask(options);
}

module.exports = {
    ensureAdminTask,
    mutateAdminTask,
    mutateAuthenticatedAdminTask,
};
