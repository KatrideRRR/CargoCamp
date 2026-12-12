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

        result = await request("/read-all", "POST");

        assert.equal(result.status, 200);

        result = await request("/unread-count");

        assert.equal(result.data.unreadCount, 0);

        result = await request("/?unread=1");

        assert.equal(result.status, 200);
        assert.equal(result.data.notifications.length, 0);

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
