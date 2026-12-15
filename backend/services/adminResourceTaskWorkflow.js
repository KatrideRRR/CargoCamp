"use strict";

const { QueryTypes } = require("sequelize");

const {
    ensureAdminTask,
    mutateAuthenticatedAdminTask,
} = require("./adminTaskService");

function fail(status, code, message) {
    return Object.assign(
        new Error(message),
        { status, code }
    );
}

async function claimResourceTask({
    taskType,
    resourceType,
    resourceId,
    title,
    adminId,
    sessionId,
    legacyOwnerId = null,
    transaction,
}) {
    if (!transaction) {
        throw new Error(
            "RESOURCE_TASK_TRANSACTION_REQUIRED"
        );
    }

    if (
        legacyOwnerId !== null &&
        String(legacyOwnerId) !== String(adminId)
    ) {
        throw fail(
            403,
            "RESOURCE_OWNER_CONFLICT",
            "Объект уже находится в работе у другого администратора"
        );
    }

    const { sequelize } = require("../models");

    const activeKey =
        `${taskType}:${resourceType}:${resourceId}`;

    const [existing] = await sequelize.query(`
        SELECT
            CAST(id AS CHAR) AS id,
            CAST(version AS CHAR) AS version
        FROM admin_tasks
        WHERE active_resource_key = :activeKey
        FOR UPDATE
    `, {
        replacements: { activeKey },
        type: QueryTypes.SELECT,
        transaction,
    });

    const task = existing || (
        await ensureAdminTask({
            taskType,
            resourceType,
            resourceId: String(resourceId),
            title,
            transaction,
        })
    ).task;

    const claimed =
        await mutateAuthenticatedAdminTask({
            taskId: task.id,
            expectedVersion: task.version,
            adminId,
            sessionId,
            action: "claim",
            transaction,
        });

    return claimed.task;
}

async function completeResourceTask({
    task,
    adminId,
    sessionId,
    resolution,
    transaction,
}) {
    if (!transaction) {
        throw new Error(
            "RESOURCE_TASK_TRANSACTION_REQUIRED"
        );
    }

    const result =
        await mutateAuthenticatedAdminTask({
            taskId: task.id,
            expectedVersion: task.version,
            adminId,
            sessionId,
            action: "complete",
            resolution,
            transaction,
        });

    return result.task;
}

module.exports = {
    claimResourceTask,
    completeResourceTask,
};
