"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    loadIsolatedService,
} = require("./helpers/loadIsolatedService");

const rules = require(
    "../services/tbankSbpAccountNotificationRules"
);

function setup(options = {}) {
    const calls = [];

    const body = {
        Status: "ACTIVE",
        Success: true,
        RequestKey: "12345678901234567890",
        AccountToken: "PRIVATE_ACCOUNT_TOKEN",
        ...options.body,
    };

    const binding = {
        user_id: 1,
        payment_intent_id: 101,
        provider_payment_id: "12345",
        binding_status: "pending",
        payment_status: "succeeded",
        provider_status: "CONFIRMED",
        ...options.binding,
    };

    const service = loadIsolatedService(
        "tbankSbpAccountNotificationService.js",
        {
            sequelize: {
                QueryTypes: {
                    SELECT: "SELECT",
                },
            },

            "../models": {
                sequelize: {
                    async query() {
                        calls.push("query");

                        return options.notFound
                            ? []
                            : [binding];
                    },
                },
            },

            "../config/tbankClient": {
                verifyNotificationToken() {
                    return !options.invalidSignature;
                },
            },

            "./tbankSbpAccountNotificationRules":
                rules,

            "./tbankSbpService": {
                async getSbpBindingState(params) {
                    calls.push("bank");

                    assert.equal(
                        params.requestKey,
                        "12345678901234567890"
                    );

                    return options.bankResponse || {
                        Success: true,
                        Status: "ACTIVE",
                    };
                },
            },

            "./tbankSbpAccountService": {
                async saveConfirmedSbpAccount(params) {
                    calls.push("save");

                    assert.equal(params.userId, 1);

                    assert.equal(
                        params.paymentIntentId,
                        101
                    );

                    assert.equal(
                        params.paymentId,
                        "12345"
                    );

                    assert.equal(
                        params.accountToken,
                        "PRIVATE_ACCOUNT_TOKEN"
                    );

                    return {
                        saved: true,
                        status: "active",
                    };
                },
            },

            "./tbankSbpBankRevocationService": {
                async revokeBankSbpBinding(params) {
                    calls.push("revoke");

                    assert.equal(params.userId, 1);

                    return { revoked: true };
                },
            },
        }
    );

    return {
        service,
        body,
        calls,
        run() {
            return service
                .processSbpAccountNotification(body);
        },
    };
}

test("SBP account webhook: saves verified active binding", async () => {
    const { run, calls } = setup();

    assert.deepEqual(await run(), {
        handled: true,
        saved: true,
        status: "active",
    });

    assert.deepEqual(calls, [
        "query",
        "bank",
        "save",
    ]);
});

test("SBP account webhook: rejects invalid signature", async () => {
    const { run, calls } = setup({
        invalidSignature: true,
    });

    await assert.rejects(run());

    assert.deepEqual(calls, []);
});

test("SBP account webhook: waits for late RequestKey", async () => {
    const { run, calls } = setup({
        notFound: true,
    });

    await assert.rejects(run());

    assert.deepEqual(calls, ["query"]);
});

test("SBP account webhook: waits for confirmed payment", async () => {
    const { run, calls } = setup({
        binding: {
            payment_status: "pending",
        },
    });

    await assert.rejects(run());

    assert.deepEqual(calls, ["query"]);
});

test("SBP account webhook: rejects inactive bank state", async () => {
    const { run, calls } = setup({
        bankResponse: {
            Success: true,
            Status: "INACTIVE",
        },
    });

    await assert.rejects(run());

    assert.deepEqual(calls, [
        "query",
        "bank",
    ]);
});

test("SBP account webhook: rejects unconfirmed bank state", async () => {
    const { run, calls } = setup({
        bankResponse: {
            Success: true,
        },
    });

    await assert.rejects(run());

    assert.equal(
        calls.includes("save"),
        false
    );
});

test("SBP account webhook: rejects conflicting bank token", async () => {
    const { run, calls } = setup({
        bankResponse: {
            Success: true,
            Status: "ACTIVE",
            AccountToken: "OTHER_TOKEN",
        },
    });

    await assert.rejects(run());

    assert.equal(
        calls.includes("save"),
        false
    );
});

test("SBP account webhook: processes bank revocation", async () => {
    const { run, calls } = setup({
        body: {
            Status: "INACTIVE",
        },
    });

    assert.deepEqual(await run(), {
        handled: true,
        status: "revoked",
    });

    assert.deepEqual(calls, [
        "query",
        "revoke",
    ]);
});

test("SBP account webhook: never restores revoked binding", async () => {
    const { run, calls } = setup({
        binding: {
            binding_status: "revoked",
        },
    });

    assert.equal(
        (await run()).status,
        "revoked"
    );

    assert.deepEqual(calls, ["query"]);
});

test("SBP account webhook: rejects missing token", async () => {
    const { run, calls } = setup({
        body: {
            AccountToken: null,
        },
    });

    await assert.rejects(run());

    assert.deepEqual(calls, []);
});

test("SBP account webhook: rejects invalid RequestKey", async () => {
    const { run, calls } = setup({
        body: {
            RequestKey: "invalid",
        },
    });

    await assert.rejects(run());

    assert.deepEqual(calls, []);
});

test("SBP account webhook: rejects unsuccessful ACTIVE notification", async () => {
    const { run, calls } = setup({
        body: {
            Success: false,
        },
    });

    await assert.rejects(run());

    assert.deepEqual(calls, []);
});

test("SBP account webhook: does not expose bank token", async () => {
    const { run, body } = setup();

    const result = await run();

    assert.equal(
        JSON.stringify(result).includes(
            body.AccountToken
        ),
        false
    );
});

test("SBP notification rules: ignores ordinary payments", () => {
    assert.equal(
        rules.isSbpAccountNotification({
            Status: "CONFIRMED",
            PaymentId: "12345",
        }),
        false
    );
});

test("SBP notification rules: ignores card binding", () => {
    assert.equal(
        rules.isSbpAccountNotification({
            NotificationType: "LINKCARD",
            Status: "ACTIVE",
            RequestKey: "12345",
        }),
        false
    );
});
