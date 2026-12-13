"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Sequelize, DataTypes } = require("sequelize");
const crypto = require("node:crypto");

const sequelize = new Sequelize(
    "cc_chat_test_only",
    "cc_chat_test",
    "cc_chat_test_local_only",
    {
        host: "127.0.0.1",
        port: 13316,
        dialect: "mysql",
        logging: false,
    }
);

const models = { sequelize };

const names = [
    "User",
    "AuthSession",
    "PushToken",
    "ActionLog",
    "PepEnrollment",
    "ExpressSavedAddress",
];

const tables = [];

for (const name of names) {
    const model = require(
        `../../models/${name}`
    )(sequelize, DataTypes);

    model.tableName =
        "cc_deletion_test_" + name.toLowerCase();

    models[name] = model;
    tables.push(model.tableName);
}

const modelsPath = require.resolve("../../models");

require.cache[modelsPath] = {
    id: modelsPath,
    filename: modelsPath,
    loaded: true,
    exports: models,
};

const query = sequelize.query.bind(sequelize);

sequelize.query = (sql, options) => {
    if (typeof sql === "string") {
        sql = sql.replace(
            /\bpayment_notification_preferences\b/g,
            "cc_deletion_test_preferences"
        );
    }

    return query(sql, options);
};

const { terminateAccountAccess } =
    require("../../services/accountDeletionAccessService");

const { revokeAccountSignature } =
    require("../../services/accountDeletionSignatureService");

const { anonymizeAccountProfile } =
    require("../../services/accountDeletionProfileService");

test("Account deletion: real MySQL profile and access lifecycle",
    async () => {
        let verified = false;
        const createdTables = [];

        try {
            const [[identity]] = await sequelize.query(`
                SELECT
                    @@hostname AS hostname,
                    DATABASE() AS dbName,
                    CURRENT_USER() AS loginName
            `);

            assert.equal(
                identity.hostname,
                "cc-chat-mysql-test"
            );

            assert.equal(
                identity.dbName,
                "cc_chat_test_only"
            );

            assert.match(
                identity.loginName,
                /^cc_chat_test@/
            );

            verified = true;

            const [existing] = await sequelize.query(`
                SELECT TABLE_NAME AS tableName
                FROM information_schema.TABLES
                WHERE TABLE_SCHEMA = DATABASE()
            `);

            for (const name of [
                ...tables,
                "cc_deletion_test_preferences",
            ]) {
                assert.equal(
                    existing.some(
                        row => row.tableName === name
                    ),
                    false,
                    `Test table already exists: ${name}`
                );
            }

            for (const name of names) {
                createdTables.push(
                    models[name].tableName
                );
                await models[name].sync();
            }

            createdTables.push(
                "cc_deletion_test_preferences"
            );

            await sequelize.query(`
                CREATE TABLE cc_deletion_test_preferences (
                    user_id INT PRIMARY KEY
                )
            `);

            const phone = "79990000042";
            const now = new Date();
            const future = new Date(
                Date.now() + 86400000
            );

            const user = await models.User.create({
                username: "Synthetic user",
                phone,
                password: "synthetic-password",
                avatar: "/uploads/avatars/1.jpg",
                locationAddress: "Synthetic address",
                locationLat: 44.9,
                locationLng: 34.1,
                subscription_type: "premium",
                subscription_expires_at: future,
                autoCommissionProvider: "tbank",
            });

            const userId = user.id;
            const adminId = 9999;
            const requestId = "1";

            await models.AuthSession.create({
                userId,
                scope: "user",
                tokenHash: crypto
                    .randomBytes(32).toString("hex"),
                expiresAt: future,
                absoluteExpiresAt: future,
            });

            await models.PushToken.create({
                userId,
                token: "synthetic-push-token",
                tokenHash: crypto
                    .randomBytes(32).toString("hex"),
                platform: "ios",
                isActive: true,
            });

            await models.ExpressSavedAddress.create({
                userId,
                address: "Synthetic saved address",
                lat: 44.9,
                lng: 34.1,
            });

            await models.PepEnrollment.create({
                userId,
                agreementId: 1,
                verificationId: 1,
                bootstrapSignatureId: 1,
                bootstrapChallengeId: 1,
                policyCode: "test",
                policyVersion: "1.0",
                policySha256: "a".repeat(64),
                phoneFingerprint: "b".repeat(64),
                activatedAt: now,
                expiresAt: future,
            });

            await sequelize.query(`
                INSERT INTO cc_deletion_test_preferences
                    (user_id)
                VALUES (:userId)
            `, {
                replacements: { userId },
            });

            await sequelize.transaction(
                async transaction => {
                    await terminateAccountAccess({
                        userId,
                        adminId,
                        requestId,
                        transaction,
                    });

                    await revokeAccountSignature({
                        userId,
                        adminId,
                        requestId,
                        transaction,
                    });
                }
            );

            await user.reload();

            assert.equal(
                user.accountDeletionState,
                "deleting"
            );

            assert.equal(
                user.autoCommissionProvider,
                "none"
            );

            assert.equal(
                await models.AuthSession.count({
                    where: {
                        userId,
                        revokedAt: null,
                    },
                }),
                0
            );

            assert.equal(
                await models.PushToken.count({
                    where: {
                        userId,
                        isActive: true,
                    },
                }),
                0
            );

            const enrollment =
                await models.PepEnrollment.findOne({
                    where: { userId },
                });

            assert.ok(enrollment.revokedAt);

            await sequelize.transaction(
                transaction =>
                    anonymizeAccountProfile({
                        userId,
                        transaction,
                    })
            );

            await user.reload();

            assert.equal(user.phone, null);
            assert.equal(
                user.username,
                "Удалённый пользователь"
            );
            assert.equal(user.role, "banned");
            assert.equal(user.avatar, null);
            assert.equal(user.locationAddress, null);
            assert.equal(user.locationLat, null);
            assert.equal(user.locationLng, null);
            assert.equal(
                user.subscription_type,
                "standard"
            );

            assert.notEqual(
                user.password,
                "synthetic-password"
            );

            assert.equal(
                await models.PushToken.count({
                    where: { userId },
                }),
                0
            );

            assert.equal(
                await models.ExpressSavedAddress.count({
                    where: { userId },
                }),
                0
            );

            const [[preferences]] =
                await sequelize.query(`
                    SELECT COUNT(*) AS count
                    FROM cc_deletion_test_preferences
                    WHERE user_id = :userId
                `, {
                    replacements: { userId },
                });

            assert.equal(
                Number(preferences.count),
                0
            );

            // Историческая запись ПЭП сохраняется.
            assert.equal(
                await models.PepEnrollment.count({
                    where: { userId },
                }),
                1
            );

            // Освобождённый телефон можно использовать
            // для новой учётной записи.
            const replacement =
                await models.User.create({
                    username: "New synthetic user",
                    phone,
                    password: "new-synthetic-password",
                });

            assert.notEqual(
                replacement.id,
                userId
            );

            // Повторная очистка безопасна.
            await sequelize.transaction(
                transaction =>
                    anonymizeAccountProfile({
                        userId,
                        transaction,
                    })
            );

            await replacement.reload();

            assert.equal(
                replacement.phone,
                phone
            );

            assert.equal(
                await models.ActionLog.count({
                    where: {
                        entityId: userId,
                        actionType:
                            "account_deletion_access_terminated",
                    },
                }),
                1
            );

            console.log(
                "OK: access, PEP, profile, phone reuse"
            );

        } finally {
            try {
                if (verified) {
                    for (const table of
                        createdTables.reverse()) {
                        assert.match(
                            table,
                            /^cc_deletion_test_[a-z]+$/
                        );

                        await sequelize.query(
                            `DROP TABLE IF EXISTS \`${table}\``
                        );
                    }
                }
            } finally {
                await sequelize.close();
            }
        }
    }
);
