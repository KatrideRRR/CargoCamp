"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    loadIsolatedService,
} = require("./helpers/loadIsolatedService");

function setup(t, options = {}) {
    const calls = [];

    const env = {
        TBANK_TERMINAL_KEY: "test-terminal",
        TBANK_DEBT_SBP_ENABLED:
            options.disabled ? "false" : "true",
    };

    const previous = {};

    for (const [key, value] of Object.entries(env)) {
        previous[key] = process.env[key];
        process.env[key] = value;
    }

    t.after(() => {
        for (const [key, value] of
            Object.entries(previous)
        ) {
            if (value === undefined) {
                delete process.env[key];
            } else {
                process.env[key] = value;
            }
        }
    });

    const service = loadIsolatedService(
        "tbankDebtSbpLinkService.js",
        {
            "./debtPaymentIntentService": {
                async getDebtPaymentIntent(params) {
                    calls.push({
                        method: "intent",
                        params,
                    });

                    if (options.foreignIntent) {
                        throw Object.assign(
                            new Error("Платёж не найден"),
                            { httpStatus: 404 }
                        );
                    }

                    return {
                        id: 101,
                        userId: 1,
                        provider: "tbank",
                        paymentMode: "sbp",
                        paymentStatus: "pending",
                        paymentId: "12345",
                        bankOrderId: "debt_1_test",
                        amountKopecks: 20000,
                        nspkBankId: "100000000111",
                        ...options.intent,
                    };
                },
            },

            "../config/tbankClient": {
                async requestTBank(method, params) {
                    calls.push({ method, params });

                    assert.equal(method, "GetState");

                    return {
                        Success: true,
                        TerminalKey: "test-terminal",
                        PaymentId: "12345",
                        OrderId: "debt_1_test",
                        Amount: 20000,
                        Status: "NEW",
                        ...options.payment,
                    };
                },
            },

            "./tbankSbpService": {
                async resolveSbpBank(params) {
                    calls.push({
                        method: "bank",
                        params,
                    });

                    return {
                        bankId: "bank-test-id",
                        name: "Test bank",
                    };
                },

                async getSbpPaymentLink(params) {
                    calls.push({
                        method: "GetQr",
                        params,
                    });

                    return {
                        paymentUrl:
                            options.url ||
                            "https://example.test/pay",
                    };
                },
            },
        }
    );

    return {
        calls,

        run(overrides = {}) {
            return service.createDebtSbpLink({
                userId: 1,
                intentId: 101,
                platform: "ios",
                ...overrides,
            });
        },
    };
}

test("Debt SBP: creates link after bank verification", async t => {
    const { run, calls } = setup(t);

    const result = await run();

    assert.equal(result.success, true);
    assert.equal(result.bindingRequested, false);
    assert.equal(result.paymentId, "12345");

    assert.deepEqual(
        calls.map(c => c.method),
        ["intent", "GetState", "bank", "GetQr"]
    );

    assert.deepEqual(
        calls[0].params,
        {
            userId: 1,
            intentId: 101,
        }
    );

    assert.deepEqual(
        calls[2].params,
        {
            platform: "ios",
            nspkBankId: "100000000111",
            binding: false,
        }
    );

    assert.deepEqual(
        calls[3].params,
        {
            paymentId: "12345",
            bankId: "bank-test-id",
        }
    );
});

test("Debt SBP: obsolete flag does not prevent bank link", async t => {
    const { run, calls } = setup(t, {
        disabled: true,
    });

    const result = await run();

    assert.equal(result.success, true);
    assert.equal(result.paymentId, "12345");

    assert.deepEqual(
        calls.map(c => c.method),
        ["intent", "GetState", "bank", "GetQr"]
    );
});

test("Debt SBP: rejects foreign payment", async t => {
    const { run, calls } = setup(t, {
        foreignIntent: true,
    });

    await assert.rejects(run(), {
        httpStatus: 404,
    });

    assert.equal(calls.length, 1);
});

test("Debt SBP: rejects unsupported platform", async t => {
    const { run, calls } = setup(t);

    await assert.rejects(
        run({ platform: "unknown" }),
        { httpStatus: 400 }
    );

    assert.equal(calls.length, 0);
});

for (const [field, value] of [
    ["provider", "yookassa"],
    ["paymentMode", "saved_card"],
    ["paymentStatus", "failed"],
    ["paymentStatus", "succeeded"],
    ["paymentId", null],
    ["nspkBankId", null],
]) {
    test(`Debt SBP: rejects intent ${field}=${value}`, async t => {
        const { run, calls } = setup(t, {
            intent: {
                [field]: value,
            },
        });

        await assert.rejects(run());

        assert.equal(
            calls.some(c => c.method === "GetQr"),
            false
        );
    });
}

for (const [field, value] of [
    ["Success", false],
    ["TerminalKey", "foreign-terminal"],
    ["PaymentId", "99999"],
    ["OrderId", "foreign-order"],
    ["Amount", 500],
    ["Status", "CONFIRMED"],
    ["Status", "DEADLINE_EXPIRED"],
    ["Status", "AUTHORIZING"],
]) {
    test(`Debt SBP: rejects bank ${field}=${value}`, async t => {
        const { run, calls } = setup(t, {
            payment: {
                [field]: value,
            },
        });

        await assert.rejects(run());

        assert.equal(
            calls.some(c => c.method === "GetQr"),
            false
        );
    });
}

for (const url of [
    "javascript:alert(1)",
    "http://example.test/pay",
    "https://user:pass@example.test/pay",
    "not-a-url",
]) {
    test(`Debt SBP: rejects unsafe payment URL ${url}`, async t => {
        const { run } = setup(t, { url });

        await assert.rejects(run(), {
            httpStatus: 502,
        });
    });
}
