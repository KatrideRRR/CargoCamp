"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const mysql = require("mysql2/promise");

const {
    Sequelize,
} = require("sequelize");

const {
    buildHourlyAgreement,
} = require("../../services/hourlyAgreementService");

const {
    buildHourlyPayablePrice,
    getOrderPayablePriceKopecks,
} = require("../../services/orderPayablePriceService");

const DB = Object.freeze({
    host: "127.0.0.1",
    port: 13316,
    user: "cc_chat_test",
    password: "cc_chat_test_local_only",
    database: "cc_chat_test_only",
    connectTimeout: 5000,
    multipleStatements: false,
});

const TABLE = "cc_hourly_test_orders";

async function verifyDatabase(connection) {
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
}

function parseJson(value) {
    return typeof value === "string"
        ? JSON.parse(value)
        : value;
}

function readOrder(row) {
    return {
        ...row,

        hourlyAgreement:
            parseJson(row.hourlyAgreement),

        hourlySettlement:
            parseJson(row.hourlySettlement),
    };
}

test("Почасовая оплата: миграция и хранение MySQL", async (t) => {
    let connection;
    let peer;
    let orm;
    let verified = false;

    try {
        connection = await mysql.createConnection(DB);

        await verifyDatabase(connection);

        verified = true;

        await connection.query(
            `DROP TABLE IF EXISTS ${TABLE}`
        );

        await connection.query(`
            CREATE TABLE ${TABLE} (
                id INT NOT NULL PRIMARY KEY,

                finalPriceKopecks INT NOT NULL,

                proposedSum INT NOT NULL,

                workStartedAt DATETIME(3) NULL,

                workEndedAt DATETIME(3) NULL

            ) ENGINE=InnoDB
        `);

        // Заказ существует ещё до миграции.

        await connection.execute(`
            INSERT INTO ${TABLE}
                (id, finalPriceKopecks, proposedSum)
            VALUES (?, ?, ?)
        `, [1, 150001, 1500]);

        await t.test(
            "применяет настоящую миграцию 033",
            async () => {
                const migration = fs.readFileSync(
                    path.resolve(
                        __dirname,
                        "../../migrations",
                        "033_regular_order_hourly_settlement.sql"
                    ),
                    "utf8"
                );

                const pattern =
                    /ALTER TABLE `orders`/g;

                assert.equal(
                    [...migration.matchAll(pattern)].length,
                    1
                );

                const isolatedSql =
                    migration.replace(
                        pattern,
                        `ALTER TABLE ${TABLE}`
                    );

                assert.ok(
                    !isolatedSql.includes(
                        "ALTER TABLE `orders`"
                    )
                );

                await connection.query(isolatedSql);
            }
        );

        await t.test(
            "сохраняет старый заказ без пересчёта цены",
            async () => {
                const [[row]] =
                    await connection.execute(`
                        SELECT *
                        FROM ${TABLE}
                        WHERE id = ?
                    `, [1]);

                assert.equal(
                    row.finalPriceKopecks,
                    150001
                );

                assert.equal(
                    row.hourlyAgreement,
                    null
                );

                assert.equal(
                    row.hourlySettlement,
                    null
                );

                assert.equal(
                    row.settledPriceKopecks,
                    null
                );

                assert.equal(
                    getOrderPayablePriceKopecks(row),
                    150001
                );
            }
        );

        await t.test(
            "SQL соответствует реальной модели Sequelize",
            async () => {
                orm = new Sequelize(
                    "unused_schema",
                    "unused_user",
                    "unused_password",
                    {
                        dialect: "mysql",
                        logging: false,
                    }
                );

                const Order =
                    require("../../models/Order")(orm);

                const attributes =
                    Order.getAttributes();

                const fields = [
                    ["hourlyAgreement", "json", "JSON"],
                    ["hourlySettlement", "json", "JSON"],
                    ["settledPriceKopecks", "int", "INTEGER"],
                ];

                for (const [
                    field,
                    sqlType,
                    modelType,
                ] of fields) {
                    const [[column]] =
                        await connection.execute(`
                            SELECT
                                DATA_TYPE AS dataType,
                                IS_NULLABLE AS nullable,
                                COLUMN_DEFAULT AS defaultValue

                            FROM information_schema.COLUMNS

                            WHERE TABLE_SCHEMA = DATABASE()
                              AND TABLE_NAME = ?
                              AND COLUMN_NAME = ?
                        `, [TABLE, field]);

                    assert.ok(
                        column,
                        `Отсутствует колонка ${field}`
                    );

                    assert.equal(
                        column.dataType,
                        sqlType
                    );

                    assert.equal(
                        column.nullable,
                        "YES"
                    );

                    assert.equal(
                        column.defaultValue,
                        null
                    );

                    assert.equal(
                        attributes[field].field,
                        field
                    );

                    assert.equal(
                        attributes[field].type.key,
                        modelType
                    );

                    assert.equal(
                        attributes[field].allowNull,
                        true
                    );
                }
            }
        );

        const agreement = buildHourlyAgreement({
            agreedPriceKopecks: 300000,

            serviceDetails: {
                pricingCalculator: "cargo_hourly",
                pricingMinimumHours: 2,
                pricingFirstHourPrice: 1500,
                pricingNextHourPrice: 1000,
                pricingConfigVersion: 1,
            },
        });

        const START =
            "2026-11-29T10:00:00.000Z";

        const END =
            "2026-11-29T13:00:00.000Z";

        const settlement = buildHourlyPayablePrice({
            agreement,

            agreedPriceKopecks: 380000,

            workStartedAt: START,

            workEndedAt: END,
        });

        await t.test(
            "сохраняет условия и окончательную стоимость",
            async () => {
                await connection.execute(`
                    INSERT INTO ${TABLE} (
                        id,

                        finalPriceKopecks,

                        proposedSum,

                        hourlyAgreement,

                        hourlySettlement,

                        settledPriceKopecks,

                        workStartedAt,

                        workEndedAt
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                `, [
                    2,

                    380000,

                    3800,

                    JSON.stringify(agreement),

                    JSON.stringify(settlement),

                    settlement.payablePriceKopecks,

                    new Date(START),

                    new Date(END),
                ]);

                const [[raw]] =
                    await connection.execute(`
                        SELECT *
                        FROM ${TABLE}
                        WHERE id = ?
                    `, [2]);

                const row = readOrder(raw);

                assert.deepEqual(
                    row.hourlyAgreement,
                    agreement
                );

                assert.deepEqual(
                    row.hourlySettlement,
                    settlement
                );

                assert.equal(
                    row.finalPriceKopecks,
                    380000
                );

                assert.equal(
                    row.settledPriceKopecks,
                    500000
                );

                assert.equal(
                    getOrderPayablePriceKopecks(row),
                    500000
                );
            }
        );

        await t.test(
            "расчёт сохраняется между подключениями",
            async () => {
                peer =
                    await mysql.createConnection(DB);

                await verifyDatabase(peer);

                const [[raw]] =
                    await peer.execute(`
                        SELECT *
                        FROM ${TABLE}
                        WHERE id = ?
                    `, [2]);

                const row = readOrder(raw);

                assert.deepEqual(
                    row.hourlySettlement,
                    settlement
                );

                assert.equal(
                    getOrderPayablePriceKopecks(row),
                    500000
                );
            }
        );

        await t.test(
            "обнаруживает повреждение итоговой стоимости",
            async () => {
                await connection.beginTransaction();

                try {
                    await connection.execute(`
                        UPDATE ${TABLE}

                        SET settledPriceKopecks = ?

                        WHERE id = ?
                    `, [500001, 2]);

                    const [[raw]] =
                        await connection.execute(`
                            SELECT *
                            FROM ${TABLE}
                            WHERE id = ?
                        `, [2]);

                    assert.throws(() =>
                        getOrderPayablePriceKopecks(
                            readOrder(raw)
                        )
                    );
                } finally {
                    await connection.rollback();
                }
            }
        );

        await t.test(
            "после rollback сохраняется корректная сумма",
            async () => {
                const [[raw]] =
                    await connection.execute(`
                        SELECT *
                        FROM ${TABLE}
                        WHERE id = ?
                    `, [2]);

                assert.equal(
                    getOrderPayablePriceKopecks(
                        readOrder(raw)
                    ),
                    500000
                );
            }
        );

    } finally {
        if (peer) {
            await peer.end();
        }

        if (orm) {
            await orm.close();
        }

        if (connection) {
            try {
                if (verified) {
                    await connection.query(
                        `DROP TABLE IF EXISTS ${TABLE}`
                    );
                }
            } finally {
                await connection.end();
            }
        }
    }
});
