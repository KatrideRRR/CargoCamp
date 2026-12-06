"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

function setup(options = {}) {
    const source = fs.readFileSync(
        path.resolve(
            __dirname,
            "../routes/tbankPayments.js"
        ),
        "utf8"
    );

    const webhook = source.slice(
        source.indexOf('router.post("/webhook",')
    );

    const start = webhook.indexOf(
        "                if (settled) {"
    );

    assert.ok(start >= 0);

    const marker =
        'return res.status(200).send("OK");';

    const finish = webhook.indexOf(
        marker,
        start
    );

    assert.ok(finish > start);

    const end = webhook.indexOf(
        "}",
        finish + marker.length
    );

    const block = webhook.slice(
        start,
        end + 1
    );

    const calls = [];

    const body = {
        Status: "CONFIRMED",
        PaymentId: "12345",
        OrderId: "premium_1_7d_test",
        Amount: 250000,
        RequestKey: "9876543210",
        ...options.body,
    };

    const verified = {
        PaymentId: "12345",
        OrderId: "premium_1_7d_test",
        Status: "CONFIRMED",
        Amount: 250000,
    };

    const dependencies = {
        "../services/tbankSbpPaymentNotificationService": {
            async processPremiumSbpRequestKey(
                params
            ) {
                calls.push({
                    method: "sbp",
                    params,
                });

                if (options.bindingError) {
                    throw new Error(
                        "SBP registration failed"
                    );
                }
            },
        },

        "../services/tbankPremiumBindingService": {
            async processPremiumBindingNotification(
                notification
            ) {
                calls.push({
                    method: "card",
                    notification,
                });
            },
        },
    };

    const res = {
        status(code) {
            calls.push({
                method: "status",
                code,
            });

            return this;
        },

        send(message) {
            calls.push({
                method: "send",
                message,
            });

            return message;
        },
    };

    const AsyncFunction =
        Object.getPrototypeOf(
            async function () {}
        ).constructor;

    const execute = new AsyncFunction(
        "settled",
        "body",
        "verified",
        "res",
        "require",
        "process",
        block
    );

    return {
        calls,
        body,
        verified,

        run() {
            return execute(
                options.settled !== false,
                body,
                verified,
                res,

                name => {
                    if (!(name in dependencies)) {
                        throw new Error(
                            "Unexpected dependency"
                        );
                    }

                    return dependencies[name];
                },

                {
                    env: {
                        TBANK_SBP_BINDING_ENABLED:
                            options.enabled
                                ? "true"
                                : "false",
                    },
                }
            );
        },
    };
}

test("SBP webhook: registers RequestKey after settlement", async () => {
    const { run, calls, body, verified } =
        setup({
            enabled: true,
        });

    const result = await run();

    assert.equal(result, "OK");

    assert.deepEqual(
        calls.map(item => item.method),
        ["sbp", "card", "status", "send"]
    );

    assert.equal(
        calls[0].params.notification,
        body
    );

    assert.equal(
        calls[0].params.verifiedPayment,
        verified
    );
});

test("SBP webhook: obsolete flag does not prevent processing", async () => {
    const { run, calls } = setup({
        enabled: false,
    });

    assert.equal(await run(), "OK");

    assert.deepEqual(
        calls.map(item => item.method),
        ["sbp", "card", "status", "send"]
    );
});

test("SBP webhook: ignores missing RequestKey", async () => {
    const { run, calls } = setup({
        enabled: true,
        body: {
            RequestKey: undefined,
        },
    });

    assert.equal(await run(), "OK");

    assert.deepEqual(
        calls.map(item => item.method),
        ["card", "status", "send"]
    );
});

test("SBP webhook: ignores null RequestKey", async () => {
    const { run, calls } = setup({
        enabled: true,
        body: {
            RequestKey: null,
        },
    });

    assert.equal(await run(), "OK");

    assert.equal(
        calls.some(item =>
            item.method === "sbp"
        ),
        false
    );
});

test("SBP webhook: no binding before settlement", async () => {
    const { run, calls } = setup({
        enabled: true,
        settled: false,
    });

    await run();

    assert.equal(calls.length, 0);
});

test("SBP webhook: registration failure prevents premature OK", async () => {
    const { run, calls } = setup({
        enabled: true,
        bindingError: true,
    });

    await assert.rejects(
        run(),
        /SBP registration failed/
    );

    assert.equal(
        calls.some(item =>
            item.method === "send"
        ),
        false
    );
});

test("SBP webhook: acknowledges successful processing", async () => {
    const { run, calls } = setup({
        enabled: true,
    });

    await run();

    const responseStatus = calls.find(
        item => item.method === "status"
    );

    const responseBody = calls.find(
        item => item.method === "send"
    );

    assert.equal(responseStatus.code, 200);
    assert.equal(responseBody.message, "OK");
});
