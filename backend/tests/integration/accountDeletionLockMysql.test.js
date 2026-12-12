"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const mysql = require("mysql2/promise");
const { randomUUID } = require("node:crypto");

const DB = Object.freeze({
    host: "127.0.0.1",
    port: 13316,
    user: "cc_chat_test",
    password: "cc_chat_test_local_only",
    database: "cc_chat_test_only",
    connectTimeout: 5000,
});

async function connect() {
    const db = await mysql.createConnection(DB);

    try {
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

        return db;
    } catch (error) {
        await db.end();
        throw error;
    }
}

async function acquire(db, name) {
    const [[row]] = await db.execute(
        "SELECT GET_LOCK(?, 0) AS acquired",
        [name]
    );

    return Number(row.acquired);
}

async function release(db, name) {
    const [[row]] = await db.execute(
        "SELECT RELEASE_LOCK(?) AS released",
        [name]
    );

    return Number(row.released);
}

async function owns(db, name) {
    const [[row]] = await db.execute(`
        SELECT
            IS_USED_LOCK(?) = CONNECTION_ID()
            AS owned
    `, [name]);

    return Number(row.owned) === 1;
}

test("Account deletion MySQL execution locks", async t => {
    const first = await connect();

    let second;

    const prefix =
        "cc:test:deletion:" + randomUUID();

    const locks = [];

    function lockName(suffix) {
        const name = `${prefix}:${suffix}`;
        locks.push(name);
        return name;
    }

    try {
        second = await connect();

        await t.test(
            "Two connections cannot own one account lock",
            async () => {
                const name = lockName("1");

                assert.equal(
                    await acquire(first, name),
                    1
                );

                assert.equal(
                    await acquire(second, name),
                    0
                );

                assert.equal(
                    await owns(first, name),
                    true
                );

                assert.equal(
                    await owns(second, name),
                    false
                );

                assert.equal(
                    await release(first, name),
                    1
                );
            }
        );

        await t.test(
            "Another administrator can resume after release",
            async () => {
                const name = lockName("2");

                assert.equal(
                    await acquire(first, name),
                    1
                );

                assert.equal(
                    await release(first, name),
                    1
                );

                assert.equal(
                    await acquire(second, name),
                    1
                );

                assert.equal(
                    await owns(second, name),
                    true
                );

                assert.equal(
                    await release(second, name),
                    1
                );
            }
        );

        await t.test(
            "Different accounts have independent locks",
            async () => {
                const a = lockName("3");
                const b = lockName("4");

                assert.equal(
                    await acquire(first, a),
                    1
                );

                assert.equal(
                    await acquire(second, b),
                    1
                );

                assert.equal(
                    await release(first, a),
                    1
                );

                assert.equal(
                    await release(second, b),
                    1
                );
            }
        );

        await t.test(
            "Lost lock ownership is detected",
            async () => {
                const name = lockName("5");

                assert.equal(
                    await acquire(first, name),
                    1
                );

                assert.equal(
                    await owns(first, name),
                    true
                );

                await release(first, name);

                assert.equal(
                    await owns(first, name),
                    false
                );
            }
        );

        await t.test(
            "Connection termination releases account lock",
            async () => {
                const name = lockName("6");

                const temporary = await connect();

                try {
                    assert.equal(
                        await acquire(temporary, name),
                        1
                    );

                    assert.equal(
                        await acquire(second, name),
                        0
                    );
                } finally {
                    temporary.destroy();
                }

                const [[row]] = await second.execute(
                    "SELECT GET_LOCK(?, 5) AS acquired",
                    [name]
                );

                assert.equal(
                    Number(row.acquired),
                    1
                );

                assert.equal(
                    await owns(second, name),
                    true
                );

                assert.equal(
                    await release(second, name),
                    1
                );
            }
        );
    } finally {
        for (const name of locks) {
            await release(first, name);

            if (second) {
                await release(second, name);
            }
        }

        await first.end();

        if (second) {
            await second.end();
        }
    }
});
