"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    loadIsolatedService,
} = require("./helpers/loadIsolatedService");

const ORDER = "debt_1_" + "a".repeat(32);
const KEY = "12345678901234567890";

function setup(t, options = {}) {
    const calls = [];

    const env = {
        TBANK_SBP_BINDING_ENABLED:
            options.disabled ? "false" : "true",
        TBANK_TERMINAL_KEY: "test-terminal",
    };

    const previous = {};

    for (const [key, value] of Object.entries(env)) {
        previous[key] = process.env[key];
        process.env[key] = value;
    }

    t.after(() => {
        for (const [key, value] of Object.entries(previous)) {
            if (value === undefined) {
                delete process.env[key];
            } else {
                process.env[key] = value;
            }
        }
    });

    const payment = {
        Success: true,
        TerminalKey: "test-terminal",
        OrderId: ORDER,
        PaymentId: "12345",
        Amount: 20000,
        Status: "CONFIRMED",
    };

    const service = loadIsolatedService(
        "tbankDebtSbpPaymentNotificationService.js",
        {
            sequelize: {
                QueryTypes: { SELECT: "SELECT" },
            },

            "../models": {
                sequelize: {
                    async query(sql, params) {
                        calls.push({
                            method: "query",
                            sql,
                            params,
                        });

                        return options.notFound
                            ? []
                            : [{
                                id: 101,
                                user_id: 1,
                                provider: "tbank",
                                payment_mode: "sbp_bind",
                                agreement_confirmed: 1,
                                payment_status: "succeeded",
                                amount_kopecks: 20000,
                                provider_order_id: ORDER,
                                provider_payment_id: "12345",
                                ...options.intent,
                            }];
                    },
                },
            },

            "../config/tbankClient": {
                verifyNotificationToken() {
                    return !options.badSignature;
                },
            },

            "./tbankSbpBindingRules":
                require("../services/tbankSbpBindingRules"),

            "./tbankSbpBindingService": {
                async recordDebtSbpBindingIdentifiers(params) {
                    calls.push({
                        method: "record",
                        params,
                    });

                    return {
                        status: "pending",
                        updated: true,
                    };
                },
            },
        }
    );

    return {
        calls,

        run() {
            return service.processDebtSbpRequestKey({
                notification: {
                    ...payment,
                    RequestKey: KEY,
                    ...options.notification,
                },
                verifiedPayment: {
                    ...payment,
                    ...options.payment,
                },
            });
        },
    };
}

test("Debt SBP notification: registers confirmed binding", async t => {
    const { run, calls } = setup(t);

    const result = await run();

    assert.equal(result.handled, true);

    assert.deepEqual(calls[1].params, {
        userId: 1,
        paymentIntentId: 101,
        paymentId: "12345",
        requestKey: KEY,
    });

    assert.equal(
        JSON.stringify(result).includes(KEY),
        false
    );
});

for (const options of [
    { notFound: true },
    { intent: { payment_mode: "sbp" } },
    { notification: { RequestKey: null } },
]) {
    test(
        "Debt SBP notification: ignores unrelated payment " +
        JSON.stringify(options),
        async t => {
            const { run, calls } = setup(t, options);

            assert.equal(
                (await run()).handled,
                false
            );

            assert.equal(
                calls.some(c => c.method === "record"),
                false
            );
        }
    );
}

for (const options of [
    { badSignature: true },
    { intent: { agreement_confirmed: 0 } },
    { intent: { payment_status: "pending" } },
    { intent: { provider_payment_id: "99999" } },
    { payment: { Success: false } },
    { payment: { Status: "NEW" } },
    { payment: { TerminalKey: "foreign" } },
    { payment: { Amount: 1 } },
    { payment: { PaymentId: "99999" } },
    { payment: { OrderId: "foreign" } },
    { notification: { Amount: 1 } },
    { notification: { RequestKey: "invalid" } },
    { notification: { RequestKey: 9007199254740992 } },
]) {
    test(
        "Debt SBP notification: rejects " +
        JSON.stringify(options),
        async t => {
            const { run, calls } = setup(t, options);

            await assert.rejects(run());

            assert.equal(
                calls.some(c => c.method === "record"),
                false
            );
        }
    );
}

test("Debt SBP notification: obsolete flag does not prevent confirmed binding", async t => {
    const { run, calls } = setup(t, {
        disabled: true,
    });

    assert.equal((await run()).handled, true);

    assert.deepEqual(calls[1].params, {
        userId: 1,
        paymentIntentId: 101,
        paymentId: "12345",
        requestKey: KEY,
    });
});
