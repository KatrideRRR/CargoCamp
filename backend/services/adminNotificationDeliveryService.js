"use strict";

const { QueryTypes } = require("sequelize");

const MAX_ATTEMPTS = 6;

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

const PUSH_LABELS = {
    support: "Новое обращение поддержки",
    ideas: "Новое предложение",
    disputes: "Событие по спору",
    verification: "Событие верификации",
    vehicles: "Проверка автомобиля",
    payments: "Платёжное событие",
    system: "Системное уведомление",
    account_deletion: "Удаление аккаунта",
};

function database() {
    // Lazy import: models already use adminNotificationService.
    return require("../models").sequelize;
}

function safeTargetPath(value) {
    if (!value) return null;

    try {
        const base = new URL(
            process.env.ADMIN_PANEL_URL ||
            "https://admin.cargocamp.ru"
        );

        const url = new URL(value, base);

        if (url.origin !== base.origin) {
            return null;
        }

        const path = url.pathname;

        const allowed = [
            "/dashboard",
            "/users",
            "/orders",
            "/support",
            "/identity",
            "/benefits",
            "/account-deletion",
            "/notifications",
        ];

        if (allowed.includes(path)) {
            return path;
        }

        if (/^\/(?:orders|express-orders)\/[1-9]\d*$/.test(path)) {
            return path;
        }

        if (/^\/users\/[1-9]\d*$/.test(path)) {
            return "/users";
        }

        if (/^\/disputes\/[1-9]\d*$/.test(path)) {
            return "/orders";
        }

        return null;
    } catch {
        return null;
    }
}

async function persistAdminNotification({
    topic,
    title,
    message,
    buttonUrl,
    severity = "info",
    transaction: existingTransaction = null,
    eventKey = null,
    taskResource = null,
}) {
    if (!TOPICS.has(topic)) {
        throw new Error("INVALID_ADMIN_NOTIFICATION_TOPIC");
    }

    if (
        eventKey !== null &&
        (
            typeof eventKey !== "string" ||
            !/^verification:(identity|benefits):[1-9][0-9]{0,19}$/.test(eventKey) ||
            topic !== "verification"
        )
    ) {
        throw new Error("INVALID_ADMIN_NOTIFICATION_EVENT_KEY");
    }

    let taskDefinition = null;

    if (taskResource !== null) {
        const definitions = {
            support: {
                taskType: "support",
                resourceType: "support_conversation",
                title: "Обращение в поддержку",
            },
            ideas: {
                taskType: "support",
                resourceType: "support_conversation",
                title: "Обращение в поддержку",
            },
            vehicles: {
                taskType: "vehicle",
                resourceType: "user_vehicle",
                title: "Проверить автомобиль",
            },
            disputes: {
                taskType: "dispute",
                resourceType: "dispute",
                title: "Рассмотреть спор",
            },
            account_deletion: {
                taskType: "account_deletion",
                resourceType: "account_deletion_request",
                title: "Рассмотреть заявление на удаление аккаунта",
            },
        };

        taskDefinition = Object.hasOwn(definitions, topic)
            ? definitions[topic]
            : null;

        if (
            !taskDefinition ||
            eventKey !== null ||
            typeof taskResource !== "object" ||
            taskResource.kind !== taskDefinition.resourceType ||
            typeof taskResource.id !== "string" ||
            !/^[1-9][0-9]{0,19}$/.test(taskResource.id) ||
            BigInt(taskResource.id) > 18446744073709551615n ||
            (
                topic !== "account_deletion" &&
                BigInt(taskResource.id) > 2147483647n
            )
        ) {
            throw new Error(
                "INVALID_ADMIN_NOTIFICATION_TASK_RESOURCE"
            );
        }
    }

    const sequelize = database();

    const replacements = {
        eventKey,
        topic,
        title: String(title || "Уведомление").slice(0, 200),
        message: String(message || "").slice(0, 4000),
        severity: ["info", "warning", "critical"].includes(severity)
            ? severity
            : "info",
        targetPath: safeTargetPath(buttonUrl),
    };

    const persist = async transaction => {
        let taskId = null;

        if (eventKey !== null) {
            const [, kind, resourceId] =
                eventKey.split(":");

            const {
                ensureAdminTask,
            } = require("./adminTaskService");

            const result = await ensureAdminTask({
                taskType: kind,
                resourceType: kind === "identity"
                    ? "identity_verification"
                    : "benefit_verification",
                resourceId,
                title: kind === "identity"
                    ? "Проверить документы личности"
                    : "Проверить социальную льготу",
                priority: severity === "critical"
                    ? "critical"
                    : severity === "warning"
                        ? "high"
                        : "normal",
                transaction,
            });

            taskId = result.task.id;
        }

        if (taskResource !== null) {
            const {
                ensureAdminTask,
            } = require("./adminTaskService");

            const result = await ensureAdminTask({
                taskType: taskDefinition.taskType,
                resourceType: taskDefinition.resourceType,
                resourceId: taskResource.id,
                title: taskDefinition.title,
                priority: severity === "critical"
                    ? "critical"
                    : severity === "warning"
                        ? "high"
                        : "normal",
                transaction,
            });

            taskId = result.task.id;
        }

        await sequelize.query(`
            INSERT INTO admin_notifications (
                topic,
                severity,
                title,
                message,
                target_path,
                event_key,
                task_id
            )
            VALUES (
                :topic,
                :severity,
                :title,
                :message,
                :targetPath,
                :eventKey,
                :taskId
            )
        `, {
            replacements: {
                ...replacements,
                taskId,
            },
            transaction,
        });

        const rows = await sequelize.query(`
            SELECT CAST(LAST_INSERT_ID() AS CHAR) AS id
        `, {
            type: QueryTypes.SELECT,
            transaction,
        });

        const notificationId = rows[0].id;

        await sequelize.query(`
            INSERT INTO admin_notification_deliveries (
                notification_id,
                push_token_id
            )
            SELECT :notificationId, p.id
            FROM admin_push_tokens p
            JOIN users u ON u.id = p.user_id
            JOIN auth_sessions s ON s.id = p.session_id
            LEFT JOIN admin_tasks t ON t.id = :taskId
            WHERE p.is_active = 1
              AND (
                  :taskId IS NULL
                  OR (
                      t.status = 'open'
                      AND t.owner_admin_id IS NULL
                  )
                  OR (
                      t.status = 'in_progress'
                      AND (
                          t.owner_admin_id = p.user_id
                          OR EXISTS (
                              SELECT 1
                              FROM admin_task_participants tp
                              WHERE tp.task_id = t.id
                                AND tp.admin_id = p.user_id
                          )
                      )
                  )
              )
              AND u.role = 'admin'
              AND u.account_deletion_state = 'active'
              AND s.user_id = p.user_id
              AND s.scope = 'admin'
              AND s.revoked_at IS NULL
              AND s.expires_at > CURRENT_TIMESTAMP(3)
              AND s.absolute_expires_at > CURRENT_TIMESTAMP(3)
        `, {
            replacements: {
                notificationId,
                taskId,
            },
            transaction,
        });

        return { notificationId };
    };

    return existingTransaction
        ? persist(existingTransaction)
        : sequelize.transaction(persist);
}

async function recoverStaleDeliveries(sequelize) {
    await sequelize.query(`
        UPDATE admin_notification_deliveries
        SET status = CASE
                WHEN attempts >= :maxAttempts THEN 'failed'
                ELSE 'pending'
            END,
            locked_at = NULL,
            next_attempt_at = CURRENT_TIMESTAMP(3),
            last_error = 'STALE_PROCESSING'
        WHERE status = 'processing'
          AND locked_at < DATE_SUB(
              CURRENT_TIMESTAMP(3), INTERVAL 10 MINUTE
          )
    `, {
        replacements: { maxAttempts: MAX_ATTEMPTS },
    });
}

async function claimDelivery(sequelize) {
    return sequelize.transaction(async transaction => {
        const rows = await sequelize.query(`
            SELECT CAST(id AS CHAR) AS id
            FROM admin_notification_deliveries
            WHERE status = 'pending'
              AND attempts < :maxAttempts
              AND next_attempt_at <= CURRENT_TIMESTAMP(3)
            ORDER BY id
            LIMIT 1
            FOR UPDATE SKIP LOCKED
        `, {
            replacements: { maxAttempts: MAX_ATTEMPTS },
            type: QueryTypes.SELECT,
            transaction,
        });

        if (!rows.length) return null;

        const id = rows[0].id;

        await sequelize.query(`
            UPDATE admin_notification_deliveries
            SET status = 'processing',
                attempts = attempts + 1,
                locked_at = CURRENT_TIMESTAMP(3)
            WHERE id = :id
        `, {
            replacements: { id },
            transaction,
        });

        const claimed = await sequelize.query(`
            SELECT
                CAST(id AS CHAR) AS id,
                attempts
            FROM admin_notification_deliveries
            WHERE id = :id
        `, {
            replacements: { id },
            type: QueryTypes.SELECT,
            transaction,
        });

        return claimed[0];
    });
}

async function readRecipient(sequelize, delivery) {
    const rows = await sequelize.query(`
        SELECT
            CAST(n.id AS CHAR) AS notification_id,
            n.topic,
            p.token,
            CAST(p.id AS CHAR) AS push_token_id,
            CAST(p.session_id AS CHAR) AS session_id,
            p.user_id
        FROM admin_notification_deliveries d
        JOIN admin_notifications n
            ON n.id = d.notification_id
        LEFT JOIN admin_tasks t
            ON t.id = n.task_id
        JOIN admin_push_tokens p
            ON p.id = d.push_token_id
        JOIN users u
            ON u.id = p.user_id
        JOIN auth_sessions s
            ON s.id = p.session_id
        WHERE d.id = :id
          AND d.attempts = :attempts
          AND d.status = 'processing'
          AND (
              n.task_id IS NULL
              OR (
                  t.status = 'open'
                  AND t.owner_admin_id IS NULL
              )
              OR (
                  t.status = 'in_progress'
                  AND (
                      t.owner_admin_id = p.user_id
                      OR EXISTS (
                          SELECT 1
                          FROM admin_task_participants tp
                          WHERE tp.task_id = t.id
                            AND tp.admin_id = p.user_id
                      )
                  )
              )
          )
          AND p.is_active = 1
          AND u.role = 'admin'
          AND u.account_deletion_state = 'active'
          AND s.user_id = p.user_id
          AND s.scope = 'admin'
          AND s.revoked_at IS NULL
          AND s.expires_at > CURRENT_TIMESTAMP(3)
          AND s.absolute_expires_at > CURRENT_TIMESTAMP(3)
    `, {
        replacements: delivery,
        type: QueryTypes.SELECT,
    });

    return rows[0] || null;
}

async function finishDelivery(
    sequelize,
    delivery,
    status,
    errorCode = null
) {
    const retrySeconds = Math.min(
        3600,
        30 * Math.pow(2, delivery.attempts - 1)
    );

    await sequelize.query(`
        UPDATE admin_notification_deliveries
        SET status = :status,
            locked_at = NULL,
            sent_at = CASE
                WHEN :status = 'sent'
                THEN CURRENT_TIMESTAMP(3)
                ELSE sent_at
            END,
            next_attempt_at = CASE
                WHEN :status = 'pending'
                THEN TIMESTAMPADD(
                    SECOND,
                    :retrySeconds,
                    CURRENT_TIMESTAMP(3)
                )
                ELSE NULL
            END,
            last_error = :errorCode
        WHERE id = :id
          AND attempts = :attempts
          AND status = 'processing'
    `, {
        replacements: {
            ...delivery,
            status,
            errorCode,
            retrySeconds,
        },
    });
}

async function deliverOne(sequelize, firebase, delivery) {
    const recipient = await readRecipient(
        sequelize,
        delivery
    );

    if (!recipient) {
        await finishDelivery(
            sequelize,
            delivery,
            "cancelled",
            "INACTIVE_RECIPIENT"
        );

        return;
    }

    try {
        await firebase.messaging().send({
            token: recipient.token,

            notification: {
                title: "CargoCamp Admin",
                body: PUSH_LABELS[recipient.topic] ||
                    "Новое уведомление",
            },

            data: {
                type: "admin_notification",
                notificationId: recipient.notification_id,
            },

            android: {
                priority: "high",
                notification: {
                    sound: "default",
                },
            },

            apns: {
                payload: {
                    aps: {
                        sound: "default",
                    },
                },
            },
        });

        await finishDelivery(
            sequelize,
            delivery,
            "sent"
        );
    } catch (error) {
        const code = String(
            error?.code || "FCM_SEND_FAILED"
        ).replace(
            /[^A-Za-z0-9_./-]/g,
            "_"
        ).slice(0, 100);

        const invalidToken = [
            "messaging/registration-token-not-registered",
            "messaging/invalid-registration-token",
        ].includes(code);

        if (invalidToken) {
            await sequelize.query(`
                UPDATE admin_push_tokens
                SET is_active = 0
                WHERE id = :tokenId
                  AND session_id = :sessionId
                  AND user_id = :userId
            `, {
                replacements: {
                    tokenId: recipient.push_token_id,
                    sessionId: recipient.session_id,
                    userId: recipient.user_id,
                },
            });

            await finishDelivery(
                sequelize,
                delivery,
                "cancelled",
                code
            );

            return;
        }

        await finishDelivery(
            sequelize,
            delivery,
            delivery.attempts >= MAX_ATTEMPTS
                ? "failed"
                : "pending",
            code
        );
    }
}

let running = false;

async function recoverAdminNotificationDeliveries() {
    if (running) return;

    running = true;

    try {
        const {
            initFirebaseAdmin,
        } = require("../config/firebaseAdmin");

        const firebase = initFirebaseAdmin();

        if (!firebase) return;

        const sequelize = database();

        await recoverStaleDeliveries(sequelize);

        for (let i = 0; i < 20; i++) {
            const delivery = await claimDelivery(sequelize);

            if (!delivery) break;

            await deliverOne(
                sequelize,
                firebase,
                delivery
            );
        }
    } finally {
        running = false;
    }
}

module.exports = {
    safeTargetPath,
    persistAdminNotification,
    recoverAdminNotificationDeliveries,
};
