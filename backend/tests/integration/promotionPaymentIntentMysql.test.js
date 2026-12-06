const test = require("node:test");
const assert = require("node:assert/strict");
const mysql = require("mysql2/promise");
const fs = require("node:fs");
const path = require("node:path");

const {
    Sequelize,
    DataTypes,
    QueryTypes,
} = require("sequelize");

const { randomUUID } = require("node:crypto");

const {
    loadIsolatedService,
} = require("../helpers/loadIsolatedService");

const DB = {
    host: "127.0.0.1",
    port: 13316,
    user: "cc_chat_test",
    password: "cc_chat_test_local_only",
    database: "cc_chat_test_only",
};

test("Защита создания платежа продвижения: MySQL", async (t) => {
    const connection = await mysql.createConnection(DB);

    let sequelize;
    let verified = false;

    try {
        const [[identity]] = await connection.query(`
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

        verified = true;

        await connection.query(`
            DROP TABLE IF EXISTS promotion_payment_intents
        `);

        await connection.query(`
            DROP TABLE IF EXISTS cc_payment_intent_test_orders
        `);

        await connection.query(`
            CREATE TABLE cc_payment_intent_test_orders (
                id INT PRIMARY KEY,
                creator_id INT NOT NULL,
                status VARCHAR(40) NOT NULL,
                promotion_requested JSON NOT NULL,
                promotion_payment_id VARCHAR(128),
                promotion_payment_provider VARCHAR(40),
                promotion_paid_at DATETIME(3)
            ) ENGINE=InnoDB
        `);

        // Используем настоящие миграции проекта.
        // Историю изолируем от других интеграционных тестов.
        const historyTable =
            "cc_promotion_intent_test_history";

        await connection.query(
            `DROP TABLE IF EXISTS ${historyTable}`
        );

        async function applyMigration(filename) {
            const sql = fs.readFileSync(
                path.resolve(
                    __dirname,
                    "../../migrations",
                    filename
                ),
                "utf8"
            ).replace(
                "promotion_payment_retry_history",
                historyTable
            );

            for (const statement of sql.split(";")) {
                if (statement.trim()) {
                    await connection.query(
                        statement.trim()
                    );
                }
            }
        }

        await applyMigration(
            "022_promotion_payment_intents.sql"
        );

        await applyMigration(
            "023_promotion_payment_retry_history.sql"
        );

        // Создаём исторические платежи до обновления схемы.
        await connection.query(`
            INSERT INTO promotion_payment_intents (
                order_id,
                user_id,
                provider,
                payment_mode,
                amount_kopecks,
                idempotency_key,
                bank_order_id,
                payment_id,
                state
            ) VALUES
                (
                    900001, 5, 'yookassa', 'redirect',
                    5000, 'legacy-promotion-1',
                    'legacy-order-1', 'legacy-payment-1',
                    'ready'
                ),
                (
                    900002, 5, 'tbank', 'saved',
                    10000, 'legacy-promotion-2',
                    'legacy-order-2', 'legacy-payment-2',
                    'ready'
                )
        `);

        await applyMigration(
            "045_promotion_sbp_payment_modes.sql"
        );

        await applyMigration(
            "046_promotion_payment_attempt_identity.sql"
        );

        await t.test(
            "Миграции сохраняют исторические платежи",
            async () => {
                const [rows] = await connection.query(`
                    SELECT *
                    FROM promotion_payment_intents
                    ORDER BY order_id
                `);

                assert.equal(rows.length, 2);

                assert.equal(
                    rows[0].provider,
                    "yookassa"
                );

                assert.equal(
                    rows[0].payment_mode,
                    "redirect"
                );

                assert.equal(
                    rows[0].payment_id,
                    "legacy-payment-1"
                );

                assert.equal(
                    Number(rows[0].amount_kopecks),
                    5000
                );

                assert.equal(
                    rows[1].provider,
                    "tbank"
                );

                assert.equal(
                    rows[1].payment_mode,
                    "saved"
                );

                assert.equal(
                    rows[1].payment_id,
                    "legacy-payment-2"
                );

                assert.equal(
                    Number(rows[1].amount_kopecks),
                    10000
                );

                for (const row of rows) {
                    assert.equal(row.nspk_bank_id, null);
                    assert.equal(
                        row.saved_payment_method_id,
                        null
                    );
                    assert.equal(
                        Number(row.agreement_confirmed),
                        0
                    );
                    assert.equal(
                        row.sbp_charge_started_at,
                        null
                    );

                    assert.ok(
                        Number(row.attempt_id) > 0
                    );
                }

                assert.notEqual(
                    String(rows[0].attempt_id),
                    String(rows[1].attempt_id)
                );
            }
        );

        await t.test(
            "Повторная попытка получает новый идентификатор",
            async () => {
                const [[previous]] =
                    await connection.query(`
                        SELECT *
                        FROM promotion_payment_intents
                        WHERE order_id = 900001
                    `);

                await connection.execute(`
                    INSERT INTO ${historyTable} (
                        attempt_id,
                        order_id,
                        user_id,
                        provider,
                        payment_mode,
                        amount_kopecks,
                        idempotency_key,
                        bank_order_id,
                        payment_id,
                        previous_state,
                        previous_status,
                        verified_terminal_status
                    ) VALUES (
                        ?, ?, ?, ?, ?, ?, ?, ?, ?,
                        'ready', 'pending', 'canceled'
                    )
                `, [
                    previous.attempt_id,
                    previous.order_id,
                    previous.user_id,
                    previous.provider,
                    previous.payment_mode,
                    previous.amount_kopecks,
                    previous.idempotency_key,
                    previous.bank_order_id,
                    previous.payment_id,
                ]);

                await connection.query(`
                    DELETE FROM promotion_payment_intents
                    WHERE order_id = 900001
                `);

                await connection.query(`
                    INSERT INTO promotion_payment_intents (
                        order_id,
                        user_id,
                        provider,
                        payment_mode,
                        amount_kopecks,
                        idempotency_key,
                        bank_order_id,
                        state
                    ) VALUES (
                        900001, 5, 'tbank', 'redirect',
                        5000, 'new-promotion-1',
                        'new-order-1', 'creating'
                    )
                `);

                const [[current]] =
                    await connection.query(`
                        SELECT attempt_id
                        FROM promotion_payment_intents
                        WHERE order_id = 900001
                    `);

                const [[archived]] =
                    await connection.query(`
                        SELECT attempt_id
                        FROM ${historyTable}
                        WHERE order_id = 900001
                    `);

                assert.equal(
                    String(archived.attempt_id),
                    String(previous.attempt_id)
                );

                assert.notEqual(
                    String(current.attempt_id),
                    String(archived.attempt_id)
                );

                assert.ok(
                    BigInt(current.attempt_id) >
                    BigInt(archived.attempt_id)
                );
            }
        );

        await t.test(
            "Схема поддерживает новые способы оплаты",
            async () => {
                const modes = [
                    "sbp",
                    "sbp_bind",
                    "saved_sbp",
                ];

                for (let i = 0; i < modes.length; i++) {
                    const mode = modes[i];
                    const orderId = 900010 + i;

                    const bankId =
                        mode === "saved_sbp"
                            ? null
                            : "100000000111";

                    const methodId =
                        mode === "saved_sbp"
                            ? 123
                            : null;

                    const consent =
                        mode === "sbp_bind" ? 1 : 0;

                    await connection.execute(`
                        INSERT INTO promotion_payment_intents (
                            order_id,
                            user_id,
                            provider,
                            payment_mode,
                            amount_kopecks,
                            idempotency_key,
                            bank_order_id,
                            nspk_bank_id,
                            saved_payment_method_id,
                            agreement_confirmed,
                            state
                        ) VALUES (
                            ?, 5, 'tbank', ?, 5000,
                            ?, ?, ?, ?, ?, 'creating'
                        )
                    `, [
                        orderId,
                        mode,
                        randomUUID(),
                        "schema-test-" + orderId,
                        bankId,
                        methodId,
                        consent,
                    ]);

                    const [[row]] =
                        await connection.execute(`
                            SELECT *
                            FROM promotion_payment_intents
                            WHERE order_id = ?
                        `, [orderId]);

                    assert.equal(
                        row.payment_mode,
                        mode
                    );

                    assert.equal(
                        row.nspk_bank_id,
                        bankId
                    );

                    assert.equal(
                        row.saved_payment_method_id == null
                            ? null
                            : Number(row.saved_payment_method_id),
                        methodId
                    );

                    assert.equal(
                        Number(row.agreement_confirmed),
                        consent
                    );

                    assert.equal(
                        row.sbp_charge_started_at,
                        null
                    );
                }
            }
        );

        // Удаляем только созданные выше тестовые записи.
        await connection.query(`
            DELETE FROM promotion_payment_intents
            WHERE order_id IN (
                900001, 900002,
                900010, 900011, 900012
            )
        `);

        await connection.query(
            `DROP TABLE IF EXISTS ${historyTable}`
        );

        sequelize = new Sequelize(
            DB.database,
            DB.user,
            DB.password,
            {
                host: DB.host,
                port: DB.port,
                dialect: "mysql",
                logging: false,
                pool: {
                    max: 5,
                    min: 0,
                },
            }
        );

        const Order = sequelize.define(
            "TestOrder",
            {
                id: {
                    type: DataTypes.INTEGER,
                    primaryKey: true,
                },
                creatorId: {
                    type: DataTypes.INTEGER,
                    field: "creator_id",
                },
                status: DataTypes.STRING,
                promotionRequested: {
                    type: DataTypes.JSON,
                    field: "promotion_requested",
                },
                promotionPaymentId: {
                    type: DataTypes.STRING,
                    field: "promotion_payment_id",
                },
                promotionPaymentProvider: {
                    type: DataTypes.STRING,
                    field: "promotion_payment_provider",
                },
                promotionPaidAt: {
                    type: DataTypes.DATE,
                    field: "promotion_paid_at",
                },
            },
            {
                tableName: "cc_payment_intent_test_orders",
                timestamps: false,
            }
        );

        await Order.create({
            id: 101,
            creatorId: 5,
            status: "pending_payment",
            promotionRequested: {
                highlight: true,
                recommended: false,
                push: false,
            },
        });

        const service = loadIsolatedService(
            "promotionPaymentIntentService.js",
            {
                "node:crypto": { randomUUID },

                sequelize: { QueryTypes },

                "../models": {
                    sequelize,
                    Order,
                },

                "./promotionPaymentService": {
                    expectedPromotionKopecks(order) {
                        const options =
                            order.promotionRequested;

                        return options.highlight
                            ? 5000
                            : 0;
                    },
                },
            }
        );

        const claim = (provider = "yookassa") =>
            service.claimPromotionPaymentIntent({
                orderId: 101,
                userId: 5,
                provider,
                mode: "redirect",
            });

        await t.test(
            "Два параллельных запроса создают одну попытку",
            async () => {
                const results = await Promise.all([
                    claim(),
                    claim(),
                ]);

                assert.equal(
                    results.filter(
                        (item) => item.created
                    ).length,
                    1
                );

                const [rows] = await connection.query(`
                    SELECT COUNT(*) AS total
                    FROM promotion_payment_intents
                `);

                assert.equal(
                    Number(rows[0].total),
                    1
                );
            }
        );

        await t.test(
            "Записываем первый банковский платёж",
            async () => {
                await service.recordPromotionPaymentIntent({
                    orderId: 101,
                    provider: "yookassa",
                    paymentId: "test-payment-1",
                    confirmationUrl:
                        "https://example.test/pay/1",
                    paymentStatus: "pending",
                });

                const order = await Order.findByPk(101);

                assert.equal(
                    order.promotionPaymentId,
                    "test-payment-1"
                );
            }
        );

        await t.test(
            "Повторный запрос возвращает существующий платёж",
            async () => {
                const result = await claim();

                assert.equal(result.created, false);
                assert.equal(
                    result.paymentId,
                    "test-payment-1"
                );

                assert.equal(
                    result.confirmationUrl,
                    "https://example.test/pay/1"
                );
            }
        );

        await t.test(
            "Переключение на другой банк не создаёт вторую попытку",
            async () => {
                const result = await claim("tbank");

                assert.equal(result.created, false);
                assert.equal(
                    result.provider,
                    "yookassa"
                );
            }
        );

        await t.test(
            "Подмена банковского PaymentId запрещена",
            async () => {
                await assert.rejects(
                    () =>
                        service.recordPromotionPaymentIntent({
                            orderId: 101,
                            provider: "yookassa",
                            paymentId: "test-payment-2",
                        }),
                    (error) =>
                        error.httpStatus === 409
                );
            }
        );

        await t.test(
            "Чужой пользователь не может начать оплату",
            async () => {
                await assert.rejects(
                    () =>
                        service.claimPromotionPaymentIntent({
                            orderId: 101,
                            userId: 999,
                            provider: "yookassa",
                        }),
                    (error) =>
                        error.httpStatus === 403
                );
            }
        );
    } finally {
        if (sequelize) {
            await sequelize.close();
        }

        if (verified) {
            await connection.query(`
                DROP TABLE IF EXISTS promotion_payment_intents
            `);

            await connection.query(`
                DROP TABLE IF EXISTS cc_payment_intent_test_orders
            `);
        }

        await connection.end();
    }
});