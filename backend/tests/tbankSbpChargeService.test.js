"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    loadIsolatedService,
} = require("./helpers/loadIsolatedService");

const validInput = {
    paymentId: "12345",
    accountToken: "PRIVATE_ACCOUNT_TOKEN",
    nspkBankId: "100000000004",
};

function setup(t, options = {}) {
    const calls = [];

    const environment = {
        TBANK_TERMINAL_KEY: "test-terminal",

        TBANK_SBP_BINDING_ENABLED:
            options.bindingDisabled
                ? "false"
                : "true",

        TBANK_SBP_CHARGE_ENABLED:
            options.chargeDisabled
                ? "false"
                : "true",
    };

    const previous = {};

    for (const [key, value] of
        Object.entries(environment)
    ) {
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
        "tbankSbpChargeService.js",
        {
            "../config/tbankClient": {
                async requestTBank(
                    method,
                    payload
                ) {
                    calls.push({
                        method,
                        payload,
                    });

                    if (options.bankError) {
                        throw options.bankError;
                    }

                    return {
                        Success: true,
                        TerminalKey: "test-terminal",
                        PaymentId: "12345",
                        OrderId:
                            "premium_1_7d_test",
                        Amount: 250000,
                        Status: "CONFIRMED",

                        ...options.response,
                    };
                },
            },
        }
    );

    return {
        calls,

        run(overrides = {}) {
            return service.chargeSavedSbpAccount({
                ...validInput,
                ...overrides,
            });
        },
    };
}

test("ChargeQr: sends correct bank request", async t => {
    const { run, calls } = setup(t);

    await run();

    assert.deepEqual(calls, [
        {
            method: "ChargeQr",

            payload: {
                PaymentId: "12345",
                AccountToken:
                    "PRIVATE_ACCOUNT_TOKEN",
                PaymentMethod: "SBP",
                BankMemberId:
                    "100000000004",
            },
        },
    ]);
});

test("ChargeQr: returns bank payment information", async t => {
    const { run } = setup(t);

    assert.deepEqual(await run(), {
        Success: true,
        TerminalKey: "test-terminal",
        PaymentId: "12345",
        OrderId: "premium_1_7d_test",
        Amount: 250000,
        Status: "CONFIRMED",
    });
});

test("ChargeQr: ignores obsolete bindingDisabled flag", async t => {
    const { run, calls } = setup(t, {
        bindingDisabled: true,
    });

    const result = await run();

    assert.equal(result.Success, true);
    assert.equal(result.PaymentId, "12345");

    assert.equal(calls.length, 1);
    assert.equal(calls[0].method, "ChargeQr");
});

test("ChargeQr: ignores obsolete chargeDisabled flag", async t => {
    const { run, calls } = setup(t, {
        chargeDisabled: true,
    });

    const result = await run();

    assert.equal(result.Success, true);
    assert.equal(result.PaymentId, "12345");

    assert.equal(calls.length, 1);
    assert.equal(calls[0].method, "ChargeQr");
});

test("ChargeQr: rejects invalid PaymentId", async t => {
    const { run, calls } = setup(t);

    for (const value of [
        null,
        12345,
        "",
        "invalid",
        "12345\n",
        "9".repeat(129),
    ]) {
        await assert.rejects(
            run({
                paymentId: value,
            })
        );
    }

    assert.equal(calls.length, 0);
});

test("ChargeQr: rejects invalid account token", async t => {
    const { run, calls } = setup(t);

    for (const value of [
        null,
        "",
        " ",
        {},
        12345,
        "x".repeat(8193),
    ]) {
        await assert.rejects(
            run({
                accountToken: value,
            })
        );
    }

    assert.equal(calls.length, 0);
});

test("ChargeQr: rejects invalid bank identifier", async t => {
    const { run, calls } = setup(t);

    for (const value of [
        null,
        "",
        "123",
        "invalid-bank",
        "100000000004\n",
        100000000004,
    ]) {
        await assert.rejects(
            run({
                nspkBankId: value,
            })
        );
    }

    assert.equal(calls.length, 0);
});

test("ChargeQr: rejects conflicting PaymentId", async t => {
    const { run } = setup(t, {
        response: {
            PaymentId: "99999",
        },
    });

    await assert.rejects(run(), {
        code: "TBANK_SBP_CHARGE_UNVERIFIED",
    });
});

test("ChargeQr: rejects conflicting terminal", async t => {
    const { run } = setup(t, {
        response: {
            TerminalKey: "other-terminal",
        },
    });

    await assert.rejects(run(), {
        code: "TBANK_SBP_CHARGE_UNVERIFIED",
    });
});

test("ChargeQr: rejects unsuccessful response", async t => {
    const { run } = setup(t, {
        response: {
            Success: false,
        },
    });

    await assert.rejects(run(), {
        code: "TBANK_SBP_CHARGE_UNVERIFIED",
    });
});

test("ChargeQr: never retries ambiguous bank failure", async t => {
    const { run, calls } = setup(t, {
        bankError: Object.assign(
            new Error("Bank timeout"),
            {
                name: "TimeoutError",
            }
        ),
    });

    await assert.rejects(run(), {
        name: "TimeoutError",
    });

    assert.equal(calls.length, 1);
});

test("ChargeQr: preserves pending bank status", async t => {
    const { run } = setup(t, {
        response: {
            Status: "AUTHORIZING",
        },
    });

    const result = await run();

    assert.equal(
        result.Status,
        "AUTHORIZING"
    );
});

test("ChargeQr: never returns account credentials", async t => {
    const { run } = setup(t, {
        response: {
            AccountToken:
                "PRIVATE_ACCOUNT_TOKEN",

            RequestKey:
                "PRIVATE_REQUEST_KEY",

            Token:
                "PRIVATE_SIGNATURE",
        },
    });

    const result = await run();

    assert.equal(
        JSON.stringify(result).includes(
            "PRIVATE_"
        ),
        false
    );
});
