
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const mysql = require("mysql2/promise");

const { Sequelize, DataTypes } = require("sequelize");

const DB = Object.freeze({
    host: "127.0.0.1",
    port: 13316,
    user: "cc_chat_test",
    password: "cc_chat_test_local_only",
    database: "cc_chat_test_only",
    connectTimeout: 5000,
    multipleStatements: true,
});

const TABLES = Object.freeze({
    account_deletion_requests:
        "cc_stage3_account_deletion_requests",

    account_deletion_file_cleanup:
        "cc_stage3_account_deletion_file_cleanup",

    tbank_rejected_charge_recovery:
        "cc_stage3_rejected_charge_recovery",

    payment_notification_preferences:
        "cc_stage3_payment_notification_preferences",

    payment_email_notifications:
        "cc_stage3_payment_email_notifications",
    user_sbp_commission_consents:
        "cc_stage3_sbp_commission_consents",

    users: "cc_stage3_users",
    orders: "cc_stage3_orders",
    express_orders: "cc_stage3_express_orders",
    payment_receipts: "cc_stage3_payment_receipts",
    commission_charge_attempts:
        "cc_stage3_commission_charge_attempts",
    tbank_card_bind_attempts:
        "cc_stage3_tbank_card_bind_attempts",
    promotion_payment_intents:
        "cc_stage3_promotion_payment_intents",
    promotion_payment_retry_history:
        "cc_stage3_promotion_payment_retry_history",
    debt_payment_intents:
        "cc_stage3_debt_payment_intents",
    premium_payment_intents:
        "cc_stage3_premium_payment_intents",
    user_payment_methods:
        "cc_stage3_user_payment_methods",
    tbank_sbp_binding_intents:
        "cc_stage3_tbank_sbp_binding_intents",
});

const MIGRATIONS = [
    ["013_order_commission_guard.sql", 1],
    ["014_unified_payment_foundation.sql", 4],
    ["022_promotion_payment_intents.sql", 1],
    ["023_promotion_payment_retry_history.sql", 1],
    ["025_order_creator_social_benefit.sql", 2],
    ["030_debt_payment_intents.sql", 1],
    ["034_debt_hourly_request_consent.sql", 1],
    ["036_premium_payment_intents.sql", 1],
    ["041_user_payment_methods.sql", 2],
    ["042_premium_sbp_payment_modes.sql", 1],
    ["043_premium_sbp_charge_guard.sql", 1],
    ["044_debt_sbp_payment_modes.sql", 1],
    ["045_promotion_sbp_payment_modes.sql", 1],
    ["046_promotion_payment_attempt_identity.sql", 2],
    ["047_sbp_commission_consent.sql", 1],
    ["048_card_binding_consent_email.sql", 1],
    ["049_payment_email_notifications.sql", 2],
    ["050_rejected_card_charge_recovery.sql", 1],
    ["051_saved_card_removal_state.sql", 1],
    ["052_account_deletion_lifecycle.sql", 2],
    ["053_account_deletion_file_cleanup.sql", 1],
];

async function verifyDatabase(db) {
    const [[identity]] = await db.query(`
        SELECT
            @@hostname AS hostname,
            DATABASE() AS databaseName,
            CURRENT_USER() AS databaseUser
    `);

    assert.equal(
        identity.hostname,
        "cc-chat-mysql-test"
    );

    assert.equal(
        identity.databaseName,
        DB.database
    );

    assert.match(
        String(identity.databaseUser),
        /^cc_chat_test@/
    );
}

async function cleanTables(db) {
    // Только фиксированный список таблиц этапа №3.
    // Никаких DROP DATABASE или общих таблиц.
    for (const name of Object.values(TABLES).reverse()) {
        await db.query(
            `DROP TABLE IF EXISTS \`${name}\``
        );
    }
}

async function applyIsolatedMigration(db, file, expected) {
    const source = fs.readFileSync(
        path.resolve(
            __dirname,
            "../../migrations",
            file
        ),
        "utf8"
    );

    let replacements = 0;

    const sql = source.replace(
        /\b(ALTER TABLE|CREATE TABLE(?:\s+IF\s+NOT\s+EXISTS)?)\s+([A-Za-z_][A-Za-z0-9_]*)\b/g,
        (match, operation, name) => {
            const isolatedName = TABLES[name];

            if (!isolatedName) {
                throw new Error(
                    `Unexpected migration table: ${name}`
                );
            }

            replacements += 1;

            return `${operation} \`${isolatedName}\``;
        }
    );

    assert.equal(
        replacements,
        expected,
        `Unexpected SQL structure in ${file}`
    );

    await db.query(sql);
}

async function countRows(db, table, where, params = []) {
    const [[row]] = await db.execute(
        `SELECT COUNT(*) AS total FROM \`${table}\` WHERE ${where}`,
        params
    );

    return Number(row.total);
}

function duplicateKey(error) {
    return error?.code === "ER_DUP_ENTRY";
}

test("CargoCamp: migrations, MySQL consistency and rollback", async (t) => {
    const db = await mysql.createConnection(DB);

    let verified = false;
    let peer = null;

    try {
        // Ничего не изменяем до проверки
        // фактической идентичности MySQL.
        await verifyDatabase(db);
        verified = true;

        await cleanTables(db);

        // Минимальная базовая схема для ALTER TABLE.
        await db.query(`
            CREATE TABLE cc_stage3_users (
                id INT PRIMARY KEY,
                phone VARCHAR(255) NULL UNIQUE
            ) ENGINE=InnoDB
        `);

        await db.query(`
            CREATE TABLE cc_stage3_orders (
                id INT PRIMARY KEY
            ) ENGINE=InnoDB
        `);

        await db.query(`
            CREATE TABLE cc_stage3_express_orders (
                id INT PRIMARY KEY
            ) ENGINE=InnoDB
        `);

        await applyIsolatedMigration(
            db,
            "028_account_deletion_requests.sql",
            1
        );

        await db.execute(`
            INSERT INTO cc_stage3_users (id, phone)
            VALUES (9801, '+79990009801')
        `);

        for (const [file, count] of MIGRATIONS) {
            if (file === "044_debt_sbp_payment_modes.sql") {
                const table = TABLES.debt_payment_intents;

                await db.execute(
                    `INSERT INTO \`${table}\` (
                        user_id,
                        provider,
                        payment_mode,
                        amount_kopecks,
                        idempotency_key,
                        payment_status,
                        expires_at
                    ) VALUES
                        (9501, 'yookassa', 'redirect',
                         20000, 'legacy-debt-1', 'pending',
                         CURRENT_TIMESTAMP(3)),
                        (9502, 'tbank', 'saved_card',
                         10000, 'legacy-debt-2', 'succeeded',
                         CURRENT_TIMESTAMP(3))`
                );
            }

            await applyIsolatedMigration(
                db,
                file,
                count
            );
        }

        await t.test(
            "Account deletion cleanup milestones exist",
            async () => {
                const [columns] = await db.execute(`
                    SELECT
                        COLUMN_NAME,
                        IS_NULLABLE,
                        DATA_TYPE
                    FROM information_schema.COLUMNS
                    WHERE TABLE_SCHEMA = DATABASE()
                      AND TABLE_NAME = ?
                      AND COLUMN_NAME IN (
                          'payment_cleanup_at',
                          'profile_cleanup_at',
                          'file_cleanup_at'
                      )
                `, [TABLES.account_deletion_requests]);

                assert.equal(columns.length, 3);

                for (const column of columns) {
                    assert.equal(
                        column.IS_NULLABLE,
                        "YES"
                    );

                    assert.equal(
                        column.DATA_TYPE,
                        "datetime"
                    );
                }
            }
        );

        await t.test(
            "Account deletion migration preserves existing users",
            async () => {
                const [[row]] = await db.execute(`
                    SELECT
                        phone,
                        account_deletion_state,
                        account_deleted_at
                    FROM cc_stage3_users
                    WHERE id = 9801
                `);

                assert.equal(
                    row.phone,
                    "+79990009801"
                );

                assert.equal(
                    row.account_deletion_state,
                    "active"
                );

                assert.equal(
                    row.account_deleted_at,
                    null
                );
            }
        );

        await t.test(
            "Deleted account releases phone for registration",
            async () => {
                await db.execute(`
                    UPDATE cc_stage3_users
                    SET phone = NULL,
                        account_deletion_state = 'deleted',
                        account_deleted_at =
                            CURRENT_TIMESTAMP(3)
                    WHERE id = 9801
                `);

                await db.execute(`
                    INSERT INTO cc_stage3_users (
                        id, phone
                    )
                    VALUES (9802, '+79990009801')
                `);

                const [[row]] = await db.execute(`
                    SELECT
                        phone,
                        account_deletion_state
                    FROM cc_stage3_users
                    WHERE id = 9802
                `);

                assert.equal(
                    row.phone,
                    "+79990009801"
                );

                assert.equal(
                    row.account_deletion_state,
                    "active"
                );
            }
        );

        await t.test(
            "Multiple deleted users can have NULL phones",
            async () => {
                await db.execute(`
                    INSERT INTO cc_stage3_users (
                        id,
                        phone,
                        account_deletion_state
                    )
                    VALUES (9803, NULL, 'deleted')
                `);

                const [[row]] = await db.execute(`
                    SELECT COUNT(*) AS total
                    FROM cc_stage3_users
                    WHERE id IN (9801, 9803)
                      AND phone IS NULL
                `);

                assert.equal(Number(row.total), 2);
            }
        );

        await t.test(
            "File cleanup queue prevents duplicate files",
            async () => {
                const sql = `
                    INSERT INTO
                        cc_stage3_account_deletion_file_cleanup (
                            user_id,
                            request_id,
                            storage_type,
                            storage_key,
                            storage_key_hash
                        )
                    VALUES (?, ?, ?, ?, ?)
                `;

                const values = [
                    9801,
                    9901,
                    "public",
                    "/uploads/avatars/9801.jpg",
                    "a".repeat(64),
                ];

                await db.execute(sql, values);

                await assert.rejects(
                    () => db.execute(sql, values),
                    duplicateKey
                );

                const [[row]] = await db.execute(`
                    SELECT
                        status,
                        attempts,
                        completed_at
                    FROM cc_stage3_account_deletion_file_cleanup
                    WHERE request_id = 9901
                `);

                assert.equal(row.status, "pending");
                assert.equal(Number(row.attempts), 0);
                assert.equal(row.completed_at, null);
            }
        );

        await t.test(
            "Debt SBP migration preserves historical payments",
            async () => {
                const table = TABLES.debt_payment_intents;

                const [rows] = await db.execute(
                    `SELECT
                        provider,
                        payment_mode,
                        payment_status,
                        amount_kopecks,
                        nspk_bank_id,
                        saved_payment_method_id,
                        agreement_confirmed,
                        sbp_charge_started_at
                     FROM \`${table}\`
                     WHERE user_id IN (9501, 9502)
                     ORDER BY user_id`
                );

                assert.equal(rows.length, 2);

                assert.equal(rows[0].provider, "yookassa");
                assert.equal(rows[0].payment_mode, "redirect");
                assert.equal(rows[0].payment_status, "pending");
                assert.equal(Number(rows[0].amount_kopecks), 20000);

                assert.equal(rows[1].provider, "tbank");
                assert.equal(rows[1].payment_mode, "saved_card");
                assert.equal(rows[1].payment_status, "succeeded");
                assert.equal(Number(rows[1].amount_kopecks), 10000);

                for (const row of rows) {
                    assert.equal(row.nspk_bank_id, null);
                    assert.equal(row.saved_payment_method_id, null);
                    assert.equal(Number(row.agreement_confirmed), 0);
                    assert.equal(row.sbp_charge_started_at, null);
                }
            }
        );

        await t.test(
            "Debt migration supports all five payment modes",
            async () => {
                const table = TABLES.debt_payment_intents;

                const modes = [
                    "redirect",
                    "saved_card",
                    "sbp",
                    "sbp_bind",
                    "saved_sbp",
                ];

                for (const [index, mode] of modes.entries()) {
                    await db.execute(
                        `INSERT INTO \`${table}\` (
                            user_id,
                            provider,
                            payment_mode,
                            amount_kopecks,
                            idempotency_key,
                            payment_status,
                            nspk_bank_id,
                            saved_payment_method_id,
                            agreement_confirmed,
                            expires_at
                        ) VALUES (
                            ?, 'tbank', ?, 20000, ?,
                            'creating', ?, ?, ?,
                            CURRENT_TIMESTAMP(3)
                        )`,
                        [
                            9600 + index,
                            mode,
                            "debt-mode-test-" + index,
                            ["sbp", "sbp_bind"].includes(mode)
                                ? "100000000111"
                                : null,
                            mode === "saved_sbp"
                                ? 55
                                : null,
                            mode === "sbp_bind" ? 1 : 0,
                        ]
                    );
                }

                const [rows] = await db.execute(
                    `SELECT
                        payment_mode,
                        nspk_bank_id,
                        saved_payment_method_id,
                        agreement_confirmed,
                        sbp_charge_started_at
                     FROM \`${table}\`
                     WHERE user_id BETWEEN 9600 AND 9604
                     ORDER BY user_id`
                );

                assert.deepEqual(
                    rows.map(row => row.payment_mode),
                    modes
                );

                assert.equal(
                    rows[2].nspk_bank_id,
                    "100000000111"
                );

                assert.equal(
                    Number(rows[3].agreement_confirmed),
                    1
                );

                assert.equal(
                    Number(rows[4].saved_payment_method_id),
                    55
                );

                for (const row of rows) {
                    assert.equal(
                        row.sbp_charge_started_at,
                        null
                    );
                }
            }
        );

        await t.test(
            "Migration columns match Sequelize model fields",
            async () => {
                const orm = new Sequelize(
                    "unused_schema",
                    "unused_user",
                    "unused_password",
                    {
                        dialect: "mysql",
                        logging: false,
                    }
                );

                try {
                    const User =
                        require("../../models/User")(orm);

                    const Order =
                        require("../../models/Order")(orm);

                    const ExpressOrder =
                        require("../../models/ExpressOrder")(
                            orm,
                            DataTypes
                        );

                    const checks = [
                        [User, "accountDeletionState",
                            TABLES.users, "account_deletion_state"],
                        [User, "accountDeletedAt",
                            TABLES.users, "account_deleted_at"],
                        [User, "tbankRebillId",
                            TABLES.users, "tbank_rebill_id"],
                        [User, "tbankCardId",
                            TABLES.users, "tbank_card_id"],
                        [User, "autoCommissionProvider",
                            TABLES.users, "auto_commission_provider"],
                        [Order, "commissionAmountKopecks",
                            TABLES.orders, "commission_amount_kopecks"],
                        [Order, "commissionAccruedAt",
                            TABLES.orders, "commission_accrued_at"],
                        [Order, "creatorSocialBenefitAtCreation",
                            TABLES.orders, "creator_social_benefit_at_creation"],
                        [ExpressOrder, "creatorSocialBenefitAtCreation",
                            TABLES.express_orders,
                            "creator_social_benefit_at_creation"],
                    ];

                    for (const [
                        model,
                        attribute,
                        table,
                        column,
                    ] of checks) {
                        assert.equal(
                            model.getAttributes()[attribute]?.field,
                            column
                        );

                        const [[result]] = await db.execute(`
                            SELECT COUNT(*) AS total
                            FROM information_schema.COLUMNS
                            WHERE TABLE_SCHEMA = DATABASE()
                              AND TABLE_NAME = ?
                              AND COLUMN_NAME = ?
                        `, [table, column]);

                        assert.equal(
                            Number(result.total),
                            1,
                            `Missing ${table}.${column}`
                        );
                    }
                } finally {
                    await orm.close();
                }
            }
        );

        await t.test(
            "Saved payment method cannot be duplicated",
            async () => {
                const table = TABLES.user_payment_methods;

                const sql = `
                    INSERT INTO \`${table}\` (
                        user_id,
                        provider,
                        method_type,
                        bank_name,
                        account_token_encrypted,
                        token_fingerprint,
                        consent_version,
                        consent_at
                    )
                    VALUES (
                        ?, 'tbank', 'sbp', ?,
                        ?, ?, '1.0',
                        CURRENT_TIMESTAMP(3)
                    )
                `;

                const values = [
                    42,
                    "Test bank",
                    "test-encrypted-token",
                    "a".repeat(64),
                ];

                await db.execute(sql, values);

                await assert.rejects(
                    () => db.execute(sql, values),
                    duplicateKey
                );

                assert.equal(
                    await countRows(
                        db,
                        table,
                        "user_id = ?",
                        [42]
                    ),
                    1
                );
            }
        );

        await t.test(
            "SBP binding intent cannot be duplicated",
            async () => {
                const table =
                    TABLES.tbank_sbp_binding_intents;

                const sql = `
                    INSERT INTO \`${table}\` (
                        user_id,
                        purpose,
                        payment_intent_id,
                        provider_order_id,
                        expected_amount_kopecks,
                        provider_payment_id,
                        provider_request_key,
                        nspk_bank_id,
                        consent_version,
                        consent_at
                    )
                    VALUES (
                        ?, 'premium', ?, ?,
                        250000, ?, ?,
                        '100000000111',
                        '1.0',
                        CURRENT_TIMESTAMP(3)
                    )
                `;

                const values = [
                    42,
                    101,
                    "premium-test-101",
                    "payment-test-101",
                    "12345678901234567890",
                ];

                await db.execute(sql, values);

                await assert.rejects(
                    () => db.execute(sql, values),
                    duplicateKey
                );

                await assert.rejects(
                    () => db.execute(sql, [
                        43,
                        102,
                        "premium-test-102",
                        "payment-test-102",
                        "12345678901234567890",
                    ]),
                    duplicateKey
                );
            }
        );

        const premiumTable =
            TABLES.premium_payment_intents;

        const premiumInsert = `
            INSERT INTO \`${premiumTable}\` (
                user_id,
                provider,
                duration,
                payment_mode,
                amount_kopecks,
                agreement_confirmed,
                request_key,
                idempotency_key,
                provider_order_id,
                payment_status,
                nspk_bank_id,
                saved_payment_method_id
            )
            VALUES (
                ?, 'tbank', '7d', ?,
                250000, ?, ?, ?, ?, ?, ?, ?
            )
        `;

        const { randomUUID } = require("node:crypto");

        async function insertPremium({
            userId,
            mode,
            status = "creating",
            bankId = null,
            methodId = null,
        }) {
            return db.execute(premiumInsert, [
                userId,
                mode,
                ["redirect_bind", "sbp_bind"]
                    .includes(mode) ? 1 : 0,
                randomUUID(),
                randomUUID(),
                "premium_test_" + randomUUID(),
                status,
                bankId,
                methodId,
            ]);
        }

        await t.test(
            "Premium migration supports all six payment modes",
            async () => {
                const modes = [
                    "redirect",
                    "saved_card",
                    "redirect_bind",
                    "sbp",
                    "sbp_bind",
                    "saved_sbp",
                ];

                for (let i = 0; i < modes.length; i++) {
                    const mode = modes[i];

                    await insertPremium({
                        userId: 9100 + i,
                        mode,
                        bankId:
                            ["sbp", "sbp_bind"]
                                .includes(mode)
                                ? "100000000111"
                                : null,
                        methodId:
                            mode === "saved_sbp"
                                ? 25
                                : null,
                    });
                }

                const [rows] = await db.query(
                    `SELECT payment_mode
                     FROM \`${premiumTable}\`
                     WHERE user_id BETWEEN 9100 AND 9105`
                );

                assert.deepEqual(
                    rows.map(row => row.payment_mode).sort(),
                    modes.slice().sort()
                );
            }
        );

        await t.test(
            "Premium migration persists selected SBP bank",
            async () => {
                await insertPremium({
                    userId: 9201,
                    mode: "sbp_bind",
                    bankId: "100000000111",
                });

                const [[row]] = await db.execute(
                    `SELECT
                        nspk_bank_id,
                        agreement_confirmed
                     FROM \`${premiumTable}\`
                     WHERE user_id = ?`,
                    [9201]
                );

                assert.equal(
                    row.nspk_bank_id,
                    "100000000111"
                );

                assert.equal(
                    Number(row.agreement_confirmed),
                    1
                );
            }
        );

        await t.test(
            "Premium migration persists saved payment method",
            async () => {
                await insertPremium({
                    userId: 9202,
                    mode: "saved_sbp",
                    methodId: 123,
                });

                const [[row]] = await db.execute(
                    `SELECT saved_payment_method_id
                     FROM \`${premiumTable}\`
                     WHERE user_id = ?`,
                    [9202]
                );

                assert.equal(
                    Number(row.saved_payment_method_id),
                    123
                );
            }
        );

        await t.test(
            "Premium active payment guard covers SBP and cards",
            async () => {
                await insertPremium({
                    userId: 9203,
                    mode: "sbp",
                    bankId: "100000000111",
                    status: "pending",
                });

                await assert.rejects(
                    () => insertPremium({
                        userId: 9203,
                        mode: "saved_card",
                    }),
                    duplicateKey
                );

                await assert.rejects(
                    () => insertPremium({
                        userId: 9203,
                        mode: "saved_sbp",
                        methodId: 123,
                    }),
                    duplicateKey
                );

                assert.equal(
                    await countRows(
                        db,
                        premiumTable,
                        "user_id = ?",
                        [9203]
                    ),
                    1
                );
            }
        );

        await t.test(
            "Premium allows new purchase after terminal failure",
            async () => {
                await insertPremium({
                    userId: 9204,
                    mode: "sbp",
                    bankId: "100000000111",
                    status: "pending",
                });

                await db.execute(
                    `UPDATE \`${premiumTable}\`
                     SET payment_status = 'failed',
                         provider_status = 'DEADLINE_EXPIRED'
                     WHERE user_id = ?`,
                    [9204]
                );

                await insertPremium({
                    userId: 9204,
                    mode: "redirect",
                });

                assert.equal(
                    await countRows(
                        db,
                        premiumTable,
                        "user_id = ?",
                        [9204]
                    ),
                    2
                );

                assert.equal(
                    await countRows(
                        db,
                        premiumTable,
                        "user_id = ? AND active_slot = 1",
                        [9204]
                    ),
                    1
                );
            }
        );

        await t.test(
            "Saved SBP charge guard works with real MySQL transactions",
            async (sbpTest) => {
                const {
                    loadIsolatedService,
                } = require(
                    "../helpers/loadIsolatedService"
                );

                const {
                    encryptPaymentToken,
                    decryptPaymentToken,
                    fingerprintPaymentToken,
                } = require(
                    "../../services/paymentTokenCrypto"
                );

                const previousEnv = {};

                const env = {
                    TBANK_SBP_BINDING_ENABLED: "true",
                    TBANK_SBP_CHARGE_ENABLED: "true",
                    PAYMENT_TOKEN_ENCRYPTION_KEY:
                        "ab".repeat(32),
                };

                for (const [key, value] of
                    Object.entries(env)
                ) {
                    previousEnv[key] = process.env[key];
                    process.env[key] = value;
                }

                let second = null;
                let chargeCount = 0;

                const fakeToken =
                    "MYSQL_ISOLATED_ACCOUNT_TOKEN";

                function isolatedSql(sql) {
                    const result = sql.replace(
                        /\b(FROM|UPDATE|INTO|JOIN)\s+([A-Za-z_][A-Za-z0-9_]*)\b/g,
                        (match, operation, name) => {
                            if (!Object.hasOwn(TABLES, name)) {
                                throw new Error(
                                    "Unexpected SQL table"
                                );
                            }

                            return (
                                operation +
                                " `" +
                                TABLES[name] +
                                "`"
                            );
                        }
                    );

                    return result;
                }

                function makeService(
                    connection,
                    options = {}
                ) {
                    let transactionCount = 0;

                    return loadIsolatedService(
                        "tbankPremiumSavedSbpService.js",
                        {
                            sequelize: {
                                QueryTypes: {
                                    SELECT: "SELECT",
                                },
                            },

                            "../models": {
                                User: {
                                    async findByPk(
                                        id,
                                        params
                                    ) {
                                        assert.equal(
                                            params.lock,
                                            "UPDATE"
                                        );

                                        assert.equal(
                                            params.transaction.connection,
                                            connection
                                        );

                                        const [rows] =
                                            await connection.execute(
                                                `SELECT id, account_deletion_state AS accountDeletionState
                                                 FROM \`${TABLES.users}\`
                                                 WHERE id = ?
                                                 FOR UPDATE`,
                                                [id]
                                            );

                                        return rows[0] || null;
                                    },
                                },

                                sequelize: {
                                    async transaction(callback) {
                                        const number =
                                            ++transactionCount;

                                        await connection
                                            .beginTransaction();

                                        let result;

                                        try {
                                            result =
                                                await callback({
                                                    connection,
                                                    LOCK: {
                                                        UPDATE:
                                                            "UPDATE",
                                                    },
                                                });

                                            await connection
                                                .commit();

                                        } catch (error) {
                                            await connection
                                                .rollback();

                                            throw error;
                                        }

                                        if (
                                            number === 1 &&
                                            options.afterClaim
                                        ) {
                                            await options
                                                .afterClaim();
                                        }

                                        return result;
                                    },

                                    async query(sql, params) {
                                        assert.equal(
                                            params.transaction.connection,
                                            connection
                                        );

                                        const replacements =
                                            params.replacements ||
                                            {};

                                        const values = [];

                                        const prepared =
                                            isolatedSql(sql)
                                                .replace(
                                                    /:([A-Za-z_][A-Za-z0-9_]*)/g,
                                                    (_, key) => {
                                                        assert.ok(
                                                            Object.hasOwn(
                                                                replacements,
                                                                key
                                                            )
                                                        );

                                                        values.push(
                                                            replacements[key]
                                                        );

                                                        return "?";
                                                    }
                                                );

                                        const [result] =
                                            await connection.execute(
                                                prepared,
                                                values
                                            );

                                        return result;
                                    },
                                },
                            },

                            "./paymentTokenCrypto": {
                                decryptPaymentToken,
                            },

                            "./tbankChargeVerificationService": {
                async verifyBeforeTbankCharge(input) {
                    assert.equal(
                        typeof input.paymentId,
                        "string"
                    );

                    return true;
                },
            },

            "./tbankSbpChargeService": {
                                async chargeSavedSbpAccount(
                                    input
                                ) {
                                    assert.equal(
                                        input.accountToken,
                                        fakeToken
                                    );

                                    assert.equal(
                                        input.nspkBankId,
                                        "100000000111"
                                    );

                                    chargeCount++;

                                    if (options.timeout) {
                                        throw new Error(
                                            "ISOLATED_BANK_TIMEOUT"
                                        );
                                    }

                                    return {
                                        Success: true,
                                        Status: "CONFIRMED",
                                    };
                                },
                            },
                        }
                    );
                }

                async function seedPurchase(userId) {
                    await db.execute(
                        `INSERT INTO \`${TABLES.users}\`
                         (id) VALUES (?)`,
                        [userId]
                    );

                    const context = {
                        userId,
                        methodType: "sbp",
                    };

                    const [method] = await db.execute(
                        `INSERT INTO
                            \`${TABLES.user_payment_methods}\`
                         (
                            user_id,
                            provider,
                            method_type,
                            bank_name,
                            nspk_bank_id,
                            account_token_encrypted,
                            token_fingerprint,
                            consent_version,
                            consent_at
                         )
                         VALUES (
                            ?, 'tbank', 'sbp',
                            'Test bank',
                            '100000000111',
                            ?, ?, '1.0',
                            CURRENT_TIMESTAMP(3)
                         )`,
                        [
                            userId,
                            encryptPaymentToken(
                                fakeToken,
                                context
                            ),
                            fingerprintPaymentToken(
                                fakeToken,
                                context
                            ),
                        ]
                    );

                    const [purchase] =
                        await insertPremium({
                            userId,
                            mode: "saved_sbp",
                            status: "pending",
                            methodId: method.insertId,
                        });

                    const paymentId =
                        String(900000 + userId);

                    await db.execute(
                        `UPDATE \`${premiumTable}\`
                         SET provider_payment_id = ?,
                             provider_status = 'NEW'
                         WHERE id = ?`,
                        [
                            paymentId,
                            purchase.insertId,
                        ]
                    );

                    return {
                        methodId: method.insertId,
                        input: {
                            userId,
                            paymentIntentId:
                                purchase.insertId,
                            paymentId,
                        },
                    };
                }

                async function readClaim(input) {
                    const [[row]] =
                        await db.execute(
                            `SELECT sbp_charge_started_at
                             FROM \`${premiumTable}\`
                             WHERE id = ?
                               AND user_id = ?`,
                            [
                                input.paymentIntentId,
                                input.userId,
                            ]
                        );

                    return row.sbp_charge_started_at;
                }

                try {
                    second =
                        await mysql.createConnection(DB);

                    await verifyDatabase(second);

                    await sbpTest.test(
                        "Charge claim defaults to NULL",
                        async () => {
                            const { input } =
                                await seedPurchase(9401);

                            assert.equal(
                                await readClaim(input),
                                null
                            );
                        }
                    );

                    await sbpTest.test(
                        "Two MySQL connections charge only once",
                        async () => {
                            const { input } =
                                await seedPurchase(9402);

                            chargeCount = 0;

                            const a = makeService(db);
                            const b = makeService(second);

                            const results =
                                await Promise.all([
                                    a.chargePremiumSavedSbp(
                                        input
                                    ),
                                    b.chargePremiumSavedSbp(
                                        input
                                    ),
                                ]);

                            assert.equal(
                                results.filter(
                                    r => r.attempted
                                ).length,
                                1
                            );

                            assert.equal(
                                chargeCount,
                                1
                            );

                            assert.ok(
                                await readClaim(input)
                            );
                        }
                    );

                    await sbpTest.test(
                        "Committed claim survives bank timeout and service reload",
                        async () => {
                            const { input } =
                                await seedPurchase(9403);

                            chargeCount = 0;

                            const first =
                                makeService(db, {
                                    timeout: true,
                                });

                            await assert.rejects(
                                first.chargePremiumSavedSbp(
                                    input
                                ),
                                /ISOLATED_BANK_TIMEOUT/
                            );

                            assert.ok(
                                await readClaim(input)
                            );

                            const restarted =
                                makeService(second);

                            const result =
                                await restarted
                                    .chargePremiumSavedSbp(
                                        input
                                    );

                            assert.equal(
                                result.attempted,
                                false
                            );

                            assert.equal(
                                chargeCount,
                                1
                            );
                        }
                    );

                    await sbpTest.test(
                        "Revocation between transactions prevents charging",
                        async () => {
                            const {
                                input,
                                methodId,
                            } = await seedPurchase(9404);

                            chargeCount = 0;

                            const service =
                                makeService(db, {
                                    async afterClaim() {
                                        await second.execute(
                                            `UPDATE
                                                \`${TABLES.user_payment_methods}\`
                                             SET status = 'revoked',
                                                 account_token_encrypted = NULL,
                                                 revoked_at =
                                                    CURRENT_TIMESTAMP(3)
                                             WHERE id = ?
                                               AND user_id = ?`,
                                            [
                                                methodId,
                                                input.userId,
                                            ]
                                        );
                                    },
                                });

                            await assert.rejects(
                                service
                                    .chargePremiumSavedSbp(
                                        input
                                    )
                            );

                            assert.ok(
                                await readClaim(input)
                            );

                            assert.equal(
                                chargeCount,
                                0
                            );
                        }
                    );

                    await sbpTest.test(
                        "Deleting and deleted accounts cannot charge SBP",
                        async () => {
                            chargeCount = 0;

                            for (const [userId, state] of [
                                [9410, "deleting"],
                                [9411, "deleted"],
                            ]) {
                                const { input } =
                                    await seedPurchase(userId);

                                await db.execute(
                                    `UPDATE cc_stage3_users
                                     SET account_deletion_state = ?
                                     WHERE id = ?`,
                                    [state, userId]
                                );

                                const service =
                                    makeService(db);

                                await assert.rejects(
                                    service.chargePremiumSavedSbp(
                                        input
                                    )
                                );

                                assert.equal(
                                    await readClaim(input),
                                    null
                                );
                            }

                            assert.equal(chargeCount, 0);
                        }
                    );

                    await sbpTest.test(
                        "Deletion between transactions prevents SBP charge",
                        async () => {
                            const { input } =
                                await seedPurchase(9412);

                            chargeCount = 0;

                            const service =
                                makeService(db, {
                                    async afterClaim() {
                                        await second.execute(
                                            `UPDATE cc_stage3_users
                                             SET account_deletion_state =
                                                 'deleting'
                                             WHERE id = ?`,
                                            [input.userId]
                                        );
                                    },
                                });

                            await assert.rejects(
                                service.chargePremiumSavedSbp(
                                    input
                                )
                            );

                            assert.ok(
                                await readClaim(input)
                            );

                            assert.equal(chargeCount, 0);
                        }
                    );

                    await sbpTest.test(
                        "Foreign user cannot charge saved purchase",
                        async () => {
                            const { input } =
                                await seedPurchase(9405);

                            chargeCount = 0;

                            const service =
                                makeService(db);

                            await assert.rejects(
                                service
                                    .chargePremiumSavedSbp({
                                        ...input,
                                        userId: 9401,
                                    })
                            );

                            assert.equal(
                                await readClaim(input),
                                null
                            );

                            assert.equal(
                                chargeCount,
                                0
                            );
                        }
                    );

                } finally {
                    try {
                        if (second) {
                            await second.end();
                        }
                    } finally {
                        for (const [key, value] of
                            Object.entries(previousEnv)
                        ) {
                            if (value === undefined) {
                                delete process.env[key];
                            } else {
                                process.env[key] = value;
                            }
                        }
                    }
                }
            }
        );

        await t.test(
            "Payment receipt cannot be applied twice",
            async () => {
                const table = TABLES.payment_receipts;

                const sql = `
                    INSERT INTO \`${table}\`
                    (provider, payment_id, user_id,
                     purpose, amount_kopecks)
                    VALUES (?, ?, ?, ?, ?)
                `;

                await db.execute(sql, [
                    "yookassa", "payment-101", 11,
                    "debt", 20000,
                ]);

                await assert.rejects(
                    () => db.execute(sql, [
                        "yookassa", "payment-101", 11,
                        "debt", 20000,
                    ]),
                    duplicateKey
                );

                // Одинаковый ID у разных провайдеров
                // является независимой записью.
                await db.execute(sql, [
                    "tbank", "payment-101", 11,
                    "debt", 20000,
                ]);

                assert.equal(
                    await countRows(
                        db, table, "payment_id = ?",
                        ["payment-101"]
                    ),
                    2
                );
            }
        );

        await t.test(
            "Concurrent commission attempts create one record",
            async () => {
                peer = await mysql.createConnection(DB);
                await verifyDatabase(peer);

                const table =
                    TABLES.commission_charge_attempts;

                const sql = `
                    INSERT INTO \`${table}\`
                    (source_type, source_id, user_id,
                     provider, amount_kopecks, idempotency_key)
                    VALUES (?, ?, ?, ?, ?, ?)
                `;

                const results = await Promise.allSettled([
                    db.execute(sql, [
                        "regular", 800, 42, "yookassa",
                        20000,
                        "11111111-1111-4111-8111-111111111111",
                    ]),
                    peer.execute(sql, [
                        "regular", 800, 42, "tbank",
                        20000,
                        "22222222-2222-4222-8222-222222222222",
                    ]),
                ]);

                assert.equal(
                    results.filter(
                        (r) => r.status === "fulfilled"
                    ).length,
                    1
                );

                assert.equal(
                    results.filter(
                        (r) =>
                            r.status === "rejected" &&
                            duplicateKey(r.reason)
                    ).length,
                    1
                );

                assert.equal(
                    await countRows(
                        db, table,
                        "source_type = ? AND source_id = ?",
                        ["regular", 800]
                    ),
                    1
                );

                const [[winner]] = await db.execute(`
                    SELECT idempotency_key
                    FROM \`${table}\`
                    WHERE source_type = 'regular'
                      AND source_id = 800
                `);

                await assert.rejects(
                    () => db.execute(sql, [
                        "regular", 801, 42, "yookassa",
                        20000, winner.idempotency_key,
                    ]),
                    duplicateKey
                );
            }
        );

        await t.test(
            "Failed transaction rolls back payment changes",
            async () => {
                const table = TABLES.payment_receipts;

                const sql = `
                    INSERT INTO \`${table}\`
                    (provider, payment_id, user_id,
                     purpose, amount_kopecks)
                    VALUES (?, ?, ?, ?, ?)
                `;

                await db.beginTransaction();

                try {
                    await db.execute(sql, [
                        "yookassa", "rollback-payment",
                        11, "premium", 900000,
                    ]);

                    // Повторная вставка вызывает SQL-ошибку.
                    await assert.rejects(
                        () => db.execute(sql, [
                            "yookassa", "rollback-payment",
                            11, "premium", 900000,
                        ]),
                        duplicateKey
                    );
                } finally {
                    await db.rollback();
                }

                assert.equal(
                    await countRows(
                        db, table, "payment_id = ?",
                        ["rollback-payment"]
                    ),
                    0
                );
            }
        );

        await t.test(
            "Promotion migration enforces idempotency",
            async () => {
                const table =
                    TABLES.promotion_payment_intents;

                const sql = `
                    INSERT INTO \`${table}\`
                    (order_id, user_id, provider,
                     payment_mode, amount_kopecks,
                     idempotency_key, bank_order_id)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                `;

                const key =
                    "33333333-3333-4333-8333-333333333333";

                await db.execute(sql, [
                    100, 42, "yookassa", "redirect",
                    5000, key, "bank-order-100",
                ]);

                await assert.rejects(
                    () => db.execute(sql, [
                        101, 42, "yookassa", "redirect",
                        5000, key, "bank-order-101",
                    ]),
                    duplicateKey
                );

                await assert.rejects(
                    () => db.execute(sql, [
                        102, 42, "tbank", "redirect",
                        5000,
                        "44444444-4444-4444-8444-444444444444",
                        "bank-order-100",
                    ]),
                    duplicateKey
                );
            }
        );

        await t.test(
            "Retry history rejects duplicate idempotency keys",
            async () => {
                const table =
                    TABLES.promotion_payment_retry_history;

                const sql = `
                    INSERT INTO \`${table}\`
                    (order_id, user_id, provider,
                     payment_mode, amount_kopecks,
                     idempotency_key, bank_order_id,
                     payment_id, previous_state,
                     verified_terminal_status)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                `;

                const values = [
                    100, 42, "yookassa", "redirect",
                    5000,
                    "55555555-5555-4555-8555-555555555555",
                    "bank-order-old",
                    "payment-old",
                    "failed",
                    "canceled",
                ];

                await db.execute(sql, values);

                await assert.rejects(
                    () => db.execute(sql, [
                        101,
                        ...values.slice(1),
                    ]),
                    duplicateKey
                );
            }
        );
    } finally {
        if (peer) {
            await peer.end();
        }

        try {
            if (verified) {
                await cleanTables(db);
            }
        } finally {
            await db.end();
        }
    }
});
