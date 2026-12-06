"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    loadIsolatedService,
} = require("./helpers/loadIsolatedService");

function setup(options = {}) {
    const calls = [];

    const method = {
        id: 77,
        status: "active",
        revoked_at: null,
        ...options.method,
    };

    const service = loadIsolatedService(
        "tbankSbpAccountManagementService.js",
        {
            sequelize: {
                QueryTypes: {
                    SELECT: "SELECT",
                },
            },

            "../models": {
                User: {
                    async findByPk(id, params) {
                        calls.push({
                            method: "lockUser",
                            id,
                            params,
                        });

                        return options.noUser
                            ? null
                            : { id: 1 };
                    },
                },

                sequelize: {
                    async transaction(callback) {
                        const transaction = {
                            LOCK: {
                                UPDATE: "UPDATE",
                            },
                        };

                        return callback(transaction);
                    },

                    async query(sql, params) {
                        calls.push({ sql, params });

                        if (
                            sql.includes("SELECT") &&
                            sql.includes(
                                "FROM user_payment_methods"
                            )
                        ) {
                            if (
                                sql.includes("ORDER BY")
                            ) {
                                return options.list || [];
                            }

                            return options.foreign
                                ? []
                                : [method];
                        }

                        if (
                            sql.includes(
                                "UPDATE user_payment_methods"
                            )
                        ) {
                            method.status = "revoked";
                            method.revoked_at = new Date();

                            return [];
                        }

                        if (
                            sql.includes(
                                "UPDATE tbank_sbp_binding_intents"
                            )
                        ) {
                            return [];
                        }

                        throw new Error(
                            "Unexpected SQL"
                        );
                    },
                },
            },
        }
    );

    return { service, calls, method };
}

const input = {
    userId: 1,
    paymentMethodId: 77,
};

function updates(calls) {
    return calls.filter(c =>
        /^\s*UPDATE\s/.test(c.sql || "")
    );
}

test("SBP management: revokes saved account", async () => {
    const { service, method, calls } = setup();

    const result =
        await service.revokeSavedSbpAccount(input);

    assert.equal(result.success, true);
    assert.equal(result.revoked, true);
    assert.equal(result.alreadyRevoked, false);
    assert.equal(method.status, "revoked");
    assert.equal(updates(calls).length, 2);
});

test("SBP management: clears encrypted token", async () => {
    const { service, calls } = setup();

    await service.revokeSavedSbpAccount(input);

    const update = updates(calls).find(c =>
        c.sql.includes(
            "UPDATE user_payment_methods"
        )
    );

    assert.match(
        update.sql,
        /account_token_encrypted\s*=\s*NULL/
    );
});

test("SBP management: preserves token fingerprint", async () => {
    const { service, calls } = setup();

    await service.revokeSavedSbpAccount(input);

    const update = updates(calls).find(c =>
        c.sql.includes(
            "UPDATE user_payment_methods"
        )
    );

    assert.equal(
        update.sql.includes("token_fingerprint"),
        false
    );
});

test("SBP management: rejects foreign account", async () => {
    const { service, calls } = setup({
        foreign: true,
    });

    await assert.rejects(
        service.revokeSavedSbpAccount(input),
        { httpStatus: 404 }
    );

    assert.equal(updates(calls).length, 0);
});

test("SBP management: rejects missing user", async () => {
    const { service, calls } = setup({
        noUser: true,
    });

    await assert.rejects(
        service.revokeSavedSbpAccount(input),
        { httpStatus: 404 }
    );

    assert.equal(updates(calls).length, 0);
});

test("SBP management: repeated revocation is idempotent", async () => {
    const { service, calls } = setup();

    await service.revokeSavedSbpAccount(input);

    const result =
        await service.revokeSavedSbpAccount(input);

    assert.equal(result.alreadyRevoked, true);
    assert.equal(updates(calls).length, 2);
});

test("SBP management: revokes unfinished binding attempts", async () => {
    const { service, calls } = setup();

    await service.revokeSavedSbpAccount(input);

    const update = updates(calls).find(c =>
        c.sql.includes(
            "UPDATE tbank_sbp_binding_intents"
        )
    );

    assert.match(
        update.sql,
        /status IN \('creating', 'pending'\)/
    );

    assert.equal(
        update.params.replacements.userId,
        "1"
    );

    assert.equal(
        update.params.replacements.methodId,
        "77"
    );
});

test("SBP management: uses one transaction", async () => {
    const { service, calls } = setup();

    await service.revokeSavedSbpAccount(input);

    const writes = updates(calls);

    assert.ok(writes[0].params.transaction);

    assert.equal(
        writes[0].params.transaction,
        writes[1].params.transaction
    );
});

test("SBP management: locks user before changing account", async () => {
    const { service, calls } = setup();

    await service.revokeSavedSbpAccount(input);

    assert.equal(
        calls[0].method,
        "lockUser"
    );

    assert.equal(
        calls[0].params.lock,
        "UPDATE"
    );
});

test("SBP management: lists only public account fields", async () => {
    const { service, calls } = setup({
        list: [
            {
                id: 77,
                bank_name: "Test bank",
                nspk_bank_id: "100000000111",
                created_at: new Date(),
                account_token_encrypted: "secret",
                token_fingerprint: "secret",
                AccountToken: "secret",
            },
        ],
    });

    const result =
        await service.listSavedSbpAccounts({
            userId: 1,
        });

    assert.equal(result.length, 1);
    assert.equal(result[0].id, "77");
    assert.equal(result[0].methodType, "sbp");
    assert.equal(result[0].bankName, "Test bank");

    assert.equal(
        JSON.stringify(result).includes("secret"),
        false
    );

    assert.match(
        calls[0].sql,
        /status = 'active'/
    );

    assert.match(
        calls[0].sql,
        /revoked_at IS NULL/
    );
});

test("SBP management: rejects invalid account identifiers", async () => {
    const { service, calls } = setup();

    for (const id of [
        null,
        0,
        -1,
        "invalid",
        "18446744073709551616",
        Number.MAX_SAFE_INTEGER + 1,
    ]) {
        await assert.rejects(
            service.revokeSavedSbpAccount({
                userId: 1,
                paymentMethodId: id,
            }),
            { httpStatus: 400 }
        );
    }

    assert.equal(calls.length, 0);
});

test("SBP management: preserves large database identifiers", async () => {
    const { service, calls } = setup();

    const id = "9007199254740993";

    await service.revokeSavedSbpAccount({
        userId: 1,
        paymentMethodId: id,
    });

    const update = updates(calls)[0];

    assert.equal(
        update.params.replacements.methodId,
        id
    );
});
