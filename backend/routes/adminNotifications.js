"use strict";

const express = require("express");
const crypto = require("node:crypto");
const { QueryTypes } = require("sequelize");

const { sequelize } = require("../models");

const {
    authMiddleware,
    adminMiddleware,
} = require("../middlewares/adminAuth");

const router = express.Router();

router.use(authMiddleware, adminMiddleware);

router.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
});

const TOPICS = new Set([
    "support",
    "ideas",
    "disputes",
    "verification",
    "vehicles",
    "payments",
    "system",
    "account_deletion",
]);

function validId(value) {
    return typeof value === "string" &&
        /^[1-9]\d{0,19}$/.test(value) &&
        BigInt(value) <= 18446744073709551615n;
}

function validToken(value) {
    return typeof value === "string" &&
        value.length >= 20 &&
        value.length <= 4096 &&
        /^[\x21-\x7e]+$/.test(value);
}

function tokenHash(token) {
    return crypto
        .createHash("sha256")
        .update(token)
        .digest("hex");
}

function fail(res, error) {
    const status = [400, 401, 403, 404, 409].includes(error.status)
        ? error.status
        : 500;

    if (status === 500) {
        console.error(
            "[AdminNotifications]",
            error.name
        );
    }

    return res.status(status).json({
        success: false,
        message: status === 500
            ? "Ошибка обработки уведомлений"
            : error.message,
    });
}

async function assertActiveSession(
    userId,
    sessionId,
    transaction
) {
    const users = await sequelize.query(`
        SELECT id
        FROM users
        WHERE id = :userId
          AND role = 'admin'
          AND account_deletion_state = 'active'
        FOR UPDATE
    `, {
        replacements: { userId },
        type: QueryTypes.SELECT,
        transaction,
    });

    const sessions = await sequelize.query(`
        SELECT id
        FROM auth_sessions
        WHERE id = :sessionId
          AND user_id = :userId
          AND scope = 'admin'
          AND revoked_at IS NULL
          AND expires_at > CURRENT_TIMESTAMP(3)
          AND absolute_expires_at > CURRENT_TIMESTAMP(3)
        FOR UPDATE
    `, {
        replacements: { userId, sessionId },
        type: QueryTypes.SELECT,
        transaction,
    });

    if (!users.length || !sessions.length) {
        throw Object.assign(
            new Error("Административная сессия завершена"),
            { status: 401 }
        );
    }
}

/*
 * Регистрация административного устройства.
 */

router.post("/push/register", async (req, res) => {
    const { token, platform } = req.body || {};

    if (
        !validToken(token) ||
        !["ios", "android"].includes(platform)
    ) {
        return res.status(400).json({
            success: false,
            message: "Некорректные данные устройства",
        });
    }

    const userId = req.user.id;
    const sessionId = String(req.adminSession.id);
    const hash = tokenHash(token);

    try {
        await sequelize.transaction(async transaction => {
            await assertActiveSession(
                userId,
                sessionId,
                transaction
            );

            const replacements = {
                userId,
                sessionId,
                token,
                platform,
                hash,
            };

            // Один активный push-токен на сессию.
            // Отменяем старые задания при смене устройства
            // или повторной авторизации.

            await sequelize.query(`
                UPDATE admin_notification_deliveries d
                JOIN admin_push_tokens p
                    ON p.id = d.push_token_id
                SET d.status = 'cancelled',
                    d.locked_at = NULL,
                    d.next_attempt_at = NULL
                WHERE d.status IN ('pending', 'processing')
                  AND (
                      (
                          p.session_id = :sessionId
                          AND p.token_hash <> :hash
                      )
                      OR (
                          p.token_hash = :hash
                          AND (
                              p.session_id <> :sessionId
                              OR p.user_id <> :userId
                          )
                      )
                  )
            `, {
                replacements,
                transaction,
            });

            await sequelize.query(`
                UPDATE admin_push_tokens
                SET is_active = 0
                WHERE session_id = :sessionId
                  AND token_hash <> :hash
            `, {
                replacements,
                transaction,
            });

            await sequelize.query(`
                INSERT INTO admin_push_tokens (
                    user_id,
                    session_id,
                    token,
                    token_hash,
                    platform,
                    is_active,
                    last_seen_at
                )
                VALUES (
                    :userId,
                    :sessionId,
                    :token,
                    :hash,
                    :platform,
                    1,
                    CURRENT_TIMESTAMP(3)
                )
                ON DUPLICATE KEY UPDATE
                    user_id = VALUES(user_id),
                    session_id = VALUES(session_id),
                    token = VALUES(token),
                    platform = VALUES(platform),
                    is_active = 1,
                    last_seen_at = CURRENT_TIMESTAMP(3)
            `, {
                replacements,
                transaction,
            });
        });

        return res.json({ success: true });
    } catch (error) {
        return fail(res, error);
    }
});

/*
 * Отключение устройства текущей сессии.
 */

router.post("/push/unregister", async (req, res) => {
    const token = req.body?.token;

    if (!validToken(token)) {
        return res.status(400).json({
            success: false,
            message: "Некорректный push-токен",
        });
    }

    const replacements = {
        userId: req.user.id,
        sessionId: String(req.adminSession.id),
        hash: tokenHash(token),
    };

    try {
        await sequelize.transaction(async transaction => {
            await sequelize.query(`
                UPDATE admin_push_tokens
                SET is_active = 0
                WHERE user_id = :userId
                  AND session_id = :sessionId
                  AND token_hash = :hash
            `, {
                replacements,
                transaction,
            });

            await sequelize.query(`
                UPDATE admin_notification_deliveries d
                JOIN admin_push_tokens p
                    ON p.id = d.push_token_id
                SET d.status = 'cancelled',
                    d.locked_at = NULL,
                    d.next_attempt_at = NULL
                WHERE p.user_id = :userId
                  AND p.session_id = :sessionId
                  AND p.token_hash = :hash
                  AND d.status IN ('pending', 'processing')
            `, {
                replacements,
                transaction,
            });
        });

        return res.json({ success: true });
    } catch (error) {
        return fail(res, error);
    }
});

/*
 * История уведомлений.
 * Cursor pagination без смещения записей.
 */

router.get("/", async (req, res) => {
    const adminId = req.user.id;
    const limit = Number(req.query.limit ?? 30);
    const before = req.query.before ?? null;
    const topic = req.query.topic ?? null;
    const unread = req.query.unread ?? "0";

    if (
        !Number.isInteger(limit) ||
        limit < 1 ||
        limit > 100 ||
        (before !== null && !validId(before)) ||
        (topic !== null && !TOPICS.has(topic)) ||
        !["0", "1"].includes(unread)
    ) {
        return res.status(400).json({
            success: false,
            message: "Некорректные параметры запроса",
        });
    }

    try {
        const rows = await sequelize.query(`
            SELECT
                CAST(n.id AS CHAR) AS id,
                n.topic,
                n.severity,
                n.title,
                n.message,
                n.target_path,
                n.created_at,
                r.read_at,
                CAST(t.id AS CHAR) AS task_id,
                t.task_type,
                t.resource_type,
                t.resource_id,
                t.status AS task_status,
                t.owner_admin_id,
                CAST(t.version AS CHAR) AS task_version
            FROM admin_notifications n
            LEFT JOIN admin_tasks t
                ON t.id = n.task_id
            LEFT JOIN admin_notification_reads r
                ON r.notification_id = n.id
                AND r.admin_id = :adminId
            WHERE (:before IS NULL OR n.id < :before)
              AND (:topic IS NULL OR n.topic = :topic)
              AND (
                  :unread = 0
                  OR (
                      n.task_id IS NULL
                      AND r.read_at IS NULL
                  )
                  OR (
                      t.status = 'open'
                      AND t.owner_admin_id IS NULL
                      AND NOT EXISTS (
                          SELECT 1
                          FROM admin_notifications newer
                          WHERE newer.task_id = n.task_id
                            AND newer.id > n.id
                      )
                  )
              )
            ORDER BY n.id DESC
            LIMIT :fetchLimit
        `, {
            replacements: {
                adminId,
                before,
                topic,
                unread: Number(unread),
                fetchLimit: limit + 1,
            },
            type: QueryTypes.SELECT,
        });

        const hasMore = rows.length > limit;
        const notifications = rows.slice(0, limit);

        return res.json({
            success: true,
            notifications,
            hasMore,
            nextCursor: hasMore
                ? notifications[notifications.length - 1].id
                : null,
        });
    } catch (error) {
        return fail(res, error);
    }
});

/*
 * Индивидуальный счётчик непрочитанных.
 */

router.get("/unread-count", async (req, res) => {
    try {
        const rows = await sequelize.query(`
            SELECT COUNT(*) AS unread_count
            FROM admin_notifications n
            LEFT JOIN admin_tasks t
                ON t.id = n.task_id
            LEFT JOIN admin_notification_reads r
                ON r.notification_id = n.id
                AND r.admin_id = :adminId
            WHERE (
                n.task_id IS NULL
                AND r.notification_id IS NULL
            )
            OR (
                t.status = 'open'
                AND t.owner_admin_id IS NULL
                AND NOT EXISTS (
                    SELECT 1
                    FROM admin_notifications newer
                    WHERE newer.task_id = n.task_id
                      AND newer.id > n.id
                )
            )
        `, {
            replacements: {
                adminId: req.user.id,
            },
            type: QueryTypes.SELECT,
        });

        return res.json({
            success: true,
            unreadCount: Number(rows[0].unread_count),
        });
    } catch (error) {
        return fail(res, error);
    }
});

/*
 * Отметить все существующие уведомления прочитанными.
 */

router.post("/read-all", async (req, res) => {
    try {
        await sequelize.query(`
            INSERT INTO admin_notification_reads (
                notification_id,
                admin_id,
                read_at
            )
            SELECT
                n.id,
                :adminId,
                CURRENT_TIMESTAMP(3)
            FROM admin_notifications n
            WHERE n.task_id IS NULL
              AND NOT EXISTS (
                SELECT 1
                FROM admin_notification_reads r
                WHERE r.notification_id = n.id
                  AND r.admin_id = :adminId
            )
            ON DUPLICATE KEY UPDATE
                read_at = admin_notification_reads.read_at
        `, {
            replacements: {
                adminId: req.user.id,
            },
        });

        return res.json({ success: true });
    } catch (error) {
        return fail(res, error);
    }
});

/*
 * Прочтение отдельного уведомления.
 */

router.post("/:id/read", async (req, res) => {
    if (!validId(req.params.id)) {
        return res.status(400).json({
            success: false,
            message: "Некорректный ID уведомления",
        });
    }

    const replacements = {
        id: req.params.id,
        adminId: req.user.id,
    };

    try {
        const rows = await sequelize.query(`
            SELECT id, task_id
            FROM admin_notifications
            WHERE id = :id
        `, {
            replacements,
            type: QueryTypes.SELECT,
        });

        if (!rows.length) {
            return res.status(404).json({
                success: false,
                message: "Уведомление не найдено",
            });
        }

        if (rows[0].task_id !== null) {
            return res.status(409).json({
                success: false,
                code: "TASK_ACTION_REQUIRED",
                message:
                    "Это уведомление требует выполнения задачи",
            });
        }

        await sequelize.query(`
            INSERT INTO admin_notification_reads (
                notification_id,
                admin_id,
                read_at
            )
            VALUES (
                :id,
                :adminId,
                CURRENT_TIMESTAMP(3)
            )
            ON DUPLICATE KEY UPDATE
                read_at = admin_notification_reads.read_at
        `, {
            replacements,
        });

        return res.json({ success: true });
    } catch (error) {
        return fail(res, error);
    }
});


router.get("/:id", async (req, res) => {
    if (!validId(req.params.id)) {
        return res.status(400).json({
            success: false,
            message: "Некорректный ID уведомления",
        });
    }

    try {
        const rows = await sequelize.query(`
            SELECT
                CAST(n.id AS CHAR) AS id,
                n.topic,
                n.severity,
                n.title,
                n.message,
                n.target_path,
                n.created_at,
                r.read_at,
                CAST(t.id AS CHAR) AS task_id,
                t.task_type,
                t.resource_type,
                t.resource_id,
                t.status AS task_status,
                t.owner_admin_id,
                CAST(t.version AS CHAR) AS task_version
            FROM admin_notifications n
            LEFT JOIN admin_tasks t
                ON t.id = n.task_id
            LEFT JOIN admin_notification_reads r
                ON r.notification_id = n.id
                AND r.admin_id = :adminId
            WHERE n.id = :id
        `, {
            replacements: {
                id: req.params.id,
                adminId: req.user.id,
            },
            type: QueryTypes.SELECT,
        });

        if (!rows.length) {
            return res.status(404).json({
                success: false,
                message: "Уведомление не найдено",
            });
        }

        return res.json({
            success: true,
            notification: rows[0],
        });
    } catch (error) {
        return fail(res, error);
    }
});

module.exports = router;
