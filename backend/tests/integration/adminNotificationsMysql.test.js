"use strict";

const {
    test,
    before,
    after,
} = require("node:test");

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const { Sequelize, QueryTypes } = require("sequelize");

const sequelize = new Sequelize(
    "cc_chat_test_only",
    "cc_chat_test",
    "cc_chat_test_local_only",
    {
        host: "127.0.0.1",
        port: 13316,
        dialect: "mysql",
        logging: false,
        dialectOptions: {
            multipleStatements: true,
        },
    }
);

const modelsPath = require.resolve("../../models");
const firebasePath = require.resolve(
    "../../config/firebaseAdmin"
);

const sentMessages = [];

let firebaseError = null;
let adminId;
let sessionId;
let tokenId;

const createdNotifications = [];

let schemaOwned = false;

require.cache[modelsPath] = {
    id: modelsPath,
    filename: modelsPath,
    loaded: true,
    exports: { sequelize },
};

require.cache[firebasePath] = {
    id: firebasePath,
    filename: firebasePath,
    loaded: true,
    exports: {
        initFirebaseAdmin() {
            return {
                messaging() {
                    return {
                        async send(message) {
                            if (firebaseError) {
                                throw firebaseError;
                            }

                            sentMessages.push(message);

                            return "mock-fcm-message";
                        },
                    };
                },
            };
        },
    },
};

const {
    safeTargetPath,
    persistAdminNotification,
    recoverAdminNotificationDeliveries,
} = require(
    "../../services/adminNotificationDeliveryService"
);

const runId = crypto.randomBytes(8).toString("hex");
const fakeToken = `test-admin-fcm-${runId}`;

async function select(sql, replacements = {}) {
    return sequelize.query(sql, {
        replacements,
        type: QueryTypes.SELECT,
    });
}

async function execute(sql, replacements = {}) {
    return sequelize.query(sql, {
        replacements,
    });
}

async function createNotification(
    topic = "support",
    extra = {}
) {
    const result = await persistAdminNotification({
        topic,
        title: `TEST ${runId}`,
        message: "Synthetic test message",
        buttonUrl: "https://admin.cargocamp.ru/support",
        ...extra,
    });

    createdNotifications.push(
        result.notificationId
    );

    return result.notificationId;
}

async function getDelivery(id) {
    const rows = await select(`
        SELECT *
        FROM admin_notification_deliveries
        WHERE notification_id = :id
          AND push_token_id = :tokenId
    `, { id, tokenId });

    return rows[0];
}

async function verifyTestDatabase() {
    const [identity] = await select(`
        SELECT
            @@hostname AS hostName,
            DATABASE() AS dbName,
            CURRENT_USER() AS loginName
    `);

    assert.equal(
        identity.hostName,
        "cc-chat-mysql-test"
    );

    assert.equal(
        identity.dbName,
        "cc_chat_test_only"
    );

    assert.ok(
        String(identity.loginName)
            .startsWith("cc_chat_test@")
    );
}

async function cleanupTestSchema() {
    await verifyTestDatabase();

    for (const table of [
        "admin_notification_deliveries",
        "admin_notification_reads",
        "admin_notifications",
        "admin_task_events",
        "admin_task_participants",
        "admin_tasks",
        "admin_push_tokens",
        "auth_sessions",
        "users",
    ]) {
        await execute(
            `DROP TABLE IF EXISTS \`${table}\``
        );
    }
}

before(async () => {
    await sequelize.authenticate();
    await verifyTestDatabase();

    schemaOwned = true;

    await cleanupTestSchema();

    // Create fresh test fixtures.

    await execute(`
        CREATE TABLE IF NOT EXISTS users (
            id INT NOT NULL AUTO_INCREMENT,
            username VARCHAR(255) NOT NULL,
            phone VARCHAR(255) NULL,
            password VARCHAR(255) NOT NULL,
            role ENUM('user', 'admin', 'banned')
                NOT NULL DEFAULT 'user',
            account_deletion_state
                ENUM('active', 'deleting', 'deleted')
                NOT NULL DEFAULT 'active',
            createdAt DATETIME NOT NULL
                DEFAULT CURRENT_TIMESTAMP,
            updatedAt DATETIME NOT NULL
                DEFAULT CURRENT_TIMESTAMP,

            PRIMARY KEY (id),
            UNIQUE KEY uq_test_users_phone (phone)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);

    const authMigration = fs.readFileSync(
        path.resolve(
            __dirname,
            "../../migrations/002_auth_sessions.sql"
        ),
        "utf8"
    );

    await execute(authMigration);

    const tables = await select(`
        SELECT TABLE_NAME AS name
        FROM information_schema.TABLES
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME IN (
              'admin_push_tokens',
              'admin_notifications',
              'admin_notification_reads',
              'admin_notification_deliveries'
          )
    `);

    if (tables.length === 0) {
        const migration = fs.readFileSync(
            path.resolve(
                __dirname,
                "../../migrations/054_admin_notifications.sql"
            ),
            "utf8"
        );

        await execute(migration);
    } else {
        assert.equal(
            tables.length,
            4,
            "Incomplete test notification schema"
        );
    }

    const eventKeyMigration = fs.readFileSync(
        path.resolve(
            __dirname,
            "../../migrations/055_admin_notification_event_keys.sql"
        ),
        "utf8"
    );

    await execute(`
        INSERT INTO admin_notifications (
            topic,
            severity,
            title,
            message
        )
        VALUES (
            'support',
            'info',
            'LEGACY_NOTIFICATION_055',
            'Synthetic historical notification'
        )
    `);

    await execute(eventKeyMigration);

    const taskMigration = fs.readFileSync(
        path.resolve(
            __dirname,
            "../../migrations/056_admin_tasks.sql"
        ),
        "utf8"
    );

    await execute(taskMigration);

    const existing = await select(`
        SELECT COUNT(*) AS count
        FROM admin_notification_deliveries
        WHERE status IN ('pending', 'processing')
    `);

    assert.equal(
        Number(existing[0].count),
        0,
        "Test queue must be empty"
    );

    const phone = "79" + String(
        crypto.randomInt(100000000, 999999999)
    );

    const [insertedAdmin] = await execute(`
        INSERT INTO users (
            username,
            phone,
            password,
            role,
            account_deletion_state,
            createdAt,
            updatedAt
        )
        VALUES (
            :name,
            :phone,
            'TEST_NOT_A_REAL_PASSWORD',
            'admin',
            'active',
            NOW(),
            NOW()
        )
    `, {
        name: `TEST_ADMIN_${runId}`,
        phone,
    });

    adminId = insertedAdmin;

    assert.ok(adminId);

    const [insertedSession] = await execute(`
        INSERT INTO auth_sessions (
            user_id,
            scope,
            token_hash,
            expires_at,
            absolute_expires_at
        )
        VALUES (
            :adminId,
            'admin',
            :hash,
            DATE_ADD(NOW(), INTERVAL 1 DAY),
            DATE_ADD(NOW(), INTERVAL 2 DAY)
        )
    `, {
        adminId,
        hash: crypto.randomBytes(32).toString("hex"),
    });

    sessionId = insertedSession;

    assert.ok(sessionId);

    const [insertedToken] = await execute(`
        INSERT INTO admin_push_tokens (
            user_id,
            session_id,
            token,
            token_hash,
            platform
        )
        VALUES (
            :adminId,
            :sessionId,
            :token,
            :hash,
            'ios'
        )
    `, {
        adminId,
        sessionId,
        token: fakeToken,
        hash: crypto
            .createHash("sha256")
            .update(fakeToken)
            .digest("hex"),
    });

    tokenId = insertedToken;

    assert.ok(tokenId);
});

test("External notification URLs are rejected", () => {
    assert.equal(
        safeTargetPath("https://example.com/orders/1"),
        null
    );

    assert.equal(
        safeTargetPath("javascript:alert(1)"),
        null
    );

    assert.equal(
        safeTargetPath("//example.com/orders/1"),
        null
    );

    assert.equal(
        safeTargetPath(
            "https://admin.cargocamp.ru/orders/123"
        ),
        "/orders/123"
    );
});

test("Unknown notification topic is rejected", async () => {
    await assert.rejects(
        () => createNotification("invalid_topic"),
        /INVALID_ADMIN_NOTIFICATION_TOPIC/
    );
});


test("Verification queue paths are allowed", () => {
    assert.equal(safeTargetPath("/identity"), "/identity");
    assert.equal(safeTargetPath("/benefits"), "/benefits");
});

test("Verification notification rolls back atomically", async () => {
    let notificationId;

    await assert.rejects(
        () => sequelize.transaction(async transaction => {
            const result = await persistAdminNotification({
                topic: "verification",
                title: `ROLLBACK ${runId}`,
                message: "Synthetic verification",
                buttonUrl: "/benefits",
                transaction,
            });

            notificationId = result.notificationId;

            const rows = await sequelize.query(`
                SELECT id
                FROM admin_notifications
                WHERE id = :id
            `, {
                replacements: { id: notificationId },
                type: QueryTypes.SELECT,
                transaction,
            });

            assert.equal(rows.length, 1);

            const deliveries = await sequelize.query(`
                SELECT id
                FROM admin_notification_deliveries
                WHERE notification_id = :id
                  AND push_token_id = :tokenId
            `, {
                replacements: {
                    id: notificationId,
                    tokenId,
                },
                type: QueryTypes.SELECT,
                transaction,
            });

            assert.equal(deliveries.length, 1);

            throw new Error("INTENTIONAL_ROLLBACK");
        }),
        /INTENTIONAL_ROLLBACK/
    );

    assert.ok(notificationId);

    const rows = await select(`
        SELECT id
        FROM admin_notifications
        WHERE id = :id
    `, { id: notificationId });

    assert.equal(rows.length, 0);

    const deliveries = await select(`
        SELECT id
        FROM admin_notification_deliveries
        WHERE notification_id = :id
    `, { id: notificationId });

    assert.equal(deliveries.length, 0);
});

test("Verification notification commits and delivers safely", async () => {
    for (const targetPath of ["/identity", "/benefits"]) {
        const result = await sequelize.transaction(
            async transaction => {
                return persistAdminNotification({
                    topic: "verification",
                    title: `VERIFY ${runId}`,
                    message: "Synthetic private application",
                    buttonUrl: targetPath,
                    transaction,
                });
            }
        );

        const id = result.notificationId;

        const rows = await select(`
            SELECT topic, target_path
            FROM admin_notifications
            WHERE id = :id
        `, { id });

        assert.equal(rows.length, 1);
        assert.equal(rows[0].topic, "verification");
        assert.equal(rows[0].target_path, targetPath);

        const pending = await getDelivery(id);

        assert.ok(pending);
        assert.equal(pending.status, "pending");

        const beforeCount = sentMessages.length;

        await recoverAdminNotificationDeliveries();

        const delivered = await getDelivery(id);

        assert.equal(delivered.status, "sent");
        assert.equal(delivered.attempts, 1);
        assert.equal(sentMessages.length, beforeCount + 1);

        const push = sentMessages.at(-1);

        assert.equal(push.data.notificationId, String(id));
        assert.equal(push.data.type, "admin_notification");

        assert.ok(
            !JSON.stringify(push).includes(
                "Synthetic private application"
            )
        );
    }

    // Isolate the existing push privacy test from these fixtures.
    sentMessages.length = 0;
});


test("Notification event key migration preserves legacy rows", async () => {
    const rows = await select(`
        SELECT id, title, event_key
        FROM admin_notifications
        WHERE title = 'LEGACY_NOTIFICATION_055'
    `);

    assert.equal(rows.length, 1);
    assert.equal(rows[0].event_key, null);
});

test("Verification event keys enforce uniqueness", async () => {
    const payload = {
        topic: "verification",
        title: "Synthetic uniqueness test",
        message: "Synthetic application",
        buttonUrl: "/identity",
        eventKey: "verification:identity:990001",
    };

    const result = await persistAdminNotification(payload);

    await assert.rejects(
        () => persistAdminNotification(payload),
        error =>
            error?.original?.code === "ER_DUP_ENTRY" ||
            error?.parent?.code === "ER_DUP_ENTRY"
    );

    const rows = await select(`
        SELECT id
        FROM admin_notifications
        WHERE event_key = :eventKey
    `, { eventKey: payload.eventKey });

    assert.equal(rows.length, 1);

    await recoverAdminNotificationDeliveries();

    assert.equal(
        (await getDelivery(result.notificationId)).status,
        "sent"
    );

    sentMessages.length = 0;
});

test("Invalid notification event keys are rejected", async () => {
    for (const eventKey of [
        "",
        "invalid",
        "verification:identity:0",
        "verification:unknown:123",
        "verification:identity:-123",
    ]) {
        await assert.rejects(
            () => persistAdminNotification({
                topic: "verification",
                title: "Synthetic test",
                message: "Synthetic test",
                eventKey,
            }),
            /INVALID_ADMIN_NOTIFICATION_EVENT_KEY/
        );
    }

    await assert.rejects(
        () => persistAdminNotification({
            topic: "support",
            title: "Synthetic test",
            message: "Synthetic test",
            eventKey: "verification:identity:123",
        }),
        /INVALID_ADMIN_NOTIFICATION_EVENT_KEY/
    );
});

test("Verification recovery restores pending applications without duplicates", async () => {
    await verifyTestDatabase();

    const {
        loadIsolatedService,
    } = require("../helpers/loadIsolatedService");

    const tables = [
        "identity_verifications",
        "user_benefit_verifications",
    ];

    const existing = await select(`
        SELECT TABLE_NAME AS name
        FROM information_schema.TABLES
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME IN (
              'identity_verifications',
              'user_benefit_verifications'
          )
    `);

    assert.equal(
        existing.length,
        0,
        "Recovery fixture tables must not already exist"
    );

    const ownedTables = [];

    function createWorker() {
        return loadIsolatedService(
            "adminVerificationNotificationRecovery.js",
            {
                sequelize: { QueryTypes },

                "../models": { sequelize },

                "./adminNotificationService": {
                    async sendAdminNotification(payload) {
                        const result =
                            await persistAdminNotification(
                                payload
                            );

                        return {
                            success: true,
                            notificationId:
                                result.notificationId,
                        };
                    },
                },
            }
        );
    }

    try {
        for (const table of tables) {
            await execute(`
                CREATE TABLE ${table} (
                    id BIGINT UNSIGNED NOT NULL,
                    user_id INT NOT NULL,
                    status VARCHAR(32) NOT NULL,
                    PRIMARY KEY (id),
                    KEY idx_test_status (status)
                ) ENGINE=InnoDB
            `);

            ownedTables.push(table);

            await execute(`
                INSERT INTO ${table} (
                    id, user_id, status
                )
                VALUES
                    (880001, :userId, 'pending'),
                    (880002, :userId, 'verified'),
                    (880003, :userId, 'rejected'),
                    (880004, :userId, 'revoked'),
                    (880005, :userId, 'pending')
            `, {
                userId: adminId,
            });
        }

        // Existing notification must not be recreated.

        await persistAdminNotification({
            topic: "verification",
            title: "Existing synthetic notification",
            message: "Synthetic application",
            buttonUrl: "/identity",
            eventKey: "verification:identity:880005",
        });

        const worker = createWorker();

        const result =
            await worker.recoverAdminVerificationNotifications();

        assert.equal(result.skipped, false);
        assert.equal(result.recovered, 3);

        const rows = await select(`
            SELECT event_key, topic, target_path
            FROM admin_notifications
            WHERE event_key IN (
                'verification:identity:880001',
                'verification:identity:880005',
                'verification:benefits:880001',
                'verification:benefits:880005'
            )
            ORDER BY event_key
        `);

        assert.equal(rows.length, 4);

        for (const row of rows) {
            assert.equal(row.topic, "verification");

            assert.equal(
                row.target_path,
                row.event_key.startsWith(
                    "verification:identity:"
                )
                    ? "/identity"
                    : "/benefits"
            );
        }

        const ignored = await select(`
            SELECT id
            FROM admin_notifications
            WHERE event_key IN (
                'verification:identity:880002',
                'verification:identity:880003',
                'verification:identity:880004',
                'verification:benefits:880002',
                'verification:benefits:880003',
                'verification:benefits:880004'
            )
        `);

        assert.equal(ignored.length, 0);

        const repeated =
            await worker.recoverAdminVerificationNotifications();

        assert.equal(repeated.recovered, 0);

        // Independent workers emulate different backend processes.

        await execute(`
            INSERT INTO identity_verifications (
                id, user_id, status
            )
            VALUES (880006, :userId, 'pending')
        `, { userId: adminId });

        const workerA = createWorker();
        const workerB = createWorker();

        const concurrent = await Promise.all([
            workerA.recoverAdminVerificationNotifications(),
            workerB.recoverAdminVerificationNotifications(),
        ]);

        assert.equal(
            concurrent.reduce(
                (sum, item) => sum + item.recovered,
                0
            ),
            1
        );

        const duplicates = await select(`
            SELECT COUNT(*) AS count
            FROM admin_notifications
            WHERE event_key =
                'verification:identity:880006'
        `);

        assert.equal(Number(duplicates[0].count), 1);

        const deliveries = await select(`
            SELECT d.id, d.status
            FROM admin_notification_deliveries d
            JOIN admin_notifications n
                ON n.id = d.notification_id
            WHERE n.event_key =
                'verification:identity:880006'
        `);

        assert.equal(deliveries.length, 1);
        assert.equal(deliveries[0].status, "pending");

        await recoverAdminNotificationDeliveries();

        const completed = await select(`
            SELECT d.status
            FROM admin_notification_deliveries d
            JOIN admin_notifications n
                ON n.id = d.notification_id
            WHERE n.event_key =
                'verification:identity:880006'
        `);

        assert.equal(completed[0].status, "sent");

        sentMessages.length = 0;
    } finally {
        await verifyTestDatabase();

        for (const table of ownedTables.reverse()) {
            await execute(`DROP TABLE IF EXISTS ${table}`);
        }
    }
});

test("Notification persists and enters delivery queue", async () => {
    const id = await createNotification();

    const rows = await select(`
        SELECT *
        FROM admin_notifications
        WHERE id = :id
    `, { id });

    assert.equal(rows.length, 1);
    assert.equal(rows[0].topic, "support");

    const delivery = await getDelivery(id);

    assert.ok(delivery);
    assert.equal(delivery.status, "pending");
});

test("Firebase mock delivery succeeds", async () => {
    await recoverAdminNotificationDeliveries();

    assert.ok(
        sentMessages.some(
            message => message.token === fakeToken
        )
    );

    const id = createdNotifications.at(-1);
    const delivery = await getDelivery(id);

    assert.equal(delivery.status, "sent");
    assert.equal(delivery.attempts, 1);
    assert.ok(delivery.sent_at);
});

test("Push payload does not include private message", () => {
    const message = sentMessages.find(
        item => item.token === fakeToken
    );

    assert.ok(message);

    assert.equal(
        message.notification.title,
        "CargoCamp Admin"
    );

    assert.equal(
        message.data.type,
        "admin_notification"
    );

    assert.ok(
        !JSON.stringify(message)
            .includes("Synthetic test message")
    );
});

test("Temporary Firebase failure schedules retry", async () => {
    const id = await createNotification();

    firebaseError = Object.assign(
        new Error("Synthetic provider failure"),
        {
            code: "messaging/server-unavailable",
        }
    );

    try {
        await recoverAdminNotificationDeliveries();

        const delivery = await getDelivery(id);

        assert.equal(delivery.status, "pending");
        assert.equal(delivery.attempts, 1);
        assert.ok(delivery.next_attempt_at);
    } finally {
        firebaseError = null;
    }

    await execute(`
        UPDATE admin_notification_deliveries
        SET next_attempt_at = NOW()
        WHERE notification_id = :id
    `, { id });

    await recoverAdminNotificationDeliveries();

    const delivery = await getDelivery(id);

    assert.equal(delivery.status, "sent");
    assert.equal(delivery.attempts, 2);
});

test("Invalid Firebase token is deactivated", async () => {
    const id = await createNotification();

    firebaseError = Object.assign(
        new Error("Synthetic invalid token"),
        {
            code:
                "messaging/registration-token-not-registered",
        }
    );

    try {
        await recoverAdminNotificationDeliveries();

        const delivery = await getDelivery(id);

        assert.equal(
            delivery.status,
            "cancelled"
        );

        const rows = await select(`
            SELECT is_active
            FROM admin_push_tokens
            WHERE id = :tokenId
        `, { tokenId });

        assert.equal(
            Number(rows[0].is_active),
            0
        );
    } finally {
        firebaseError = null;

        await execute(`
            UPDATE admin_push_tokens
            SET is_active = 1
            WHERE id = :tokenId
        `, { tokenId });
    }
});

test("Revoked session cannot receive queued push", async () => {
    const id = await createNotification();

    await execute(`
        UPDATE auth_sessions
        SET revoked_at = NOW()
        WHERE id = :sessionId
    `, { sessionId });

    const beforeCount = sentMessages.length;

    await recoverAdminNotificationDeliveries();

    const delivery = await getDelivery(id);

    assert.equal(
        delivery.status,
        "cancelled"
    );

    assert.equal(
        sentMessages.length,
        beforeCount
    );
});

test("Revoked session is excluded from new deliveries", async () => {
    const id = await createNotification();

    assert.equal(
        await getDelivery(id),
        undefined
    );
});

test("Notification persists without an active recipient", async () => {
    const id = await createNotification("system");

    const rows = await select(`
        SELECT id
        FROM admin_notifications
        WHERE id = :id
    `, { id });

    assert.equal(rows.length, 1);
});


test("Admin notification HTTP API lifecycle", async () => {
    const express = require("express");
    const jwt = require("jsonwebtoken");
    const { once } = require("node:events");

    process.env.JWT_SECRET =
        crypto.randomBytes(32).toString("hex");

    // Real authorization middleware with database-backed
    // test adapters instead of production model startup.

    const models = require.cache[modelsPath].exports;

    models.User = {
        async findByPk(id) {
            const rows = await select(`
                SELECT id, role,
                    account_deletion_state AS accountDeletionState
                FROM users
                WHERE id = :id
            `, { id });

            return rows[0] || null;
        },
    };

    models.AuthSession = {
        async findByPk(id) {
            const rows = await select(`
                SELECT id, scope,
                    user_id AS userId,
                    revoked_at AS revokedAt,
                    expires_at AS expiresAt,
                    absolute_expires_at AS absoluteExpiresAt
                FROM auth_sessions
                WHERE id = :id
            `, { id });

            return rows[0] || null;
        },
    };

    const app = express();

    app.use(express.json());

    app.use(
        "/notifications",
        require("../../routes/adminNotifications")
    );

    const server = app.listen(0, "127.0.0.1");

    await once(server, "listening");

    const base =
        `http://127.0.0.1:${server.address().port}/notifications`;

    const accessToken = jwt.sign({
        id: adminId,
        role: "admin",
        scope: "admin",
        sid: String(sessionId),
    }, process.env.JWT_SECRET, {
        expiresIn: "5m",
    });

    async function request(
        endpoint,
        method = "GET",
        body,
        authorized = true
    ) {
        const response = await fetch(
            base + endpoint,
            {
                method,
                headers: {
                    "Content-Type": "application/json",
                    ...(authorized ? {
                        Authorization: `Bearer ${accessToken}`,
                    } : {}),
                },
                ...(body !== undefined ? {
                    body: JSON.stringify(body),
                } : {}),
            }
        );

        return {
            status: response.status,
            data: await response.json(),
        };
    }

    try {
        let result = await request(
            "/", "GET", undefined, false
        );

        assert.equal(result.status, 401);

        // Previous test revoked this session.

        result = await request("/");

        assert.equal(result.status, 401);

        await execute(`
            UPDATE auth_sessions
            SET revoked_at = NULL
            WHERE id = :sessionId
        `, { sessionId });

        result = await request(
            "/push/register",
            "POST",
            { token: "invalid", platform: "ios" }
        );

        assert.equal(result.status, 400);

        result = await request(
            "/push/register",
            "POST",
            { token: fakeToken, platform: "ios" }
        );

        assert.equal(result.status, 200);
        assert.equal(result.data.success, true);

        result = await request("/?limit=1");

        assert.equal(result.status, 200);
        assert.equal(result.data.notifications.length, 1);
        assert.equal(result.data.hasMore, true);
        assert.ok(result.data.nextCursor);

        const firstId = result.data.notifications[0].id;

        result = await request(
            `/?limit=1&before=${firstId}`
        );

        assert.equal(result.status, 200);
        assert.equal(result.data.notifications.length, 1);
        assert.notEqual(
            result.data.notifications[0].id,
            firstId
        );

        result = await request("/?limit=1000");

        assert.equal(result.status, 400);

        result = await request("/?topic=invalid");

        assert.equal(result.status, 400);

        const notificationId =
            await createNotification("support");

        result = await request(`/${notificationId}`);

        assert.equal(result.status, 200);
        assert.equal(
            result.data.notification.id,
            notificationId
        );

        assert.equal(
            result.data.notification.read_at,
            null
        );

        result = await request("/unread-count");

        assert.equal(result.status, 200);

        const unreadBefore = result.data.unreadCount;

        assert.ok(unreadBefore > 0);

        result = await request(
            `/${notificationId}/read`,
            "POST"
        );

        assert.equal(result.status, 200);

        result = await request(`/${notificationId}`);

        assert.equal(result.status, 200);
        assert.ok(result.data.notification.read_at);

        result = await request("/unread-count");

        assert.equal(
            result.data.unreadCount,
            unreadBefore - 1
        );

        // Repeated reading must be idempotent.

        result = await request(
            `/${notificationId}/read`,
            "POST"
        );

        assert.equal(result.status, 200);

        result = await request("/unread-count");

        assert.equal(
            result.data.unreadCount,
            unreadBefore - 1
        );

        // Create multiple notifications for one active task.

        const customer = await createTaskTestUser("user");

        const supportPayload = {
            topic: "support",
            title: "Synthetic actionable notification",
            message: "Synthetic test only",
            buttonUrl: "/support",
            taskResource: {
                kind: "support_conversation",
                id: String(customer),
            },
        };

        const firstTaskNotice =
            await persistAdminNotification(
                supportPayload
            );

        const latestTaskNotice =
            await persistAdminNotification(
                supportPayload
            );

        result = await request(
            `/${latestTaskNotice.notificationId}`
        );

        assert.equal(result.status, 200);

        const linked = result.data.notification;

        assert.ok(linked.task_id);
        assert.equal(linked.task_status, "open");
        assert.equal(linked.owner_admin_id, null);
        assert.equal(linked.task_type, "support");

        // Actionable notification cannot be read manually.

        result = await request(
            `/${latestTaskNotice.notificationId}/read`,
            "POST"
        );

        assert.equal(result.status, 409);

        assert.equal(
            result.data.code,
            "TASK_ACTION_REQUIRED"
        );

        result = await request("/read-all", "POST");

        assert.equal(result.status, 200);

        // Only free tasks remain after read-all.

        const [expected] = await select(`
            SELECT COUNT(DISTINCT n.task_id) AS total
            FROM admin_notifications n
            JOIN admin_tasks t ON t.id = n.task_id
            WHERE t.status = 'open'
              AND t.owner_admin_id IS NULL
        `);

        result = await request("/unread-count");

        assert.equal(
            result.data.unreadCount,
            Number(expected.total)
        );

        result = await request("/?unread=1&limit=100");

        assert.equal(result.status, 200);

        const available =
            result.data.notifications;

        assert.equal(
            available.length,
            Number(expected.total)
        );

        assert.ok(
            available.every(
                item =>
                    item.task_id &&
                    item.task_status === "open" &&
                    item.owner_admin_id === null
            )
        );

        assert.equal(
            available.filter(
                item =>
                    item.task_id === linked.task_id
            ).length,
            1
        );

        assert.ok(
            available.some(
                item =>
                    item.id ===
                    latestTaskNotice.notificationId
            )
        );

        assert.ok(
            !available.some(
                item =>
                    item.id ===
                    firstTaskNotice.notificationId
            )
        );

        const taskService = createTaskService();

        const claimed =
            await taskService.mutateAuthenticatedAdminTask({
                taskId: linked.task_id,
                expectedVersion: linked.task_version,
                adminId,
                sessionId: String(sessionId),
                action: "claim",
            });

        // Claim removes task from the shared inbox.

        result = await request("/?unread=1&limit=100");

        assert.equal(result.status, 200);

        assert.ok(
            !result.data.notifications.some(
                item => item.task_id === linked.task_id
            )
        );

        result = await request("/unread-count");

        assert.equal(
            result.data.unreadCount,
            Number(expected.total) - 1
        );

        // Historical notification remains accessible.

        result = await request(
            `/${latestTaskNotice.notificationId}`
        );

        assert.equal(result.status, 200);

        assert.equal(
            result.data.notification.task_status,
            "in_progress"
        );

        assert.equal(
            result.data.notification.owner_admin_id,
            adminId
        );

        const released =
            await taskService.mutateAuthenticatedAdminTask({
                taskId: linked.task_id,
                expectedVersion: claimed.task.version,
                adminId,
                sessionId: String(sessionId),
                action: "release",
            });

        // Release restores task in the shared inbox.

        result = await request("/?unread=1&limit=100");

        assert.ok(
            result.data.notifications.some(
                item => item.task_id === linked.task_id
            )
        );

        result = await request("/unread-count");

        assert.equal(
            result.data.unreadCount,
            Number(expected.total)
        );

        const reclaimed =
            await taskService.mutateAuthenticatedAdminTask({
                taskId: linked.task_id,
                expectedVersion: released.task.version,
                adminId,
                sessionId: String(sessionId),
                action: "claim",
            });

        await taskService.mutateAuthenticatedAdminTask({
            taskId: linked.task_id,
            expectedVersion: reclaimed.task.version,
            adminId,
            sessionId: String(sessionId),
            action: "complete",
            resolution: "Synthetic conversation resolved",
        });

        result = await request("/?unread=1&limit=100");

        assert.ok(
            !result.data.notifications.some(
                item => item.task_id === linked.task_id
            )
        );

        result = await request(
            `/${latestTaskNotice.notificationId}`
        );

        assert.equal(
            result.data.notification.task_status,
            "completed"
        );

        console.log(
            "OK: actionable notification lifecycle verified"
        );

        result = await request(
            "/push/unregister",
            "POST",
            { token: fakeToken }
        );

        assert.equal(result.status, 200);

        const delivery = await getDelivery(notificationId);

        assert.equal(delivery.status, "cancelled");

        const tokens = await select(`
            SELECT is_active
            FROM admin_push_tokens
            WHERE id = :tokenId
        `, { tokenId });

        assert.equal(Number(tokens[0].is_active), 0);

        await execute(`
            UPDATE users
            SET role = 'user'
            WHERE id = :adminId
        `, { adminId });

        result = await request("/");

        assert.equal(result.status, 403);

        await execute(`
            UPDATE users
            SET role = 'admin'
            WHERE id = :adminId
        `, { adminId });

        await execute(`
            UPDATE auth_sessions
            SET revoked_at = NOW()
            WHERE id = :sessionId
        `, { sessionId });

        result = await request("/");

        assert.equal(result.status, 401);

    } finally {
        server.closeAllConnections?.();

        await new Promise(resolve =>
            server.close(resolve)
        );
    }
});

after(async () => {
    try {
        if (schemaOwned) {
            await cleanupTestSchema();
        }
    } finally {
        await sequelize.close();
    }
});


// ======================================================
// ADMIN TASK WORKSPACE — MYSQL INTEGRATION
// ======================================================

function createTaskService() {
    const {
        loadIsolatedService,
    } = require("../helpers/loadIsolatedService");

    return loadIsolatedService(
        "adminTaskService.js",
        {
            sequelize: { QueryTypes },
            "../models": { sequelize },
            "../socket": {
                getIo: () => null,
            },
        }
    );
}

async function createTaskTestUser(role = "admin") {
    const username =
        `task-test-${crypto.randomUUID()}`;

    await execute(`
        INSERT INTO users (
            username,
            password,
            role
        )
        VALUES (
            :username,
            'synthetic-test-password',
            :role
        )
    `, { username, role });

    const [user] = await select(`
        SELECT id
        FROM users
        WHERE username = :username
    `, { username });

    assert.ok(user);

    return user.id;
}

function taskPayload(extra = {}) {
    return {
        taskType: "support",
        resourceType: "support_conversation",
        resourceId: crypto.randomUUID(),
        title: "Synthetic support task",
        ...extra,
    };
}

async function readTaskEvents(taskId) {
    return select(`
        SELECT *
        FROM admin_task_events
        WHERE task_id = :taskId
        ORDER BY id
    `, { taskId });
}

function taskAction(service, task, adminId, action, extra = {}) {
    return service.mutateAdminTask({
        taskId: task.id,
        expectedVersion: task.version,
        adminId,
        action,
        ...extra,
    });
}

test("Admin tasks: complete lifecycle", async () => {
    const service = createTaskService();

    const actor = await createTaskTestUser();

    const created = await service.ensureAdminTask(
        taskPayload()
    );

    assert.equal(created.created, true);
    assert.equal(created.task.status, "open");
    assert.equal(created.task.owner_admin_id, null);
    assert.equal(created.task.version, "1");

    const claimed = await taskAction(
        service,
        created.task,
        actor,
        "claim"
    );

    assert.equal(claimed.changed, true);
    assert.equal(claimed.task.status, "in_progress");
    assert.equal(claimed.task.owner_admin_id, actor);
    assert.ok(claimed.task.claimed_at);

    const completed = await taskAction(
        service,
        claimed.task,
        actor,
        "complete",
        {
            resolution: "Synthetic task completed",
        }
    );

    assert.equal(completed.task.status, "completed");
    assert.equal(completed.task.completed_by_admin_id, actor);
    assert.ok(completed.task.completed_at);

    assert.equal(
        completed.task.resolution,
        "Synthetic task completed"
    );

    const events = await readTaskEvents(
        created.task.id
    );

    assert.deepEqual(
        events.map(event => event.event_type),
        ["created", "claimed", "completed"]
    );

    assert.equal(events[1].actor_admin_id, actor);
    assert.equal(events[2].actor_admin_id, actor);

    await assert.rejects(
        () => taskAction(
            service,
            completed.task,
            actor,
            "release"
        ),
        error => error.status === 409
    );
});

test("Admin tasks: repeated activity reuses active task", async () => {
    const service = createTaskService();

    const actor = await createTaskTestUser();

    const payload = taskPayload();

    const first = await service.ensureAdminTask(
        payload
    );

    const claimed = await taskAction(
        service,
        first.task,
        actor,
        "claim"
    );

    const repeated = await service.ensureAdminTask({
        ...payload,
        priority: "high",
    });

    assert.equal(repeated.created, false);
    assert.equal(repeated.task.id, first.task.id);
    assert.equal(repeated.task.owner_admin_id, actor);
    assert.equal(repeated.task.status, "in_progress");
    assert.equal(repeated.task.priority, "high");

    assert.ok(
        BigInt(repeated.task.version) >
        BigInt(claimed.task.version)
    );

    const events = await readTaskEvents(
        first.task.id
    );

    assert.deepEqual(
        events.map(event => event.event_type),
        ["created", "claimed", "activity_received"]
    );

    const completed = await taskAction(
        service,
        repeated.task,
        actor,
        "complete",
        { resolution: "Resolved" }
    );

    assert.equal(completed.task.status, "completed");

    const reopened = await service.ensureAdminTask(
        payload
    );

    assert.equal(reopened.created, true);
    assert.notEqual(reopened.task.id, first.task.id);
    assert.equal(reopened.task.status, "open");
    assert.equal(reopened.task.owner_admin_id, null);
});

test("Admin tasks: concurrent creation produces one active task", async () => {
    const serviceA = createTaskService();
    const serviceB = createTaskService();

    const payload = taskPayload();

    const results = await Promise.all([
        serviceA.ensureAdminTask(payload),
        serviceB.ensureAdminTask(payload),
    ]);

    assert.equal(
        results[0].task.id,
        results[1].task.id
    );

    assert.equal(
        results.filter(result => result.created).length,
        1
    );

    const rows = await select(`
        SELECT id
        FROM admin_tasks
        WHERE task_type = :taskType
          AND resource_type = :resourceType
          AND resource_id = :resourceId
          AND status IN ('open', 'in_progress')
    `, {
        taskType: payload.taskType,
        resourceType: payload.resourceType,
        resourceId: payload.resourceId,
    });

    assert.equal(rows.length, 1);
});

test("Admin tasks: concurrent claim has exactly one winner", async () => {
    const serviceA = createTaskService();
    const serviceB = createTaskService();

    const adminA = await createTaskTestUser();
    const adminB = await createTaskTestUser();

    const { task } = await serviceA.ensureAdminTask(
        taskPayload()
    );

    const results = await Promise.allSettled([
        taskAction(serviceA, task, adminA, "claim"),
        taskAction(serviceB, task, adminB, "claim"),
    ]);

    const winners = results.filter(
        result => result.status === "fulfilled"
    );

    const losers = results.filter(
        result => result.status === "rejected"
    );

    assert.equal(winners.length, 1);
    assert.equal(losers.length, 1);

    assert.equal(losers[0].reason.status, 409);

    const winner = winners[0].value.task;

    assert.ok(
        [adminA, adminB].includes(
            winner.owner_admin_id
        )
    );

    const events = await readTaskEvents(task.id);

    assert.equal(
        events.filter(
            event => event.event_type === "claimed"
        ).length,
        1
    );

    const retry = await taskAction(
        serviceA,
        task,
        winner.owner_admin_id,
        "claim"
    );

    assert.equal(retry.changed, false);

    assert.equal(
        (await readTaskEvents(task.id)).length,
        events.length
    );
});

test("Admin tasks: non-owner cannot change assigned task", async () => {
    const service = createTaskService();

    const owner = await createTaskTestUser();
    const other = await createTaskTestUser();

    const { task } = await service.ensureAdminTask(
        taskPayload()
    );

    const claimed = await taskAction(
        service,
        task,
        owner,
        "claim"
    );

    for (const action of [
        "release",
        "transfer",
        "add_participant",
        "remove_participant",
        "complete",
    ]) {
        await assert.rejects(
            () => taskAction(
                service,
                claimed.task,
                other,
                action,
                {
                    targetAdminId: owner,
                    resolution: "Unauthorized resolution",
                }
            ),
            error =>
                error.status === 403 &&
                error.code === "TASK_OWNER_REQUIRED"
        );
    }

    assert.equal(
        (await readTaskEvents(task.id)).length,
        2
    );
});

test("Admin tasks: transfer and participant lifecycle", async () => {
    const service = createTaskService();

    const adminA = await createTaskTestUser();
    const adminB = await createTaskTestUser();
    const adminC = await createTaskTestUser();

    const { task } = await service.ensureAdminTask(
        taskPayload()
    );

    let current = (
        await taskAction(
            service, task, adminA, "claim"
        )
    ).task;

    current = (
        await taskAction(
            service,
            current,
            adminA,
            "add_participant",
            { targetAdminId: adminB }
        )
    ).task;

    current = (
        await taskAction(
            service,
            current,
            adminA,
            "add_participant",
            { targetAdminId: adminC }
        )
    ).task;

    const duplicate = await taskAction(
        service,
        current,
        adminA,
        "add_participant",
        { targetAdminId: adminC }
    );

    assert.equal(duplicate.changed, false);

    current = (
        await taskAction(
            service,
            current,
            adminA,
            "transfer",
            { targetAdminId: adminB }
        )
    ).task;

    assert.equal(current.owner_admin_id, adminB);

    const participants = await select(`
        SELECT admin_id
        FROM admin_task_participants
        WHERE task_id = :id
    `, { id: task.id });

    assert.deepEqual(
        participants.map(row => row.admin_id),
        [adminC]
    );

    await assert.rejects(
        () => taskAction(
            service,
            current,
            adminA,
            "release"
        ),
        error => error.status === 403
    );

    current = (
        await taskAction(
            service,
            current,
            adminB,
            "remove_participant",
            { targetAdminId: adminC }
        )
    ).task;

    assert.equal(
        (await select(`
            SELECT admin_id
            FROM admin_task_participants
            WHERE task_id = :id
        `, { id: task.id })).length,
        0
    );

    const events = await readTaskEvents(task.id);

    assert.deepEqual(
        events.map(event => event.event_type),
        [
            "created",
            "claimed",
            "participant_added",
            "participant_added",
            "transferred",
            "participant_removed",
        ]
    );

    const transfer = events.find(
        event => event.event_type === "transferred"
    );

    assert.equal(
        transfer.previous_owner_admin_id,
        adminA
    );

    assert.equal(
        transfer.next_owner_admin_id,
        adminB
    );
});

test("Admin tasks: release returns task to shared queue", async () => {
    const service = createTaskService();

    const adminA = await createTaskTestUser();
    const adminB = await createTaskTestUser();

    const { task } = await service.ensureAdminTask(
        taskPayload()
    );

    const claimed = await taskAction(
        service, task, adminA, "claim"
    );

    const joined = await taskAction(
        service,
        claimed.task,
        adminA,
        "add_participant",
        { targetAdminId: adminB }
    );

    const released = await taskAction(
        service,
        joined.task,
        adminA,
        "release"
    );

    assert.equal(released.task.status, "open");
    assert.equal(released.task.owner_admin_id, null);
    assert.equal(released.task.claimed_at, null);

    const participants = await select(`
        SELECT admin_id
        FROM admin_task_participants
        WHERE task_id = :id
    `, { id: task.id });

    assert.equal(participants.length, 0);

    const reassigned = await taskAction(
        service,
        released.task,
        adminB,
        "claim"
    );

    assert.equal(
        reassigned.task.owner_admin_id,
        adminB
    );
});

test("Admin tasks: stale version cannot overwrite new state", async () => {
    const service = createTaskService();

    const owner = await createTaskTestUser();
    const participant = await createTaskTestUser();

    const { task } = await service.ensureAdminTask(
        taskPayload()
    );

    const claimed = await taskAction(
        service, task, owner, "claim"
    );

    await taskAction(
        service,
        claimed.task,
        owner,
        "add_participant",
        { targetAdminId: participant }
    );

    await assert.rejects(
        () => taskAction(
            service,
            claimed.task,
            owner,
            "release"
        ),
        error =>
            error.status === 409 &&
            error.code === "TASK_VERSION_CONFLICT"
    );

    const events = await readTaskEvents(task.id);

    assert.equal(
        events.at(-1).event_type,
        "participant_added"
    );
});

test("Admin tasks: unauthorized and inactive administrators are rejected", async () => {
    const service = createTaskService();

    const owner = await createTaskTestUser();
    const regular = await createTaskTestUser("user");
    const banned = await createTaskTestUser("banned");
    const inactive = await createTaskTestUser();

    await execute(`
        UPDATE users
        SET account_deletion_state = 'deleting'
        WHERE id = :id
    `, { id: inactive });

    const { task } = await service.ensureAdminTask(
        taskPayload()
    );

    for (const actor of [
        regular,
        banned,
        inactive,
    ]) {
        await assert.rejects(
            () => taskAction(
                service, task, actor, "claim"
            ),
            error => error.status === 403
        );
    }

    const claimed = await taskAction(
        service, task, owner, "claim"
    );

    for (const target of [
        regular,
        banned,
        inactive,
    ]) {
        await assert.rejects(
            () => taskAction(
                service,
                claimed.task,
                owner,
                "transfer",
                { targetAdminId: target }
            ),
            error => error.status === 403
        );
    }

    assert.equal(
        (await readTaskEvents(task.id)).length,
        2
    );
});

test("Admin tasks: rollback removes task and its history", async () => {
    const service = createTaskService();

    const payload = taskPayload();

    let taskId;

    await assert.rejects(
        () => sequelize.transaction(
            async transaction => {
                const result =
                    await service.ensureAdminTask({
                        ...payload,
                        transaction,
                    });

                taskId = result.task.id;

                throw new Error(
                    "INTENTIONAL_TASK_ROLLBACK"
                );
            }
        ),
        /INTENTIONAL_TASK_ROLLBACK/
    );

    assert.ok(taskId);

    const rows = await select(`
        SELECT id
        FROM admin_tasks
        WHERE id = :id
    `, { id: taskId });

    assert.equal(rows.length, 0);

    assert.equal(
        (await readTaskEvents(taskId)).length,
        0
    );
});
test("Verification notifications create linked tasks", async () => {
    const cases = [
        {
            kind: "identity",
            resourceType: "identity_verification",
            resourceId: "970001",
        },
        {
            kind: "benefits",
            resourceType: "benefit_verification",
            resourceId: "970001",
        },
    ];

    const taskIds = [];

    for (const item of cases) {
        const eventKey =
            `verification:${item.kind}:${item.resourceId}`;

        const result = await persistAdminNotification({
            topic: "verification",
            title: "Synthetic verification application",
            message: "Synthetic test only",
            buttonUrl: `/${item.kind}`,
            eventKey,
        });

        const [row] = await select(`
            SELECT
                CAST(t.id AS CHAR) AS task_id,
                t.task_type,
                t.resource_type,
                t.resource_id,
                t.status,
                t.owner_admin_id
            FROM admin_notifications n
            JOIN admin_tasks t ON t.id = n.task_id
            WHERE n.id = :id
        `, {
            id: result.notificationId,
        });

        assert.ok(row);
        assert.equal(row.task_type, item.kind);
        assert.equal(row.resource_type, item.resourceType);
        assert.equal(row.resource_id, item.resourceId);
        assert.equal(row.status, "open");
        assert.equal(row.owner_admin_id, null);

        taskIds.push(row.task_id);

        const events = await readTaskEvents(row.task_id);

        assert.equal(events.length, 1);
        assert.equal(events[0].event_type, "created");

        await assert.rejects(
            () => persistAdminNotification({
                topic: "verification",
                title: "Synthetic repeated application",
                message: "Synthetic test only",
                buttonUrl: `/${item.kind}`,
                eventKey,
            }),
            error =>
                error?.original?.code === "ER_DUP_ENTRY" ||
                error?.parent?.code === "ER_DUP_ENTRY"
        );

        assert.equal(
            (await readTaskEvents(row.task_id)).length,
            1
        );
    }

    assert.notEqual(taskIds[0], taskIds[1]);
});

test("Verification task and notification roll back together", async () => {
    const eventKey = "verification:identity:970002";

    let notificationId;
    let taskId;

    await assert.rejects(
        () => sequelize.transaction(
            async transaction => {
                const result =
                    await persistAdminNotification({
                        topic: "verification",
                        title: "Synthetic atomic task",
                        message: "Synthetic test only",
                        buttonUrl: "/identity",
                        eventKey,
                        transaction,
                    });

                notificationId = result.notificationId;

                const [row] = await sequelize.query(`
                    SELECT CAST(task_id AS CHAR) AS task_id
                    FROM admin_notifications
                    WHERE id = :id
                `, {
                    replacements: {
                        id: notificationId,
                    },
                    type: QueryTypes.SELECT,
                    transaction,
                });

                taskId = row.task_id;

                assert.ok(taskId);

                throw new Error(
                    "INTENTIONAL_LINKED_TASK_ROLLBACK"
                );
            }
        ),
        /INTENTIONAL_LINKED_TASK_ROLLBACK/
    );

    assert.ok(notificationId);
    assert.ok(taskId);

    const notifications = await select(`
        SELECT id
        FROM admin_notifications
        WHERE id = :id
    `, { id: notificationId });

    const tasks = await select(`
        SELECT id
        FROM admin_tasks
        WHERE id = :id
    `, { id: taskId });

    const deliveries = await select(`
        SELECT id
        FROM admin_notification_deliveries
        WHERE notification_id = :id
    `, { id: notificationId });

    assert.equal(notifications.length, 0);
    assert.equal(tasks.length, 0);
    assert.equal(deliveries.length, 0);

    assert.equal(
        (await readTaskEvents(taskId)).length,
        0
    );
});

test("Informational notification does not create task", async () => {
    const result = await persistAdminNotification({
        topic: "system",
        title: "Synthetic informational message",
        message: "No administrator action required",
        buttonUrl: "/dashboard",
    });

    const [row] = await select(`
        SELECT task_id
        FROM admin_notifications
        WHERE id = :id
    `, {
        id: result.notificationId,
    });

    assert.ok(row);
    assert.equal(row.task_id, null);
});

test("Support notifications share one active task", async () => {
    const service = createTaskService();

    const owner = await createTaskTestUser();
    const customer = await createTaskTestUser("user");

    const payload = {
        topic: "support",
        title: "Synthetic support notification",
        message: "Synthetic support message",
        buttonUrl: "/support",
        taskResource: {
            kind: "support_conversation",
            id: String(customer),
        },
    };

    async function readLinkedTask(notificationId) {
        const [row] = await select(`
            SELECT
                CAST(t.id AS CHAR) AS id,
                CAST(t.version AS CHAR) AS version,
                t.task_type,
                t.resource_type,
                t.resource_id,
                t.status,
                t.owner_admin_id
            FROM admin_notifications n
            JOIN admin_tasks t ON t.id = n.task_id
            WHERE n.id = :id
        `, { id: notificationId });

        assert.ok(row);
        return row;
    }

    const first = await persistAdminNotification(
        payload
    );

    const task = await readLinkedTask(
        first.notificationId
    );

    assert.equal(task.task_type, "support");

    assert.equal(
        task.resource_type,
        "support_conversation"
    );

    assert.equal(
        task.resource_id,
        String(customer)
    );

    assert.equal(task.status, "open");

    const claimed = await taskAction(
        service,
        task,
        owner,
        "claim"
    );

    assert.equal(
        claimed.task.owner_admin_id,
        owner
    );

    // A suggestion and an ordinary message belong
    // to the same conversation and active task.

    const repeated = await Promise.all([
        persistAdminNotification(payload),
        persistAdminNotification({
            ...payload,
            topic: "ideas",
            title: "Synthetic platform suggestion",
        }),
    ]);

    for (const notification of repeated) {
        const linked = await readLinkedTask(
            notification.notificationId
        );

        assert.equal(linked.id, task.id);
        assert.equal(linked.status, "in_progress");
        assert.equal(linked.owner_admin_id, owner);
    }

    const current = await readLinkedTask(
        repeated[0].notificationId
    );

    const completed = await taskAction(
        service,
        current,
        owner,
        "complete",
        {
            resolution: "Synthetic conversation resolved",
        }
    );

    assert.equal(
        completed.task.status,
        "completed"
    );

    const next = await persistAdminNotification(
        payload
    );

    const reopened = await readLinkedTask(
        next.notificationId
    );

    assert.notEqual(reopened.id, task.id);
    assert.equal(reopened.status, "open");
    assert.equal(reopened.owner_admin_id, null);

    const historical = await readLinkedTask(
        first.notificationId
    );

    assert.equal(historical.id, task.id);
    assert.equal(historical.status, "completed");
});

test("Support tasks isolate different conversations", async () => {
    const customerA =
        await createTaskTestUser("user");

    const customerB =
        await createTaskTestUser("user");

    const notifications = await Promise.all(
        [customerA, customerB].map(
            customer => persistAdminNotification({
                topic: "support",
                title: "Synthetic support message",
                message: "Synthetic test only",
                buttonUrl: "/support",
                taskResource: {
                    kind: "support_conversation",
                    id: String(customer),
                },
            })
        )
    );

    const rows = await select(`
        SELECT
            CAST(n.task_id AS CHAR) AS task_id,
            t.resource_id
        FROM admin_notifications n
        JOIN admin_tasks t ON t.id = n.task_id
        WHERE n.id IN (:first, :second)
    `, {
        first: notifications[0].notificationId,
        second: notifications[1].notificationId,
    });

    assert.equal(rows.length, 2);

    assert.notEqual(
        rows[0].task_id,
        rows[1].task_id
    );

    assert.deepEqual(
        rows.map(row => row.resource_id).sort(),
        [
            String(customerA),
            String(customerB),
        ].sort()
    );
});

test("Invalid support task resources are rejected", async () => {
    const payload = {
        topic: "support",
        title: "Synthetic invalid task",
        message: "Synthetic test only",
        buttonUrl: "/support",
    };

    for (const taskResource of [
        {},
        { kind: "invalid", id: "101" },
        { kind: "support_conversation", id: "0" },
        { kind: "support_conversation", id: "-1" },
        { kind: "support_conversation", id: "abc" },
        { kind: "support_conversation", id: "2147483648" },
    ]) {
        await assert.rejects(
            () => persistAdminNotification({
                ...payload,
                taskResource,
            }),
            /INVALID_ADMIN_NOTIFICATION_TASK_RESOURCE/
        );
    }

    await assert.rejects(
        () => persistAdminNotification({
            ...payload,
            topic: "system",
            taskResource: {
                kind: "support_conversation",
                id: "101",
            },
        }),
        /INVALID_ADMIN_NOTIFICATION_TASK_RESOURCE/
    );
});

test("Administrative resources create independent tasks", async () => {
    const cases = [
        {
            topic: "vehicles",
            kind: "user_vehicle",
            taskType: "vehicle",
            target: "/users",
        },
        {
            topic: "disputes",
            kind: "dispute",
            taskType: "dispute",
            target: "/orders",
        },
        {
            topic: "account_deletion",
            kind: "account_deletion_request",
            taskType: "account_deletion",
            target: "/account-deletion",
        },
    ];

    const taskIds = [];

    for (const item of cases) {
        const payload = {
            topic: item.topic,
            title: "Synthetic administrative task",
            message: "Synthetic test only",
            buttonUrl: item.target,
            taskResource: {
                kind: item.kind,
                id: "960001",
            },
        };

        const first =
            await persistAdminNotification(payload);

        const second =
            await persistAdminNotification(payload);

        const rows = await select(`
            SELECT
                CAST(t.id AS CHAR) AS task_id,
                t.task_type,
                t.resource_type,
                t.resource_id,
                t.status
            FROM admin_notifications n
            JOIN admin_tasks t ON t.id = n.task_id
            WHERE n.id IN (:first, :second)
        `, {
            first: first.notificationId,
            second: second.notificationId,
        });

        assert.equal(rows.length, 2);

        assert.equal(
            rows[0].task_id,
            rows[1].task_id
        );

        for (const row of rows) {
            assert.equal(row.task_type, item.taskType);
            assert.equal(row.resource_type, item.kind);
            assert.equal(row.resource_id, "960001");
            assert.equal(row.status, "open");
        }

        taskIds.push(rows[0].task_id);
    }

    assert.equal(new Set(taskIds).size, 3);
});

test("Administrative task resource must match notification topic", async () => {
    for (const item of [
        {
            topic: "vehicles",
            kind: "dispute",
        },
        {
            topic: "disputes",
            kind: "user_vehicle",
        },
        {
            topic: "account_deletion",
            kind: "support_conversation",
        },
        {
            topic: "system",
            kind: "account_deletion_request",
        },
    ]) {
        await assert.rejects(
            () => persistAdminNotification({
                topic: item.topic,
                title: "Synthetic invalid resource",
                message: "Synthetic test only",
                taskResource: {
                    kind: item.kind,
                    id: "101",
                },
            }),
            /INVALID_ADMIN_NOTIFICATION_TASK_RESOURCE/
        );
    }
});

test("Account deletion task preserves large request identifiers", async () => {
    const resourceId = "9007199254740993";

    const result = await persistAdminNotification({
        topic: "account_deletion",
        title: "Synthetic deletion request",
        message: "Synthetic test only",
        buttonUrl: "/account-deletion",
        taskResource: {
            kind: "account_deletion_request",
            id: resourceId,
        },
    });

    const [row] = await select(`
        SELECT t.resource_id
        FROM admin_notifications n
        JOIN admin_tasks t ON t.id = n.task_id
        WHERE n.id = :id
    `, { id: result.notificationId });

    assert.equal(row.resource_id, resourceId);
});

test("Admin tasks: authenticated mutation requires session", async () => {
    const service = createTaskService();

    const actor = await createTaskTestUser();

    const { task } = await service.ensureAdminTask(
        taskPayload()
    );

    const options = {
        taskId: task.id,
        expectedVersion: task.version,
        adminId: actor,
        action: "claim",
    };

    await assert.rejects(
        () => service.mutateAuthenticatedAdminTask(
            options
        ),
        error =>
            error.status === 401 &&
            error.code === "ADMIN_SESSION_REQUIRED"
    );

    assert.equal(
        (await readTaskEvents(task.id)).length,
        1
    );
});

test("Admin tasks: another administrator session cannot claim task", async () => {
    const service = createTaskService();

    const actor = await createTaskTestUser();

    const { task } = await service.ensureAdminTask(
        taskPayload()
    );

    assert.notEqual(actor, adminId);

    await assert.rejects(
        () => service.mutateAuthenticatedAdminTask({
            taskId: task.id,
            expectedVersion: task.version,
            adminId: actor,
            sessionId: String(sessionId),
            action: "claim",
        }),
        error =>
            error.status === 401 &&
            error.code === "ADMIN_SESSION_INACTIVE"
    );

    const [current] = await select(`
        SELECT status, owner_admin_id
        FROM admin_tasks
        WHERE id = :id
    `, { id: task.id });

    assert.equal(current.status, "open");
    assert.equal(current.owner_admin_id, null);

    assert.equal(
        (await readTaskEvents(task.id)).length,
        1
    );
});

test("Admin tasks: valid session permits claim and revoked session denies it", async () => {
    const service = createTaskService();

    const [original] = await select(`
        SELECT
            revoked_at,
            expires_at,
            absolute_expires_at
        FROM auth_sessions
        WHERE id = :id
    `, { id: sessionId });

    assert.ok(original);

    const first = await service.ensureAdminTask(
        taskPayload()
    );

    const second = await service.ensureAdminTask(
        taskPayload()
    );

    function claim(task) {
        return service.mutateAuthenticatedAdminTask({
            taskId: task.id,
            expectedVersion: task.version,
            adminId,
            sessionId: String(sessionId),
            action: "claim",
        });
    }

    try {
        await execute(`
            UPDATE auth_sessions
            SET revoked_at = NULL,
                expires_at = DATE_ADD(
                    CURRENT_TIMESTAMP(3),
                    INTERVAL 1 DAY
                ),
                absolute_expires_at = DATE_ADD(
                    CURRENT_TIMESTAMP(3),
                    INTERVAL 2 DAY
                )
            WHERE id = :id
        `, { id: sessionId });

        const claimed = await claim(first.task);

        assert.equal(
            claimed.task.owner_admin_id,
            adminId
        );

        await execute(`
            UPDATE auth_sessions
            SET revoked_at = CURRENT_TIMESTAMP(3)
            WHERE id = :id
        `, { id: sessionId });

        await assert.rejects(
            () => claim(second.task),
            error =>
                error.status === 401 &&
                error.code === "ADMIN_SESSION_INACTIVE"
        );

        const [current] = await select(`
            SELECT status, owner_admin_id
            FROM admin_tasks
            WHERE id = :id
        `, { id: second.task.id });

        assert.equal(current.status, "open");
        assert.equal(current.owner_admin_id, null);

    } finally {
        await execute(`
            UPDATE auth_sessions
            SET revoked_at = :revoked_at,
                expires_at = :expires_at,
                absolute_expires_at = :absolute_expires_at
            WHERE id = :id
        `, {
            id: sessionId,
            ...original,
        });
    }
});

test("Admin tasks: external transaction rolls back ownership and history", async () => {
    const service = createTaskService();

    const actor = await createTaskTestUser();

    const { task } = await service.ensureAdminTask(
        taskPayload()
    );

    await assert.rejects(
        () => sequelize.transaction(
            async transaction => {
                const result =
                    await service.mutateAdminTask({
                        taskId: task.id,
                        expectedVersion: task.version,
                        adminId: actor,
                        action: "claim",
                        transaction,
                    });

                assert.equal(
                    result.task.owner_admin_id,
                    actor
                );

                throw new Error(
                    "INTENTIONAL_CLAIM_ROLLBACK"
                );
            }
        ),
        /INTENTIONAL_CLAIM_ROLLBACK/
    );

    const [current] = await select(`
        SELECT
            status,
            owner_admin_id,
            CAST(version AS CHAR) AS version
        FROM admin_tasks
        WHERE id = :id
    `, { id: task.id });

    assert.equal(current.status, "open");
    assert.equal(current.owner_admin_id, null);
    assert.equal(current.version, task.version);

    assert.equal(
        (await readTaskEvents(task.id)).length,
        1
    );
});

test("Task push: recipients follow ownership", async () => {
    const service = createTaskService();

    const customer = await createTaskTestUser("user");
    const anotherAdmin = await createTaskTestUser();

    const [originalSession] = await select(`
        SELECT
            revoked_at,
            expires_at,
            absolute_expires_at
        FROM auth_sessions
        WHERE id = :id
    `, { id: sessionId });

    const [originalToken] = await select(`
        SELECT is_active
        FROM admin_push_tokens
        WHERE id = :id
    `, { id: tokenId });

    assert.ok(originalSession);
    assert.ok(originalToken);

    const payload = {
        topic: "support",
        title: "Synthetic task delivery",
        message: "Synthetic test only",
        buttonUrl: "/support",
        taskResource: {
            kind: "support_conversation",
            id: String(customer),
        },
    };

    async function readLinkedTask(notificationId) {
        const [row] = await select(`
            SELECT
                CAST(t.id AS CHAR) AS id,
                CAST(t.version AS CHAR) AS version,
                t.status,
                t.owner_admin_id
            FROM admin_notifications n
            JOIN admin_tasks t ON t.id = n.task_id
            WHERE n.id = :id
        `, { id: notificationId });

        assert.ok(row);
        return row;
    }

    try {
        await execute(`
            UPDATE auth_sessions
            SET revoked_at = NULL,
                expires_at = DATE_ADD(
                    CURRENT_TIMESTAMP(3),
                    INTERVAL 1 DAY
                ),
                absolute_expires_at = DATE_ADD(
                    CURRENT_TIMESTAMP(3),
                    INTERVAL 2 DAY
                )
            WHERE id = :id
        `, { id: sessionId });

        await execute(`
            UPDATE admin_push_tokens
            SET is_active = 1
            WHERE id = :id
        `, { id: tokenId });

        // Free task reaches the active test device.

        const first =
            await persistAdminNotification(payload);

        const initialDelivery =
            await getDelivery(first.notificationId);

        assert.ok(initialDelivery);
        assert.equal(initialDelivery.status, "pending");

        let task = await readLinkedTask(
            first.notificationId
        );

        task = (
            await taskAction(
                service,
                task,
                anotherAdmin,
                "claim"
            )
        ).task;

        // Another administrator owns the task.
        // Our test device must not receive new deliveries.

        const repeated =
            await persistAdminNotification(payload);

        assert.equal(
            await getDelivery(repeated.notificationId),
            undefined
        );

        task = await readLinkedTask(
            repeated.notificationId
        );

        assert.equal(
            task.owner_admin_id,
            anotherAdmin
        );

        // Additional participant becomes a recipient.

        task = (
            await taskAction(
                service,
                task,
                anotherAdmin,
                "add_participant",
                { targetAdminId: adminId }
            )
        ).task;

        const participantNotice =
            await persistAdminNotification(payload);

        assert.ok(
            await getDelivery(
                participantNotice.notificationId
            )
        );

        task = await readLinkedTask(
            participantNotice.notificationId
        );

        // Removing the participant stops new pushes.

        task = (
            await taskAction(
                service,
                task,
                anotherAdmin,
                "remove_participant",
                { targetAdminId: adminId }
            )
        ).task;

        const removedNotice =
            await persistAdminNotification(payload);

        assert.equal(
            await getDelivery(
                removedNotice.notificationId
            ),
            undefined
        );

        // Transfer makes the device owner of the task.

        task = await readLinkedTask(
            removedNotice.notificationId
        );

        task = (
            await taskAction(
                service,
                task,
                anotherAdmin,
                "transfer",
                { targetAdminId: adminId }
            )
        ).task;

        const ownerNotice =
            await persistAdminNotification(payload);

        assert.ok(
            await getDelivery(ownerNotice.notificationId)
        );

        task = await readLinkedTask(
            ownerNotice.notificationId
        );

        // Release returns the task to the shared queue.

        task = (
            await taskAction(
                service,
                task,
                adminId,
                "release"
            )
        ).task;

        const releasedNotice =
            await persistAdminNotification(payload);

        assert.ok(
            await getDelivery(
                releasedNotice.notificationId
            )
        );

        task = await readLinkedTask(
            releasedNotice.notificationId
        );

        task = (
            await taskAction(
                service,
                task,
                anotherAdmin,
                "claim"
            )
        ).task;

        // Test the real delivery worker.
        // These are synthetic messages and mock Firebase.

        for (let i = 0; i < 10; i++) {
            await recoverAdminNotificationDeliveries();

            const delivery = await getDelivery(
                first.notificationId
            );

            if (delivery.status !== "pending") {
                break;
            }
        }

        const obsolete = await getDelivery(
            first.notificationId
        );

        assert.equal(obsolete.status, "cancelled");

        assert.ok(
            !sentMessages.some(
                message =>
                    message.data?.notificationId ===
                    first.notificationId
            )
        );

        // Completion also prevents queued old pushes.

        task = (
            await taskAction(
                service,
                task,
                anotherAdmin,
                "complete",
                { resolution: "Synthetic task resolved" }
            )
        ).task;

        assert.equal(task.status, "completed");

        for (let i = 0; i < 10; i++) {
            await recoverAdminNotificationDeliveries();

            const delivery = await getDelivery(
                releasedNotice.notificationId
            );

            if (delivery.status !== "pending") {
                break;
            }
        }

        assert.equal(
            (
                await getDelivery(
                    releasedNotice.notificationId
                )
            ).status,
            "cancelled"
        );

        // Ordinary system notifications remain independent.

        const informational =
            await persistAdminNotification({
                topic: "system",
                title: "Synthetic system notification",
                message: "Synthetic test only",
            });

        assert.ok(
            await getDelivery(
                informational.notificationId
            )
        );

    } finally {
        await execute(`
            UPDATE admin_push_tokens
            SET is_active = :is_active
            WHERE id = :id
        `, {
            id: tokenId,
            ...originalToken,
        });

        await execute(`
            UPDATE auth_sessions
            SET revoked_at = :revoked_at,
                expires_at = :expires_at,
                absolute_expires_at = :absolute_expires_at
            WHERE id = :id
        `, {
            id: sessionId,
            ...originalSession,
        });
    }
});

test("Admin tasks HTTP API: full workspace lifecycle", async () => {
    const express = require("express");
    const jwt = require("jsonwebtoken");
    const { once } = require("node:events");

    process.env.JWT_SECRET =
        crypto.randomBytes(32).toString("hex");

    const original = (
        await select(`
            SELECT
                revoked_at,
                expires_at,
                absolute_expires_at
            FROM auth_sessions
            WHERE id = :id
        `, { id: sessionId })
    )[0];

    assert.ok(original);

    const otherAdmin = await createTaskTestUser();
    const customer = await createTaskTestUser("user");

    const service = createTaskService();

    const { task } = await service.ensureAdminTask({
        taskType: "support",
        resourceType: "support_conversation",
        resourceId: String(customer),
        title: "Synthetic workspace HTTP test",
    });

    const app = express();

    app.use(express.json());
    app.use(
        "/tasks",
        require("../../routes/adminTasks")
    );

    const server = app.listen(0, "127.0.0.1");

    await once(server, "listening");

    const base =
        `http://127.0.0.1:${server.address().port}/tasks`;

    const token = jwt.sign({
        id: adminId,
        role: "admin",
        scope: "admin",
        sid: String(sessionId),
    }, process.env.JWT_SECRET, {
        expiresIn: "5m",
    });

    async function request(
        endpoint,
        method = "GET",
        body,
        authorized = true
    ) {
        const response = await fetch(
            base + endpoint,
            {
                method,
                headers: {
                    "Content-Type": "application/json",
                    ...(authorized ? {
                        Authorization: `Bearer ${token}`,
                    } : {}),
                },
                ...(body !== undefined ? {
                    body: JSON.stringify(body),
                } : {}),
            }
        );

        return {
            status: response.status,
            data: await response.json(),
        };
    }

    async function action(
        current,
        name,
        extra = {}
    ) {
        return request(
            `/${current.id}/action`,
            "POST",
            {
                action: name,
                expectedVersion: current.version,
                ...extra,
            }
        );
    }

    try {
        await execute(`
            UPDATE auth_sessions
            SET revoked_at = NULL,
                expires_at = DATE_ADD(
                    CURRENT_TIMESTAMP(3),
                    INTERVAL 1 DAY
                ),
                absolute_expires_at = DATE_ADD(
                    CURRENT_TIMESTAMP(3),
                    INTERVAL 2 DAY
                )
            WHERE id = :id
        `, { id: sessionId });

        let result = await request(
            "/", "GET", undefined, false
        );

        assert.equal(result.status, 401);

        for (const endpoint of [
            "/?scope=invalid",
            "/?limit=101",
            "/?before=invalid",
            "/invalid",
        ]) {
            result = await request(endpoint);
            assert.equal(result.status, 400);
        }

        result = await request("/summary");
        assert.equal(result.status, 200);

        const initial = result.data.summary;

        result = await request(
            "/?scope=available&limit=100"
        );

        assert.equal(result.status, 200);

        assert.ok(
            result.data.tasks.some(
                item => item.id === task.id
            )
        );

        result = await request("/administrators");

        assert.equal(result.status, 200);

        assert.ok(
            result.data.administrators.some(
                item => item.id === otherAdmin
            )
        );

        assert.ok(
            !result.data.administrators.some(
                item => item.id === customer
            )
        );

        result = await request(`/${task.id}`);

        assert.equal(result.status, 200);
        assert.equal(result.data.task.status, "open");
        assert.equal(result.data.events.length, 1);

        result = await action(task, "claim");

        assert.equal(result.status, 200);

        let current = result.data.task;

        assert.equal(current.owner_admin_id, adminId);
        assert.equal(current.status, "in_progress");

        result = await request("/summary");

        assert.equal(
            result.data.summary.available,
            initial.available - 1
        );

        assert.equal(
            result.data.summary.mine,
            initial.mine + 1
        );

        result = await request(
            "/?scope=mine&limit=100"
        );

        assert.ok(
            result.data.tasks.some(
                item => item.id === task.id
            )
        );

        result = await action(task, "release");

        assert.equal(
            result.status,
            409,
            "Stale version must be rejected"
        );

        result = await action(
            current,
            "add_participant",
            { targetAdminId: otherAdmin }
        );

        assert.equal(result.status, 200);
        current = result.data.task;

        result = await request(`/${task.id}`);

        assert.ok(
            result.data.participants.some(
                item => item.admin_id === otherAdmin
            )
        );

        result = await action(
            current,
            "remove_participant",
            { targetAdminId: otherAdmin }
        );

        assert.equal(result.status, 200);
        current = result.data.task;

        result = await action(
            current,
            "transfer",
            { targetAdminId: otherAdmin }
        );

        assert.equal(result.status, 200);
        current = result.data.task;

        assert.equal(
            current.owner_admin_id,
            otherAdmin
        );

        result = await action(
            current,
            "complete",
            { resolution: "Unauthorized completion" }
        );

        assert.equal(result.status, 403);

        // Transfer back through the trusted test service.

        current = (
            await taskAction(
                service,
                current,
                otherAdmin,
                "transfer",
                { targetAdminId: adminId }
            )
        ).task;

        result = await action(current, "release");

        assert.equal(result.status, 200);
        current = result.data.task;

        assert.equal(current.status, "open");
        assert.equal(current.owner_admin_id, null);

        result = await action(current, "claim");

        assert.equal(result.status, 200);
        current = result.data.task;

        result = await action(
            current,
            "complete",
            { resolution: "Synthetic issue resolved" }
        );

        assert.equal(result.status, 200);

        assert.equal(
            result.data.task.status,
            "completed"
        );

        result = await request(`/${task.id}`);

        assert.equal(result.status, 200);

        assert.equal(
            result.data.events[0].event_type,
            "completed"
        );

        assert.equal(
            result.data.task.resolution,
            "Synthetic issue resolved"
        );

        result = await request(
            "/?scope=completed&limit=100"
        );

        assert.ok(
            result.data.tasks.some(
                item => item.id === task.id
            )
        );

        // Real middleware must reject revoked sessions.

        await execute(`
            UPDATE auth_sessions
            SET revoked_at = CURRENT_TIMESTAMP(3)
            WHERE id = :id
        `, { id: sessionId });

        result = await request("/summary");
        assert.equal(result.status, 401);

        console.log(
            "OK: workspace HTTP lifecycle verified"
        );

    } finally {
        server.closeAllConnections?.();

        await new Promise(resolve =>
            server.close(resolve)
        );

        await execute(`
            UPDATE auth_sessions
            SET revoked_at = :revoked_at,
                expires_at = :expires_at,
                absolute_expires_at = :absolute_expires_at
            WHERE id = :id
        `, {
            id: sessionId,
            ...original,
        });
    }
});

test("Admin resource recovery: preserve legacy owners without duplicates", async () => {
    await verifyTestDatabase();

    const existing = await select(`
        SELECT TABLE_NAME AS name
        FROM information_schema.TABLES
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME IN (
              'disputes',
              'account_deletion_requests'
          )
    `);

    assert.equal(
        existing.length,
        0,
        "Unexpected preexisting resource fixtures"
    );

    const columns = await select(`
        SELECT COLUMN_NAME
        FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = 'users'
          AND COLUMN_NAME = 'vehicle_verification_status'
    `);

    assert.equal(columns.length, 0);

    let vehicleColumnCreated = false;
    let disputesCreated = false;
    let deletionCreated = false;

    try {
        await execute(`
            ALTER TABLE users
            ADD COLUMN vehicle_verification_status
                VARCHAR(20) NOT NULL DEFAULT 'none'
        `);

        vehicleColumnCreated = true;

        await execute(`
            CREATE TABLE disputes (
                id INT NOT NULL PRIMARY KEY,
                status VARCHAR(32) NOT NULL,
                takenByAdminId INT NULL
            ) ENGINE=InnoDB
        `);

        disputesCreated = true;

        await execute(`
            CREATE TABLE account_deletion_requests (
                id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
                status VARCHAR(32) NOT NULL,
                processing_admin_id INT NULL
            ) ENGINE=InnoDB
        `);

        deletionCreated = true;

        const owner = await createTaskTestUser();
        const vehicle = await createTaskTestUser("user");

        await execute(`
            UPDATE users
            SET vehicle_verification_status = 'pending'
            WHERE id = :id
        `, { id: vehicle });

        await execute(`
            INSERT INTO disputes (
                id, status, takenByAdminId
            )
            VALUES
                (900001, 'open', NULL),
                (900002, 'in_review', :owner),
                (900003, 'resolved', NULL)
        `, { owner });

        await execute(`
            INSERT INTO account_deletion_requests (
                id, status, processing_admin_id
            )
            VALUES
                (900001, 'requested', NULL),
                (900002, 'processing', :owner),
                (900003, 'completed', NULL)
        `, { owner });

        const service = createTaskService();

        const {
            loadIsolatedService,
        } = require("../helpers/loadIsolatedService");

        const recovery = loadIsolatedService(
            "adminResourceTaskRecovery.js",
            {
                sequelize: { QueryTypes },

                "../models": { sequelize },

                "./adminTaskService": service,

                "./adminNotificationService": {
                    async sendAdminNotification(payload) {
                        const result =
                            await persistAdminNotification(
                                payload
                            );

                        return {
                            success: true,
                            ...result,
                        };
                    },
                },
            }
        );

        const first =
            await recovery.recoverAdminResourceTasks();

        assert.equal(first.recovered, 5);

        const rows = await select(`
            SELECT
                CAST(id AS CHAR) AS id,
                task_type,
                resource_id,
                status,
                owner_admin_id
            FROM admin_tasks
            WHERE
                (
                    task_type = 'vehicle'
                    AND resource_id = :vehicle
                )
                OR (
                    task_type IN (
                        'dispute',
                        'account_deletion'
                    )
                    AND resource_id IN (
                        '900001',
                        '900002',
                        '900003'
                    )
                )
        `, {
            vehicle: String(vehicle),
        });

        assert.equal(rows.length, 5);

        const assigned = rows.filter(
            row => row.status === "in_progress"
        );

        assert.equal(assigned.length, 2);

        for (const task of assigned) {
            assert.equal(task.owner_admin_id, owner);

            const events = await readTaskEvents(task.id);

            assert.equal(
                events.at(-1).event_type,
                "claimed"
            );

            const [notifications] = await select(`
                SELECT COUNT(*) AS count
                FROM admin_notifications
                WHERE task_id = :id
            `, { id: task.id });

            assert.equal(
                Number(notifications.count),
                0
            );
        }

        const available = rows.filter(
            row => row.status === "open"
        );

        assert.equal(available.length, 3);

        for (const task of available) {
            assert.equal(task.owner_admin_id, null);

            const [notifications] = await select(`
                SELECT COUNT(*) AS count
                FROM admin_notifications
                WHERE task_id = :id
            `, { id: task.id });

            assert.equal(
                Number(notifications.count),
                1
            );
        }

        const repeated =
            await recovery.recoverAdminResourceTasks();

        assert.equal(repeated.recovered, 0);

    } finally {
        await verifyTestDatabase();

        if (deletionCreated) {
            await execute(
                "DROP TABLE account_deletion_requests"
            );
        }

        if (disputesCreated) {
            await execute(
                "DROP TABLE disputes"
            );
        }

        if (vehicleColumnCreated) {
            await execute(`
                ALTER TABLE users
                DROP COLUMN vehicle_verification_status
            `);
        }
    }
});


test("Support recovery: unanswered conversations without duplicates", async () => {
    await verifyTestDatabase();

    const existing = await select(`
        SELECT TABLE_NAME AS name
        FROM information_schema.TABLES
        WHERE TABLE_SCHEMA = DATABASE()
          AND LOWER(TABLE_NAME) = 'supportmessages_recovery_test'
    `);

    assert.equal(
        existing.length,
        0,
        "Unexpected preexisting support fixture"
    );

    let tableCreated = false;

    try {
        await execute(`
            CREATE TABLE SupportMessages_recovery_test (
                id INT NOT NULL AUTO_INCREMENT,
                userId INT NOT NULL,
                senderId INT NOT NULL,
                senderRole ENUM('user','admin','system')
                    NOT NULL,
                text TEXT NULL,
                createdAt DATETIME(3) NOT NULL
                    DEFAULT CURRENT_TIMESTAMP(3),
                PRIMARY KEY (id),
                INDEX idx_support_user_role (
                    userId, senderRole, id
                )
            ) ENGINE=InnoDB
        `);

        tableCreated = true;

        const owner = await createTaskTestUser();
        const unanswered = await createTaskTestUser("user");
        const answered = await createTaskTestUser("user");
        const completed = await createTaskTestUser("user");
        const active = await createTaskTestUser("user");
        const deleted = await createTaskTestUser("user");
        const reopened = await createTaskTestUser("user");

        await execute(`
            UPDATE users
            SET account_deletion_state = 'deleted'
            WHERE id = :id
        `, { id: deleted });

        async function addMessage(
            userId,
            senderId = userId,
            senderRole = "user",
            recent = false
        ) {
            await execute(`
                INSERT INTO SupportMessages_recovery_test (
                    userId,
                    senderId,
                    senderRole,
                    text,
                    createdAt
                )
                VALUES (
                    :userId,
                    :senderId,
                    :senderRole,
                    'Synthetic support message',
                    CASE
                        WHEN :recent = 1
                            THEN CURRENT_TIMESTAMP(3)
                        ELSE '2025-01-01 10:00:00.000'
                    END
                )
            `, {
                userId,
                senderId,
                senderRole,
                recent: recent ? 1 : 0,
            });
        }

        for (const id of [
            unanswered,
            answered,
            completed,
            active,
            deleted,
            reopened,
        ]) {
            await addMessage(id);
        }

        await addMessage(
            answered,
            owner,
            "admin"
        );

        const service = createTaskService();

        async function createSupportTask(userId) {
            const result = await service.ensureAdminTask(
                taskPayload({
                    resourceId: String(userId),
                })
            );

            return result.task;
        }

        async function completeSupportTask(userId) {
            const task = await createSupportTask(userId);

            const claimed = await taskAction(
                service,
                task,
                owner,
                "claim"
            );

            await taskAction(
                service,
                claimed.task,
                owner,
                "complete",
                { resolution: "Synthetic resolved case" }
            );
        }

        await createSupportTask(active);

        await completeSupportTask(completed);
        await completeSupportTask(reopened);

        // A later message must create new work,
        // even if the previous task was completed.

        await execute(`
            UPDATE admin_tasks
            SET completed_at = '2025-01-02 10:00:00.000'
            WHERE task_type = 'support'
              AND resource_id = :id
              AND status = 'completed'
        `, {
            id: String(reopened),
        });

        await addMessage(
            reopened,
            reopened,
            "user",
            true
        );

        const {
            loadIsolatedService,
        } = require("../helpers/loadIsolatedService");

        function createRecovery() {
            return loadIsolatedService(
                "adminSupportTaskRecovery.js",
                {
                    sequelize: { QueryTypes },

                    "../models": {
                        sequelize: {
                            transaction: callback =>
                                sequelize.transaction(callback),

                            query(sql, options) {
                                return sequelize.query(
                                    sql.replace(
                                        /\bSupportMessages\b/g,
                                        "SupportMessages_recovery_test"
                                    ),
                                    options
                                );
                            },
                        },
                    },

                    "./adminNotificationService": {
                        async sendAdminNotification(payload) {
                            const result =
                                await persistAdminNotification(
                                    payload
                                );

                            return {
                                success: true,
                                ...result,
                            };
                        },
                    },
                }
            );
        }

        const recoveryA = createRecovery();
        const recoveryB = createRecovery();

        const results = await Promise.all([
            recoveryA.recoverAdminSupportTasks(),
            recoveryB.recoverAdminSupportTasks(),
        ]);

        assert.equal(
            results.reduce(
                (sum, result) =>
                    sum + result.recovered,
                0
            ),
            2
        );

        assert.equal(
            results.reduce(
                (sum, result) =>
                    sum + (result.failed || 0),
                0
            ),
            0
        );

        for (const id of [unanswered, reopened]) {
            const rows = await select(`
                SELECT id, status
                FROM admin_tasks
                WHERE active_resource_key =
                    CONCAT(
                        'support:support_conversation:',
                        :id
                    )
            `, { id: String(id) });

            assert.equal(rows.length, 1);
            assert.equal(rows[0].status, "open");

            const [count] = await select(`
                SELECT COUNT(*) AS count
                FROM admin_notifications
                WHERE task_id = :id
            `, { id: rows[0].id });

            assert.equal(Number(count.count), 1);
        }

        for (const id of [
            answered,
            completed,
            deleted,
        ]) {
            const rows = await select(`
                SELECT id
                FROM admin_tasks
                WHERE active_resource_key =
                    CONCAT(
                        'support:support_conversation:',
                        :id
                    )
            `, { id: String(id) });

            assert.equal(rows.length, 0);
        }

        const [activeTask] = await select(`
            SELECT id
            FROM admin_tasks
            WHERE active_resource_key =
                CONCAT(
                    'support:support_conversation:',
                    :id
                )
        `, { id: String(active) });

        assert.ok(activeTask);

        const repeated =
            await recoveryA.recoverAdminSupportTasks();

        assert.equal(repeated.recovered, 0);
        assert.equal(repeated.failed, 0);

    } finally {
        await verifyTestDatabase();

        if (tableCreated) {
            await execute(
                "DROP TABLE SupportMessages_recovery_test"
            );
        }
    }
});
