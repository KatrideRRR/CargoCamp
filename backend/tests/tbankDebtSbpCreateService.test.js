"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    loadIsolatedService,
} = require("./helpers/loadIsolatedService");

function setup(t, options = {}) {
    const calls = [];

    const env = {
        TBANK_DEBT_SBP_ENABLED:
            options.disabled ? "false" : "true",
        FRONTEND_URL: "https://example.test",
        BACKEND_URL: "https://api.example.test",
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

    const intent = {
        id: 101,
        userId: 1,
        provider: "tbank",
        paymentMode: "sbp",
        paymentStatus: "creating",
        amountKopecks: 20000,
        bankOrderId: "debt_1_test",
        nspkBankId: "100000000111",
        created: true,
        ...options.intent,
    };

    const service = loadIsolatedService(
        "tbankDebtPaymentService.js",
        {
            "../models": {
                User: {
                    async findByPk(id) {
                        return {
                            id,
                            phone: "+79990000000",
                        };
                    },
                },
            },

            "./tbankAutoPaymentCard":
                loadIsolatedService(
                    "tbankAutoPaymentCard.js",
                    {
                        "../models": {
                            User: {
                                async findByPk() {
                                    assert.fail(
                                        "Legacy SBP must not charge a card"
                                    );
                                },
                            },
                        },
                    }
                ),

            "../config/tbankClient": {
                async requestTBank(method, payload) {
                    calls.push({ method, payload });

                    assert.equal(method, "Init");

                    if (options.bankError) {
                        throw new Error(
                            "ISOLATED_BANK_FAILURE"
                        );
                    }

                    return {
                        Success: true,
                        PaymentId: "12345",
                        Status: "NEW",
                        PaymentURL:
                            "https://example.test/payment",
                    };
                },
            },

            "./tbankCardBindingService": {
                customerKey() {
                    assert.fail(
                        "SBP must not use saved card credentials"
                    );
                },
            },

            "./debtPaymentIntentService": {
                async claimDebtPaymentIntent(params) {
                    calls.push({
                        method: "claim",
                        params,
                    });

                    if (options.claimError) {
                        throw Object.assign(
                            new Error("Debt amount changed"),
                            { httpStatus: 409 }
                        );
                    }

                    return intent;
                },

                async recordDebtPaymentIntent(params) {
                    calls.push({
                        method: "record",
                        params,
                    });

                    return {
                        ...intent,
                        paymentId: params.paymentId,
                        paymentStatus: params.status,
                        confirmationUrl:
                            params.confirmationUrl || null,
                    };
                },

                publicDebtPaymentIntent(value) {
                    return {
                        success: true,
                        intentId: value.id,
                        paymentId: value.paymentId,
                        paymentStatus: value.paymentStatus,
                        confirmationUrl:
                            value.confirmationUrl || null,
                        requiresSbpLink:
                            value.paymentMode === "sbp" &&
                            value.paymentStatus === "pending",
                    };
                },
            },

            "./debtPaymentSettlementService": {
                async settleConfirmedDebtPayment() {
                    assert.fail(
                        "Init must not settle unpaid debt"
                    );
                },
            },
        }
    );

    return {
        calls,

        run(overrides = {}) {
            return service.createTbankDebtPayment({
                userId: 1,
                paymentMode: "sbp",
                expectedAmountKopecks: 20000,
                nspkBankId: "100000000111",
                ...overrides,
            });
        },
    };
}

test("Debt SBP create: creates one payment", async t => {
    const { run, calls } = setup(t);

    const result = await run();

    assert.deepEqual(
        calls.map(c => c.method),
        ["claim", "Init", "record"]
    );

    assert.equal(result.paymentId, "12345");
    assert.equal(result.requiresSbpLink, true);
    assert.equal(result.confirmationUrl, null);
});

test("Debt SBP create: preserves debt amount and receipt", async t => {
    const { run, calls } = setup(t);

    await run();

    const init = calls.find(
        c => c.method === "Init"
    ).payload;

    assert.equal(init.Amount, 20000);
    assert.equal(init.Receipt.Items[0].Amount, 20000);
    assert.equal(init.Receipt.Items[0].Price, 20000);
    assert.equal(init.PayType, "O");
    assert.equal(init.Language, "ru");
});

test("Debt SBP create: passes selected bank", async t => {
    const { run, calls } = setup(t);

    await run();

    assert.equal(
        calls[0].params.nspkBankId,
        "100000000111"
    );
});

test("Debt SBP create: does not request binding", async t => {
    const { run, calls } = setup(t);

    await run();

    const init = calls.find(
        c => c.method === "Init"
    ).payload;

    assert.equal(init.CustomerKey, undefined);
    assert.notEqual(init.Recurrent, "Y");
    assert.equal(init.DATA.QR, undefined);

    assert.equal(
        calls.some(c =>
            ["Charge", "ChargeQr", "AddCard"]
                .includes(c.method)
        ),
        false
    );
});

test("Debt SBP create: obsolete flag does not prevent payment", async t => {
    const { run, calls } = setup(t, {
        disabled: true,
    });

    const result = await run();

    assert.equal(result.paymentId, "12345");
    assert.equal(result.requiresSbpLink, true);

    assert.deepEqual(
        calls.map(c => c.method),
        ["claim", "Init", "record"]
    );
});

test("Debt SBP create: preserves existing payment", async t => {
    const { run, calls } = setup(t, {
        intent: {
            created: false,
            paymentId: "12345",
            paymentStatus: "pending",
        },
    });

    const result = await run();

    assert.equal(result.paymentId, "12345");

    assert.deepEqual(
        calls.map(c => c.method),
        ["claim"]
    );
});

test("Debt SBP create: zero debt makes no bank request", async t => {
    const { run, calls } = setup(t, {
        intent: {
            created: false,
            noDebt: true,
        },
    });

    const result = await run();

    assert.equal(result.noDebt, true);

    assert.deepEqual(
        calls.map(c => c.method),
        ["claim"]
    );
});

test("Debt SBP create: changed debt requires confirmation", async t => {
    const { run, calls } = setup(t, {
        claimError: true,
    });

    await assert.rejects(run(), {
        httpStatus: 409,
    });

    assert.deepEqual(
        calls.map(c => c.method),
        ["claim"]
    );
});

test("Debt SBP create: bank timeout leaves unknown status", async t => {
    const { run, calls } = setup(t, {
        bankError: true,
    });

    await assert.rejects(run());

    assert.deepEqual(
        calls.map(c => c.method),
        ["claim", "Init", "record"]
    );

    assert.equal(
        calls[2].params.status,
        "unknown"
    );
});

test("Debt SBP create: preserves pending order request", async t => {
    const { run, calls } = setup(t, {
        intent: {
            orderId: 501,
        },
    });

    const request = {
        orderId: 501,
        proposedSum: 2500,
        comment: "Test request",
        acceptHourlyTerms: true,
        acceptedQuoteHash: "a".repeat(64),
    };

    await run({ request });

    assert.deepEqual(
        calls[0].params.request,
        request
    );

    const init = calls.find(
        c => c.method === "Init"
    ).payload;

    const url = new URL(init.SuccessURL);

    assert.equal(url.pathname, "/orders");

    assert.equal(
        url.searchParams.get("debtIntentId"),
        "101"
    );
});

test("Debt SBP create: uses existing webhook", async t => {
    const { run, calls } = setup(t);

    await run();

    const init = calls.find(
        c => c.method === "Init"
    ).payload;

    assert.equal(
        init.NotificationURL,
        "https://api.example.test/api/tbank-payments/webhook"
    );

    assert.equal(init.DATA.type, "debt");
    assert.equal(init.DATA.debtIntentId, "101");
});
