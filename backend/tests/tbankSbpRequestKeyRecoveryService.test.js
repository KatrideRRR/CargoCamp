"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    loadIsolatedService,
} = require("./helpers/loadIsolatedService");

const {
    validateBindingRequestKey,
} = require("../services/tbankSbpBindingRules");

function setup(t, options = {}) {
    const calls = [];

    const oldFlag =
        process.env.TBANK_SBP_BINDING_ENABLED;

    const oldTerminal =
        process.env.TBANK_TERMINAL_KEY;

    process.env.TBANK_SBP_BINDING_ENABLED =
        options.disabled ? "false" : "true";

    process.env.TBANK_TERMINAL_KEY =
        "test-terminal";

    t.after(() => {
        if (oldFlag === undefined) {
            delete process.env.TBANK_SBP_BINDING_ENABLED;
        } else {
            process.env.TBANK_SBP_BINDING_ENABLED =
                oldFlag;
        }

        if (oldTerminal === undefined) {
            delete process.env.TBANK_TERMINAL_KEY;
        } else {
            process.env.TBANK_TERMINAL_KEY =
                oldTerminal;
        }
    });

    const intent = {
        id: 101,
        user_id: 1,
        provider: "tbank",
        duration: "7d",
        payment_mode: "sbp_bind",
        payment_status: "succeeded",
        provider_status: "CONFIRMED",
        agreement_confirmed: 1,
        amount_kopecks: 250000,
        provider_payment_id: "12345",
        provider_order_id:
            "premium_1_7d_test",
        binding_id: 55,
        binding_status: "pending",
        binding_request_key: null,
        ...options.intent,
    };

    const service = loadIsolatedService(
        "tbankSbpRequestKeyRecoveryService.js",
        {
            sequelize: {
                QueryTypes: {
                    SELECT: "SELECT",
                },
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
                            : [intent];
                    },
                },
            },

            "../config/tbankClient": {
                async requestTBank(method, params) {
                    calls.push({
                        method,
                        params,
                    });

                    if (method === "GetState") {
                        return {
                            Success: true,
                            Status: "CONFIRMED",
                            PaymentId: "12345",
                            OrderId:
                                "premium_1_7d_test",
                            Amount: 250000,
                            TerminalKey:
                                "test-terminal",
                        };
                    }

                    if (method === "GetQr") {
                        return {
                            Success: true,
                            TerminalKey:
                                "test-terminal",
                            PaymentId: "12345",
                            OrderId:
                                "premium_1_7d_test",
                            RequestKey:
                                "12345678901234567890",
                            ...options.qrResponse,
                        };
                    }

                    assert.fail(
                        `Unexpected bank method: ${method}`
                    );
                },
            },

            "./premiumPaymentVerification": {
                verifyPremiumPayment() {
                    if (options.verificationError) {
                        throw new Error(
                            "Verification failed"
                        );
                    }

                    return {
                        paymentStatus:
                            "succeeded",
                        paymentId: "12345",
                        amountKopecks: 250000,
                        ...options.verification,
                    };
                },
            },

            "./tbankSbpBindingRules": {
                validateBindingRequestKey,
            },

            "./tbankSbpBindingService": {
                async recordPremiumSbpBindingIdentifiers(
                    params
                ) {
                    calls.push({
                        method: "record",
                        params,
                    });

                    return {
                        status:
                            options.bindingStatus ||
                            "pending",
                        updated: true,
                    };
                },
            },
        }
    );

    return {
        calls,

        run() {
            return service
                .recoverPremiumSbpRequestKey({
                    userId: 1,
                    paymentIntentId: 101,
                });
        },
    };
}

function methods(calls) {
    return calls.map(item => item.method);
}

test("SBP key recovery: restores missing RequestKey", async t => {
    const { run, calls } = setup(t);

    assert.deepEqual(await run(), {
        recovered: true,
        status: "pending",
    });

    assert.deepEqual(methods(calls), [
        "query",
        "GetState",
        "GetQr",
        "record",
    ]);

    assert.deepEqual(
        calls[3].params,
        {
            userId: 1,
            paymentIntentId: 101,
            paymentId: "12345",
            requestKey:
                "12345678901234567890",
        }
    );
});

test("SBP key recovery: obsolete flag does not prevent recovery", async t => {
    const { run, calls } = setup(t, {
        disabled: true,
    });

    assert.deepEqual(await run(), {
        recovered: true,
        status: "pending",
    });

    assert.deepEqual(methods(calls), [
        "query",
        "GetState",
        "GetQr",
        "record",
    ]);
});

test("SBP key recovery: rejects unknown purchase", async t => {
    const { run, calls } = setup(t, {
        notFound: true,
    });

    await assert.rejects(run());

    assert.deepEqual(methods(calls), [
        "query",
    ]);
});

test("SBP key recovery: waits for confirmed payment", async t => {
    const { run, calls } = setup(t, {
        intent: {
            payment_status: "pending",
        },
    });

    assert.equal(
        (await run()).status,
        "waiting_for_payment"
    );

    assert.deepEqual(methods(calls), [
        "query",
    ]);
});

for (const status of [
    "revoked",
    "failed",
    "bound",
]) {
    test(`SBP key recovery: skips ${status}`, async t => {
        const { run, calls } = setup(t, {
            intent: {
                binding_status: status,
            },
        });

        assert.equal(
            (await run()).status,
            status
        );

        assert.deepEqual(methods(calls), [
            "query",
        ]);
    });
}

test("SBP key recovery: avoids repeated GetQr", async t => {
    const { run, calls } = setup(t, {
        intent: {
            binding_request_key:
                "12345678901234567890",
        },
    });

    assert.equal(
        (await run()).status,
        "already_registered"
    );

    assert.deepEqual(methods(calls), [
        "query",
    ]);
});

test("SBP key recovery: repairs creating binding", async t => {
    const { run, calls } = setup(t, {
        intent: {
            binding_status: "creating",
            binding_request_key:
                "12345678901234567890",
        },
    });

    assert.equal(
        (await run()).recovered,
        true
    );

    assert.deepEqual(methods(calls), [
        "query",
        "record",
    ]);
});

test("SBP key recovery: rejects failed payment verification", async t => {
    const { run, calls } = setup(t, {
        verificationError: true,
    });

    await assert.rejects(run());

    assert.deepEqual(methods(calls), [
        "query",
        "GetState",
    ]);
});

test("SBP key recovery: rejects unconfirmed bank payment", async t => {
    const { run, calls } = setup(t, {
        verification: {
            paymentStatus: "pending",
        },
    });

    await assert.rejects(run());

    assert.equal(
        methods(calls).includes("GetQr"),
        false
    );
});

for (const [field, value] of [
    ["PaymentId", "99999"],
    ["OrderId", "premium_2_7d_other"],
    ["TerminalKey", "other-terminal"],
    ["Success", false],
]) {
    test(`SBP key recovery: rejects conflicting ${field}`, async t => {
        const { run, calls } = setup(t, {
            qrResponse: {
                [field]: value,
            },
        });

        await assert.rejects(run());

        assert.equal(
            methods(calls).includes("record"),
            false
        );
    });
}

test("SBP key recovery: waits for missing key", async t => {
    const { run, calls } = setup(t, {
        qrResponse: {
            RequestKey: null,
        },
    });

    assert.equal(
        (await run()).status,
        "waiting_for_request_key"
    );

    assert.equal(
        methods(calls).includes("record"),
        false
    );
});

test("SBP key recovery: rejects unsafe numeric identifier", async t => {
    const { run, calls } = setup(t, {
        qrResponse: {
            RequestKey:
                Number.MAX_SAFE_INTEGER + 1,
        },
    });

    await assert.rejects(run());

    assert.equal(
        methods(calls).includes("record"),
        false
    );
});

test("SBP key recovery: rejects nonnumeric identifier", async t => {
    const { run, calls } = setup(t, {
        qrResponse: {
            RequestKey: "invalid-key",
        },
    });

    await assert.rejects(run());

    assert.equal(
        methods(calls).includes("record"),
        false
    );
});

test("SBP key recovery: respects concurrent revocation", async t => {
    const { run } = setup(t, {
        bindingStatus: "revoked",
    });

    assert.deepEqual(await run(), {
        recovered: false,
        status: "revoked",
    });
});

test("SBP key recovery: does not expose bank identifier", async t => {
    const { run } = setup(t);

    assert.equal(
        JSON.stringify(await run()).includes(
            "12345678901234567890"
        ),
        false
    );
});
