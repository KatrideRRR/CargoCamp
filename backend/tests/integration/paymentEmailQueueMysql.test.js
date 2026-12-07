"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const mysql = require("mysql2/promise");

const {
    createPaymentEmailStore,
} = require("../../services/paymentEmailQueue");

test("Payment email queue: confirmed payments and deduplication", async () => {
    const db = await mysql.createConnection({
        host: "127.0.0.1",
        port: 13316,
        user: "cc_chat_test",
        password: "cc_chat_test_local_only",
        database: "cc_chat_test_only",
        namedPlaceholders: true,
    });

    const names = [
        "schema_migrations",
        "payment_receipts",
        "premium_payment_intents",
        "debt_payment_intents",
        "commission_charge_attempts",
        "promotion_payment_intents",
        "orders",
        "payment_email_notifications",
    ];

    const prefix = "cc_email_test_";

    const created = [];

    function rewrite(sql) {
        return sql.replace(
            new RegExp(
                "\\b(" + names.join("|") + ")\\b",
                "g"
            ),
            name => prefix + name
        );
    }

    async function create(name, definition) {
        await db.query(
            rewrite(`CREATE TABLE ${name} (${definition})`)
        );

        created.push(prefix + name);
    }

    async function query(sql, values = {}) {
        const [result] = await db.query(
            rewrite(sql),
            values
        );

        return result;
    }

    try {
        const [[identity]] = await db.query(`
            SELECT
                @@hostname AS hostname,
                DATABASE() AS db,
                CURRENT_USER() AS account
        `);

        assert.equal(
            identity.hostname,
            "cc-chat-mysql-test"
        );

        assert.equal(identity.db, "cc_chat_test_only");
        assert.match(identity.account, /^cc_chat_test@/);

        for (const name of names) {
            const [rows] = await db.query(
                `SELECT TABLE_NAME
                 FROM information_schema.TABLES
                 WHERE TABLE_SCHEMA = DATABASE()
                   AND TABLE_NAME = ?`,
                [prefix + name]
            );

            assert.equal(rows.length, 0);
        }

        await create("schema_migrations", `
            migration VARCHAR(255) PRIMARY KEY,
            applied_at DATETIME(3)
        `);

        await create("payment_receipts", `
            id INT AUTO_INCREMENT PRIMARY KEY,
            provider VARCHAR(16),
            payment_id VARCHAR(128),
            user_id INT,
            purpose VARCHAR(16),
            amount_kopecks INT,
            processed_at DATETIME(3)
        `);

        const intentColumns = `
            id INT AUTO_INCREMENT PRIMARY KEY,
            provider VARCHAR(16),
            provider_payment_id VARCHAR(128),
            user_id INT,
            amount_kopecks INT,
            payment_mode VARCHAR(24),
            payment_status VARCHAR(24),
            created_at DATETIME(3)
        `;

        await create(
            "premium_payment_intents",
            intentColumns
        );

        await create(
            "debt_payment_intents",
            intentColumns
        );

        await create("commission_charge_attempts", `
            id INT AUTO_INCREMENT PRIMARY KEY,
            provider VARCHAR(16),
            provider_payment_id VARCHAR(128),
            user_id INT,
            amount_kopecks INT,
            status VARCHAR(24),
            created_at DATETIME(3)
        `);

        await create("promotion_payment_intents", `
            order_id INT PRIMARY KEY,
            user_id INT,
            provider VARCHAR(16),
            payment_id VARCHAR(128),
            payment_mode VARCHAR(24),
            amount_kopecks INT,
            created_at DATETIME(3)
        `);

        await create("orders", `
            id INT PRIMARY KEY,
            creatorId INT,
            promotionPaymentId VARCHAR(128),
            promotionPaymentProvider VARCHAR(16),
            promotionPaidAt DATETIME(3)
        `);

        // Создаём очередь непосредственно
        // из настоящей миграции проекта.
        const migration = fs.readFileSync(
            path.resolve(
                __dirname,
                "../../migrations/049_payment_email_notifications.sql"
            ),
            "utf8"
        );

        const queueDdl = migration.match(
            /CREATE TABLE payment_email_notifications\s*\([\s\S]+?;/
        );

        assert.ok(queueDdl);

        await db.query(rewrite(queueDdl[0]));

        created.push(
            prefix + "payment_email_notifications"
        );

        await query(`
            INSERT INTO schema_migrations VALUES
            (
                '049_payment_email_notifications.sql',
                '2026-01-02 00:00:00'
            )
        `);

        await query(`
            INSERT INTO payment_receipts (
                provider, payment_id, user_id,
                purpose, amount_kopecks, processed_at
            ) VALUES
            ('tbank','premium-ok',7,'premium',250000,'2026-01-03'),
            ('tbank','debt-ok',7,'debt',20000,'2026-01-03'),
            ('tbank','commission-ok',7,'debt',5000,'2026-01-03'),
            ('tbank','redirect',7,'premium',250000,'2026-01-03'),
            ('tbank','old',7,'premium',250000,'2026-01-01')
        `);

        await query(`
            INSERT INTO premium_payment_intents (
                provider, provider_payment_id,
                user_id, amount_kopecks,
                payment_mode, payment_status, created_at
            ) VALUES
            ('tbank','premium-ok',7,250000,'saved_card','succeeded','2026-01-03'),
            ('tbank','redirect',7,250000,'redirect','succeeded','2026-01-03'),
            ('tbank','old',7,250000,'saved_card','succeeded','2026-01-01')
        `);

        await query(`
            INSERT INTO debt_payment_intents (
                provider, provider_payment_id,
                user_id, amount_kopecks,
                payment_mode, payment_status, created_at
            ) VALUES
            ('tbank','debt-ok',7,20000,'saved_card','succeeded','2026-01-03'),
            ('tbank','pending',7,20000,'saved_card','pending','2026-01-03')
        `);

        await query(`
            INSERT INTO commission_charge_attempts (
                provider, provider_payment_id,
                user_id, amount_kopecks,
                status, created_at
            ) VALUES
            ('tbank','commission-ok',7,5000,'succeeded','2026-01-03')
        `);

        await query(`
            INSERT INTO promotion_payment_intents VALUES
            (101,7,'tbank','promo-ok','saved',5000,'2026-01-03'),
            (102,7,'tbank','promo-unpaid','saved',5000,'2026-01-03')
        `);

        await query(`
            INSERT INTO orders VALUES
            (101,7,'promo-ok','tbank','2026-01-03'),
            (102,7,'promo-unpaid','tbank',NULL)
        `);

        const store = createPaymentEmailStore({
            QueryTypes: {
                SELECT: "SELECT",
            },

            sequelize: {
                async query(sql, options = {}) {
                    return query(
                        sql,
                        options.replacements || {}
                    );
                },

                async transaction(callback) {
                    await db.beginTransaction();

                    try {
                        const result = await callback({});
                        await db.commit();
                        return result;
                    } catch (error) {
                        await db.rollback();
                        throw error;
                    }
                },
            },
        });

        await store.discover();
        await store.discover();

        const rows = await query(`
            SELECT payment_id, purpose
            FROM payment_email_notifications
            ORDER BY payment_id
        `);

        assert.deepEqual(rows.map(row => [
            row.payment_id,
            row.purpose,
        ]), [
            ["commission-ok", "commission"],
            ["debt-ok", "debt"],
            ["premium-ok", "premium"],
            ["promo-ok", "promotion"],
        ]);

        const pending = await store.listPending();
        assert.equal(pending.length, 4);

        const first = await store.claim(pending[0].id);

        assert.ok(first);

        assert.equal(
            await store.claim(first.id),
            null
        );

        await store.finish(first, {
            status: "sent",
        });

        await store.discover();

        const sent = await query(`
            SELECT COUNT(*) AS total
            FROM payment_email_notifications
            WHERE status = 'sent'
        `);

        assert.equal(Number(sent[0].total), 1);

        assert.equal(
            (await store.listPending()).length,
            3
        );

        const second = await store.claim(pending[1].id);

        await query(`
            UPDATE payment_email_notifications
            SET claimed_at = DATE_SUB(
                CURRENT_TIMESTAMP(3),
                INTERVAL 10 MINUTE
            )
            WHERE id = :id
        `, { id: second.id });

        await store.markStale();

        const stale = await query(`
            SELECT status
            FROM payment_email_notifications
            WHERE id = :id
        `, { id: second.id });

        assert.equal(stale[0].status, "unknown");

        assert.equal(
            await store.claim(second.id),
            null
        );

    } finally {
        for (const table of created.reverse()) {
            await db.query(
                `DROP TABLE IF EXISTS \`${table}\``
            );
        }

        await db.end();
    }
});
