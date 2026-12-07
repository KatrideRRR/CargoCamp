"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const mysql = require("mysql2/promise");

const {
    loadIsolatedService,
} = require("../helpers/loadIsolatedService");

const cryptoService =
    require("../../services/paymentTokenCrypto");

test("Multiple saved cards with real MySQL", async () => {
    const db = await mysql.createConnection({
        host: "127.0.0.1",
        port: 13316,
        user: "cc_chat_test",
        password: "cc_chat_test_local_only",
        database: "cc_chat_test_only",
        connectTimeout: 5000,
    });

    const previousKey =
        process.env.PAYMENT_TOKEN_ENCRYPTION_KEY;

    try {
        const [[identity]] = await db.query(`
            SELECT
                @@hostname AS host,
                DATABASE() AS db,
                CURRENT_USER() AS account
        `);

        assert.equal(
            identity.host,
            "cc-chat-mysql-test"
        );

        assert.equal(
            identity.db,
            "cc_chat_test_only"
        );

        assert.match(
            identity.account,
            /^cc_chat_test@/
        );

        process.env.PAYMENT_TOKEN_ENCRYPTION_KEY =
            "ab".repeat(32);

        const tables = {
            users: "cc_multi_card_users",
            user_payment_methods:
                "cc_multi_card_methods",
            tbank_card_bind_attempts:
                "cc_multi_card_attempts",
        };

        // Временные таблицы существуют только
        // в рамках данного соединения.
        await db.query(`
            CREATE TEMPORARY TABLE cc_multi_card_users (
                id INT PRIMARY KEY,
                tbankCardId VARCHAR(128) NULL,
                tbankRebillId VARCHAR(128) NULL,
                tbankCardMask VARCHAR(32) NULL,
                tbankCardBoundAt DATETIME(3) NULL,
                autoCommissionProvider VARCHAR(16)
                    NOT NULL DEFAULT 'none',
                tbank_binding_generation
                    BIGINT UNSIGNED NOT NULL DEFAULT 0
            ) ENGINE=InnoDB
        `);

        const migration = fs.readFileSync(
            path.resolve(
                __dirname,
                "../../migrations/041_user_payment_methods.sql"
            ),
            "utf8"
        );

        const schema = migration
            .split(
                "CREATE TABLE IF NOT EXISTS tbank_sbp_binding_intents"
            )[0]
            .replace(
                "CREATE TABLE IF NOT EXISTS user_payment_methods",
                "CREATE TEMPORARY TABLE cc_multi_card_methods"
            );

        await db.query(schema);

        await db.query(`
            ALTER TABLE cc_multi_card_methods
            MODIFY COLUMN status ENUM(
                'active',
                'revoked',
                'invalid',
                'removing'
            ) NOT NULL DEFAULT 'active'
        `);

        await db.query(`
            CREATE TEMPORARY TABLE cc_multi_card_attempts (
                payment_id VARCHAR(128) PRIMARY KEY,
                user_id INT NOT NULL,
                confirmed TINYINT NOT NULL DEFAULT 0
            ) ENGINE=InnoDB
        `);

        await db.query(`
            INSERT INTO cc_multi_card_users (
                id,
                tbankCardId,
                tbankRebillId,
                tbankCardMask,
                tbankCardBoundAt,
                autoCommissionProvider
            )
            VALUES
                (7, 'card-1', 'token-1', NULL,
                 CURRENT_TIMESTAMP(3), 'tbank'),
                (8, NULL, NULL, NULL, NULL, 'none')
        `);

        const bankCalls = [];

        let bankCards = [
            {
                CardId: "card-1",
                Status: "A",
                Pan: "220000******1234",
            },
            {
                CardId: "card-2",
                Status: "A",
                Pan: "220000******9876",
            },
        ];

        const sequelize = {
            async transaction(callback) {
                await db.beginTransaction();

                try {
                    const result = await callback({
                        LOCK: { UPDATE: "UPDATE" },
                    });

                    await db.commit();

                    return result;
                } catch (error) {
                    await db.rollback();
                    throw error;
                }
            },

            async query(sql, options) {
                const values = [];

                const prepared = sql
                    .replace(
                        /\b(FROM|UPDATE|INTO|JOIN)\s+([A-Za-z_][A-Za-z0-9_]*)\b/g,
                        (_, operation, table) => {
                            assert.ok(
                                Object.hasOwn(tables, table),
                                "Unexpected SQL table: " + table
                            );

                            return operation + " " +
                                tables[table];
                        }
                    )
                    .replace(
                        /:([A-Za-z_][A-Za-z0-9_]*)/g,
                        (_, key) => {
                            assert.ok(
                                Object.hasOwn(
                                    options.replacements,
                                    key
                                )
                            );

                            values.push(
                                options.replacements[key]
                            );

                            return "?";
                        }
                    );

                const [result] = await db.execute(
                    prepared,
                    values
                );

                return result;
            },
        };

        const User = {
            async findByPk(id) {
                const [rows] = await db.execute(
                    `SELECT *
                     FROM cc_multi_card_users
                     WHERE id = ?
                     FOR UPDATE`,
                    [id]
                );

                const user = rows[0];

                if (!user) return null;

                user.update = async function (values) {
                    const allowed = [
                        "tbankCardId",
                        "tbankRebillId",
                        "tbankCardMask",
                        "tbankCardBoundAt",
                        "autoCommissionProvider",
                    ];

                    const keys = Object.keys(values);

                    assert.ok(
                        keys.every(key =>
                            allowed.includes(key)
                        )
                    );

                    await db.execute(
                        `UPDATE cc_multi_card_users
                         SET ${keys.map(key =>
                            `${key} = ?`
                         ).join(", ")}
                         WHERE id = ?`,
                        [
                            ...Object.values(values),
                            user.id,
                        ]
                    );

                    Object.assign(user, values);
                };

                return user;
            },
        };

        const service = loadIsolatedService(
            "tbankSavedCardService.js",
            {
                sequelize: {
                    QueryTypes: { SELECT: "SELECT" },
                },

                "../models": { sequelize, User },

                "./paymentTokenCrypto": cryptoService,

                "../config/tbankClient": {
                    async requestTBank(method, params) {
                        bankCalls.push({
                            method,
                            params,
                        });

                        assert.equal(
                            params.CustomerKey,
                            "cargocamp_7"
                        );

                        if (method === "GetCardList") {
                            return bankCards;
                        }

                        if (method === "RemoveCard") {
                            bankCards =
                                bankCards.filter(card =>
                                    card.CardId !== params.CardId
                                );

                            return { Success: true };
                        }

                        assert.fail("Unexpected bank method");
                    },
                },
            }
        );

        // Старая карта переносится без повторной
        // привязки и сохраняет автосписание.
        let cards = await service.listSavedCards(7);

        assert.equal(cards.length, 1);
        assert.equal(cards[0].mask, "•••• 1234");
        assert.equal(cards[0].selected, true);

        const firstId = cards[0].id;

        // Вторая карта не заменяет первую.
        await sequelize.transaction(async transaction => {
            const user = await User.findByPk(7);

            await service.saveConfirmedCard({
                user,
                transaction,
                cardId: "card-2",
                rebillId: "token-2",
                cardMask: "•••• 9876",
                consentAt: new Date(),
            });
        });

        cards = await service.listSavedCards(7);

        assert.equal(cards.length, 2);
        assert.equal(cards[0].selected, true);
        assert.equal(cards[1].selected, false);

        const secondId = cards[1].id;

        // Проверка реального шифрования.
        const [stored] = await db.query(`
            SELECT provider_rebill_id_encrypted
            FROM cc_multi_card_methods
            ORDER BY id
        `);

        assert.equal(stored.length, 2);

        for (const row of stored) {
            assert.match(
                row.provider_rebill_id_encrypted,
                /^v1\./
            );

            assert.ok(
                !row.provider_rebill_id_encrypted
                    .includes("token-")
            );
        }

        // Чужая карта недоступна.
        await assert.rejects(
            service.selectAutoPaymentCard({
                userId: 8,
                paymentMethodId: secondId,
            })
        );

        await assert.rejects(
            service.removeSavedCard({
                userId: 8,
                paymentMethodId: secondId,
            })
        );

        // Переключение автосписания.
        cards = await service.selectAutoPaymentCard({
            userId: 7,
            paymentMethodId: secondId,
        });

        assert.equal(cards[0].selected, false);
        assert.equal(cards[1].selected, true);

        const [[selected]] = await db.query(`
            SELECT *
            FROM cc_multi_card_users
            WHERE id = 7
        `);

        assert.equal(selected.tbankCardId, "card-2");
        assert.equal(selected.tbankRebillId, "token-2");

        // Удаление первой карты не затрагивает вторую.
        await service.removeSavedCard({
            userId: 7,
            paymentMethodId: firstId,
        });

        cards = await service.listSavedCards(7);

        assert.equal(cards.length, 1);
        assert.equal(cards[0].selected, true);

        // Удаление выбранной карты отключает автосписание.
        await service.removeSavedCard({
            userId: 7,
            paymentMethodId: secondId,
        });

        assert.deepEqual(
            await service.listSavedCards(7),
            []
        );

        const [[finalUser]] = await db.query(`
            SELECT *
            FROM cc_multi_card_users
            WHERE id = 7
        `);

        assert.equal(
            finalUser.autoCommissionProvider,
            "none"
        );

        assert.equal(finalUser.tbankRebillId, null);

        const [[remaining]] = await db.query(`
            SELECT COUNT(*) AS total
            FROM cc_multi_card_methods
            WHERE provider_rebill_id_encrypted IS NOT NULL
        `);

        assert.equal(Number(remaining.total), 0);

        assert.equal(
            bankCalls.filter(call =>
                call.method === "RemoveCard"
            ).length,
            2
        );

    } finally {
        if (previousKey === undefined) {
            delete process.env.PAYMENT_TOKEN_ENCRYPTION_KEY;
        } else {
            process.env.PAYMENT_TOKEN_ENCRYPTION_KEY =
                previousKey;
        }

        await db.end();
    }
});
