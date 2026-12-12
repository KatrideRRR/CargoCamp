"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const { QueryTypes } = require("sequelize");
const { uploadsRoot } = require("../config/storagePaths");


const {
    sequelize,
    User,
} = require("../models");

async function enqueueAccountFile({
    userId,
    requestId,
    storageType,
    storageKey,
    transaction,
}) {
    if (!transaction) {
        throw new Error("Transaction required");
    }

    if (
        !["private", "public"].includes(storageType) ||
        typeof storageKey !== "string" ||
        !storageKey ||
        storageKey.length > 500 ||
        storageKey.includes("\0")
    ) {
        throw new Error("Invalid cleanup file");
    }

    if (
        storageType === "private" &&
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.bin$/i
            .test(storageKey)
    ) {
        throw new Error("Invalid private document key");
    }

    const user = await User.findByPk(userId, {
        transaction,
        lock: transaction.LOCK.UPDATE,
    });

    if (
        !user ||
        user.role === "admin" ||
        user.accountDeletionState !== "deleting"
    ) {
        throw new Error(
            "Account is not undergoing deletion"
        );
    }

    if (storageType === "public") {
        validatePublicFile(userId, storageKey);
    }

    if (storageType === "private") {
        throw new Error(
            "Private document retention review required"
        );
    }

    const storageKeyHash = crypto
        .createHash("sha256")
        .update(storageKey)
        .digest("hex");

    await sequelize.query(`
        INSERT INTO account_deletion_file_cleanup (
            user_id,
            request_id,
            storage_type,
            storage_key,
            storage_key_hash
        )
        SELECT
            :userId,
            id,
            :storageType,
            :storageKey,
            :storageKeyHash
        FROM account_deletion_requests
        WHERE id = :requestId
          AND user_id = :userId
          AND status = 'processing'
        ON DUPLICATE KEY UPDATE
            id = account_deletion_file_cleanup.id
    `, {
        replacements: {
            userId,
            requestId,
            storageType,
            storageKey,
            storageKeyHash,
        },
        transaction,
    });
}

function validatePublicFile(userId, storageKey) {
    const uid = String(userId);

    if (!/^[1-9]\d*$/.test(uid)) {
        throw new Error("Invalid user ID");
    }

    const avatarPattern = new RegExp(
        "^/uploads/avatars/" + uid +
        "\\.(jpg|jpeg|png|webp)$", "i"
    );

    const vehiclePattern = new RegExp(
        "^/uploads/vehicles/" + uid +
        "-[0-9a-f]{8}-[0-9a-f]{4}-" +
        "[0-9a-f]{4}-[0-9a-f]{4}-" +
        "[0-9a-f]{12}\\.(jpg|jpeg|png|webp)$",
        "i"
    );

    if (
        typeof storageKey !== "string" ||
        (
            !avatarPattern.test(storageKey) &&
            !vehiclePattern.test(storageKey)
        )
    ) {
        throw new Error("Unsafe public file");
    }

    return storageKey.slice("/uploads/".length);
}

async function deletePublicAccountFile(
    userId,
    storageKey
) {
    const relative = validatePublicFile(
        userId,
        storageKey
    );

    const root = storageKey.startsWith("/uploads/avatars/")
        ? path.resolve(__dirname, "../uploads")
        : path.resolve(uploadsRoot);

    const rootReal = await fs.realpath(root);
    const target = path.resolve(rootReal, relative);
    const parent = path.dirname(target);

    let parentReal;

    try {
        parentReal = await fs.realpath(parent);
    } catch (error) {
        if (error.code === "ENOENT") return;
        throw error;
    }

    if (
        parentReal !== parent ||
        !target.startsWith(rootReal + path.sep)
    ) {
        throw new Error("Unsafe storage directory");
    }

    try {
        const stat = await fs.lstat(target);

        if (!stat.isFile() || stat.isSymbolicLink()) {
            throw new Error("Unsafe storage entry");
        }

        await fs.unlink(target);
    } catch (error) {
        if (error.code !== "ENOENT") {
            throw error;
        }
    }
}

async function processAccountFileCleanup({
    userId,
    requestId,
}) {
    const user = await User.findByPk(userId);

    if (
        !user ||
        user.role === "admin" ||
        user.accountDeletionState !== "deleting"
    ) {
        throw new Error(
            "Account is not undergoing deletion"
        );
    }

    const [request] = await sequelize.query(`
        SELECT id
        FROM account_deletion_requests
        WHERE id = :requestId
          AND user_id = :userId
          AND status = 'processing'
    `, {
        replacements: { userId, requestId },
        type: QueryTypes.SELECT,
    });

    if (!request) {
        throw new Error("Invalid cleanup request");
    }

    const rows = await sequelize.query(`
        SELECT
            CAST(f.id AS CHAR) AS id,
            f.storage_type,
            f.storage_key
        FROM account_deletion_file_cleanup f
        JOIN account_deletion_requests r
          ON r.id = f.request_id
         AND r.user_id = f.user_id
        WHERE f.user_id = :userId
          AND f.request_id = :requestId
          AND r.status = 'processing'
          AND f.status IN ('pending', 'failed')
        ORDER BY f.id ASC
    `, {
        replacements: { userId, requestId },
        type: QueryTypes.SELECT,
    });

    for (const row of rows) {
        let completed = false;

        try {
            if (row.storage_type === "public") {
                await deletePublicAccountFile(
                    userId,
                    row.storage_key
                );
            } else if (row.storage_type === "private") {
                throw new Error(
                    "Private document retention review required"
                );
            } else {
                throw new Error("Unknown storage type");
            }

            completed = true;
        } catch {
            // Не записываем пути и персональные данные
            // в сообщения об ошибках.
        }

        await sequelize.query(`
            UPDATE account_deletion_file_cleanup
            SET
                status = :status,
                attempts = attempts + 1,
                last_error = :lastError,
                completed_at = CASE
                    WHEN :completed = 1
                    THEN CURRENT_TIMESTAMP(3)
                    ELSE NULL
                END
            WHERE id = :id
              AND request_id = :requestId
              AND user_id = :userId
              AND status <> 'completed'
        `, {
            replacements: {
                id: row.id,
                userId,
                requestId,
                status: completed
                    ? "completed"
                    : "failed",
                lastError: completed
                    ? null
                    : "FILE_CLEANUP_FAILED",
                completed: completed ? 1 : 0,
            },
        });
    }

    const [remaining] = await sequelize.query(`
        SELECT COUNT(*) AS count
        FROM account_deletion_file_cleanup
        WHERE user_id = :userId
          AND request_id = :requestId
          AND status <> 'completed'
    `, {
        replacements: { userId, requestId },
        type: QueryTypes.SELECT,
    });

    const remainingCount = Number(remaining?.count);

    if (
        !Number.isSafeInteger(remainingCount) ||
        remainingCount < 0
    ) {
        throw new Error("Invalid cleanup result");
    }

    return {
        completed: remainingCount === 0,
        remainingCount,
    };
}

async function enqueueAccountProfileFiles({
    userId,
    requestId,
    transaction,
}) {
    if (!transaction) {
        throw new Error("Transaction required");
    }

    const uid = String(userId);

    if (!/^[1-9]\d*$/.test(uid)) {
        throw new Error("Invalid user ID");
    }

    const user = await User.findByPk(userId, {
        transaction,
        lock: transaction.LOCK.UPDATE,
    });

    if (
        !user ||
        user.role === "admin" ||
        user.accountDeletionState !== "deleting"
    ) {
        throw new Error(
            "Account is not undergoing deletion"
        );
    }

    const files = new Set();

    const directories = [
        {
            directory: path.resolve(
                __dirname,
                "../uploads/avatars"
            ),
            prefix: "/uploads/avatars/",
        },
        {
            directory: path.join(
                uploadsRoot,
                "vehicles"
            ),
            prefix: "/uploads/vehicles/",
        },
    ];

    for (const value of [
        user.avatar,
        user.vehiclePhoto,
    ]) {
        if (!value) continue;

        validatePublicFile(userId, value);
        files.add(value);
    }

    for (const entry of directories) {
        let entries;

        try {
            entries = await fs.readdir(
                entry.directory,
                { withFileTypes: true }
            );
        } catch (error) {
            if (error.code === "ENOENT") {
                continue;
            }

            throw error;
        }

        for (const item of entries) {
            if (!item.isFile()) continue;

            const storageKey =
                entry.prefix + item.name;

            try {
                validatePublicFile(
                    userId,
                    storageKey
                );
            } catch {
                continue;
            }

            files.add(storageKey);
        }
    }

    for (const storageKey of files) {
        await enqueueAccountFile({
            userId,
            requestId,
            storageType: "public",
            storageKey,
            transaction,
        });
    }

    return {
        queuedFiles: files.size,
    };
}

module.exports = {
    enqueueAccountProfileFiles,
    enqueueAccountFile,
    validatePublicFile,
    deletePublicAccountFile,
    processAccountFileCleanup,
};
