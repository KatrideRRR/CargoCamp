"use strict";

const { QueryTypes } = require("sequelize");

const {
    sequelize,
} = require("../models");

let localExecutionActive = false;

const {
    validateRequestId,
    continueAccountDeletion,
    finalizeAccountDeletion,
} = require("./accountDeletionService");

async function executeLockedAccountDeletion({
    requestId,
    adminId,
    io,
}) {
    const id = validateRequestId(requestId);

    if (
        !Number.isSafeInteger(Number(adminId)) ||
        Number(adminId) <= 0
    ) {
        throw Object.assign(
            new Error("Некорректный ID администратора"),
            { status: 400 }
        );
    }

    const owners = await sequelize.query(`
        SELECT user_id
        FROM account_deletion_requests
        WHERE id = :requestId
    `, {
        replacements: { requestId: id },
        type: QueryTypes.SELECT,
    });

    if (owners.length !== 1) {
        throw Object.assign(
            new Error("Заявление не найдено"),
            { status: 404 }
        );
    }

    const userId = Number(owners[0].user_id);

    if (
        !Number.isSafeInteger(userId) ||
        userId <= 0
    ) {
        throw new Error("Invalid account owner");
    }

    const lockName =
        `cc:account-deletion:user:${userId}`;

    const manager = sequelize.connectionManager;

    const connection = await manager.getConnection({
        type: "write",
        useMaster: true,
    });

    let acquired = false;
    let reusable = false;

    const query = (sql, values) =>
        new Promise((resolve, reject) => {
            connection.query(
                sql,
                values,
                (error, rows) => {
                    if (error) {
                        reject(error);
                        return;
                    }

                    resolve(rows);
                }
            );
        });

    try {
        const rows = await query(
            "SELECT GET_LOCK(?, 0) AS acquired",
            [lockName]
        );

        if (Number(rows[0]?.acquired) !== 1) {
            reusable = Number(
                rows[0]?.acquired
            ) === 0;

            if (!reusable) {
                throw new Error(
                    "Unable to acquire deletion lock"
                );
            }

            return {
                requestId: id,
                completed: false,
                executionInProgress: true,
                retryRequired: true,
            };
        }

        acquired = true;

        async function assertLockOwnership() {
            const rows = await query(
                `SELECT
                    IS_USED_LOCK(?) = CONNECTION_ID()
                    AS owned`,
                [lockName]
            );

            if (Number(rows[0]?.owned) !== 1) {
                throw new Error(
                    "Account deletion lock lost"
                );
            }
        }

        await assertLockOwnership();

        const result = await continueAccountDeletion({
            requestId: id,
            adminId: Number(adminId),
            io,
        });

        if (
            result.alreadyCompleted ||
            result.state !== "deleting" ||
            result.retryRequired ||
            result.stage !== "final_verification"
        ) {
            return result;
        }

        await assertLockOwnership();

        return await finalizeAccountDeletion({
            requestId: id,
            adminId: Number(adminId),
        });
    } finally {
        try {
            if (acquired) {
                const rows = await query(
                    "SELECT RELEASE_LOCK(?) AS released",
                    [lockName]
                );

                reusable =
                    Number(rows[0]?.released) === 1;
            }
        } finally {
            if (reusable) {
                await manager.releaseConnection(
                    connection
                );
            } else {
                // Не возвращаем в пул соединение,
                // состояние блокировки которого неизвестно.
                await manager.destroyConnection(
                    connection
                );
            }
        }
    }
}

async function executeAccountDeletion(input) {
    const id = validateRequestId(input?.requestId);

    if (localExecutionActive) {
        return {
            requestId: id,
            completed: false,
            executionInProgress: true,
            retryRequired: true,
        };
    }

    localExecutionActive = true;

    try {
        return await executeLockedAccountDeletion({
            ...input,
            requestId: id,
        });
    } finally {
        localExecutionActive = false;
    }
}

module.exports = {
    executeAccountDeletion,
};
