"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    loadIsolatedService,
} = require("./helpers/loadIsolatedService");

const {
    validateBindingRequestKey,
} = require("../services/tbankSbpBindingRules");

function setup(options = {}) {
    const calls = [];

    const intent = {
        id: 101,
        user_id: 1,
        provider: "tbank",
        duration: "7d",
        payment_mode: "sbp_bind",
        payment_status: "succeeded",
        agreement_confirmed: 1,
        provider_status: "CONFIRMED",
        provider_order_id:
            "premium_1_7d_test",
        provider_payment_id: "12345",
        amount_kopecks: 250000,
        ...options.intent,
    };

    const notification = {
        TerminalKey: "test-terminal",
        OrderId: "premium_1_7d_test",
        PaymentId: "12345",
        Status: "CONFIRMED",
        Success: true,
        Amount: 250000,
        RequestKey:
            "12345678901234567890",
        ...options.notification,
    };

    const verifiedPayment = {
        TerminalKey: "test-terminal",
        OrderId: "premium_1_7d_test",
        PaymentId: "12345",
        Status: "CONFIRMED",
        Success: true,
        Amount: 250000,
        ...options.payment,
    };

    const service = loadIsolatedService(
        "tbankSbpPaymentNotificationService.js",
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
                verifyNotificationToken() {
                    return !options.invalidSignature;
                },
            },

            "./premiumPaymentVerification": {
                verifyPremiumPayment(input) {
                    calls.push({
                        method: "verifyPremiumPayment",
                        input,
                    });

                    if (options.verificationError) {
                        throw new Error(
                            "Bank verification failed"
                        );
                    }

                    return {
                        paymentId: "12345",
                        paymentStatus: "succeeded",
                        amountKopecks: 250000,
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
                        id: 55,
                        status:
                            options.bindingStatus ||
                            "pending",
                        updated:
                            !options.bindingStatus,
                    };
                },
            },
        }
    );

    return {
        service,
        calls,
        input: {
            notification,
            verifiedPayment,
        },
    };
}

function records(calls) {
    return calls.filter(
        item => item.method === "record"
    );
}

test("SBP notification: registers late RequestKey", async () => {
    const { service, calls, input } = setup();

    const result =
        await service.processPremiumSbpRequestKey(input);

    assert.equal(result.handled, true);
    assert.equal(result.updated, true);

    assert.deepEqual(
        records(calls)[0].params,
        {
            userId: 1,
            paymentIntentId: 101,
            paymentId: "12345",
            requestKey:
                "12345678901234567890",
        }
    );
});

test("SBP notification: ignores payment without RequestKey", async () => {
    const { service, calls, input } = setup({
        notification: {
            RequestKey: null,
        },
    });

    const result =
        await service.processPremiumSbpRequestKey(input);

    assert.equal(result.handled, false);
    assert.equal(calls.length, 0);
});

test("SBP notification: rejects invalid signature", async () => {
    const { service, calls, input } = setup({
        invalidSignature: true,
    });

    await assert.rejects(
        service.processPremiumSbpRequestKey(input)
    );

    assert.equal(calls.length, 0);
});

test("SBP notification: ignores ordinary SBP purchase", async () => {
    const { service, calls, input } = setup({
        intent: {
            payment_mode: "sbp",
        },
    });

    const result =
        await service.processPremiumSbpRequestKey(input);

    assert.equal(result.handled, false);
    assert.equal(records(calls).length, 0);
});

test("SBP notification: ignores card payment", async () => {
    const { service, calls, input } = setup({
        intent: {
            payment_mode: "redirect_bind",
        },
    });

    const result =
        await service.processPremiumSbpRequestKey(input);

    assert.equal(result.handled, false);
    assert.equal(records(calls).length, 0);
});

test("SBP notification: rejects missing consent", async () => {
    const { service, calls, input } = setup({
        intent: {
            agreement_confirmed: 0,
        },
    });

    await assert.rejects(
        service.processPremiumSbpRequestKey(input)
    );

    assert.equal(records(calls).length, 0);
});

test("SBP notification: rejects unsettled purchase", async () => {
    const { service, calls, input } = setup({
        intent: {
            payment_status: "pending",
        },
    });

    await assert.rejects(
        service.processPremiumSbpRequestKey(input)
    );

    assert.equal(records(calls).length, 0);
});

test("SBP notification: rejects different PaymentId", async () => {
    const { service, calls, input } = setup({
        notification: {
            PaymentId: "99999",
        },
    });

    await assert.rejects(
        service.processPremiumSbpRequestKey(input)
    );

    assert.equal(records(calls).length, 0);
});

test("SBP notification: rejects different amount", async () => {
    const { service, calls, input } = setup({
        notification: {
            Amount: 1,
        },
    });

    await assert.rejects(
        service.processPremiumSbpRequestKey(input)
    );

    assert.equal(records(calls).length, 0);
});

test("SBP notification: rejects nonnumeric RequestKey", async () => {
    const { service, calls, input } = setup({
        notification: {
            RequestKey: "invalid-request",
        },
    });

    await assert.rejects(
        service.processPremiumSbpRequestKey(input)
    );

    assert.equal(records(calls).length, 0);
});

test("SBP notification: rejects unsafe numeric RequestKey", async () => {
    const { service, calls, input } = setup({
        notification: {
            RequestKey:
                Number.MAX_SAFE_INTEGER + 1,
        },
    });

    await assert.rejects(
        service.processPremiumSbpRequestKey(input)
    );

    assert.equal(records(calls).length, 0);
});

test("SBP notification: accepts safe numeric RequestKey", async () => {
    const { service, calls, input } = setup({
        notification: {
            RequestKey: 123456789,
        },
    });

    await service.processPremiumSbpRequestKey(input);

    assert.equal(
        records(calls)[0].params.requestKey,
        "123456789"
    );
});

test("SBP notification: respects revoked binding", async () => {
    const { service, input } = setup({
        bindingStatus: "revoked",
    });

    const result =
        await service.processPremiumSbpRequestKey(input);

    assert.equal(result.status, "revoked");
    assert.equal(result.updated, false);
});

test("SBP notification: rejects failed bank verification", async () => {
    const { service, calls, input } = setup({
        verificationError: true,
    });

    await assert.rejects(
        service.processPremiumSbpRequestKey(input)
    );

    assert.equal(records(calls).length, 0);
});

test("SBP notification: does not expose RequestKey", async () => {
    const { service, input } = setup();

    const result =
        await service.processPremiumSbpRequestKey(input);

    assert.equal(
        JSON.stringify(result).includes(
            input.notification.RequestKey
        ),
        false
    );
});
