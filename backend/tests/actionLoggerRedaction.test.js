"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const fs = require("node:fs");
const path = require("node:path");

function setup() {
    const calls = [];

    const source = fs.readFileSync(
        path.resolve(
            __dirname,
            "../utils/actionLogger.js"
        ),
        "utf8"
    );

    const module = { exports: {} };

    const dependencies = {
        "../services/adminNotificationService": {
            notifySystemError() {},
        },

        "./sensitiveDataRedaction":
            require("../utils/sensitiveDataRedaction"),
    };

    const factory = new Function(
        "require",
        "module",
        source
    );

    factory(
        name => {
            if (!(name in dependencies)) {
                throw new Error(
                    "Unexpected dependency: " + name
                );
            }

            return dependencies[name];
        },
        module
    );

    const logger = module.exports({
        db: {
            ActionLog: {
                async create(value) {
                    calls.push(value);
                },
            },
        },
    });

    return { logger, calls };
}

test("ActionLog: hides payment credentials in metadata", async () => {
    const { logger, calls } = setup();

    const result = await logger.logAction({
        actorUserId: 1,
        actionType: "payment_confirmed",
        entityType: "payment",
        meta: {
            AccountToken: "SECRET_ACCOUNT",
            RebillId: "SECRET_REBILL",
            RequestKey: "SECRET_REQUEST",
            nested: {
                Token: "SECRET_SIGNATURE",
                account_token_encrypted:
                    "SECRET_ENCRYPTED",
            },
        },
    });

    assert.equal(result, true);
    assert.equal(calls.length, 1);

    assert.equal(
        JSON.stringify(calls[0])
            .includes("SECRET_"),
        false
    );
});

test("ActionLog: hides credentials in reason", async () => {
    const { logger, calls } = setup();

    await logger.logAction({
        actionType: "payment_failed",
        entityType: "payment",
        reason:
            "Bank failed: AccountToken=SECRET_VALUE",
    });

    assert.equal(
        calls[0].reason.includes("SECRET_VALUE"),
        false
    );
});

test("ActionLog: preserves structured payment information", async () => {
    const { logger, calls } = setup();

    const paymentId = "1234567890123456";

    await logger.logAction({
        actorUserId: 42,
        actionType: "premium_activated",
        entityType: "payment",
        paymentId,
        orderId: 77,
        meta: {
            amount: 2500,
            status: "CONFIRMED",
            provider: "tbank",
        },
    });

    assert.equal(calls[0].paymentId, paymentId);
    assert.equal(calls[0].orderId, 77);
    assert.equal(calls[0].actorUserId, 42);
    assert.equal(calls[0].meta.amount, 2500);
    assert.equal(calls[0].meta.status, "CONFIRMED");
    assert.equal(calls[0].meta.provider, "tbank");
});

test("ActionLog: does not modify original metadata", async () => {
    const { logger, calls } = setup();

    const meta = {
        AccountToken: "ORIGINAL_VALUE",
        nested: {
            RebillId: "ORIGINAL_REBILL",
        },
    };

    await logger.logAction({
        actionType: "payment_confirmed",
        entityType: "payment",
        meta,
    });

    assert.equal(
        meta.AccountToken,
        "ORIGINAL_VALUE"
    );

    assert.equal(
        meta.nested.RebillId,
        "ORIGINAL_REBILL"
    );

    assert.equal(
        calls[0].meta.AccountToken,
        "[HIDDEN]"
    );

    assert.equal(
        calls[0].meta.nested.RebillId,
        "[HIDDEN]"
    );
});

test("ActionLog: preserves null metadata and reason", async () => {
    const { logger, calls } = setup();

    await logger.logAction({
        actionType: "order_created",
        entityType: "order",
    });

    assert.equal(calls[0].meta, null);
    assert.equal(calls[0].reason, null);
});
