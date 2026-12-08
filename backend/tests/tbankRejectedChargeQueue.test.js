"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    cancelVerifiedNewPayment,
} = require("../services/tbankRejectedChargeQueue");

function setup(status, afterCancel, cancelError = false) {
    const calls = [];

    const payment = {
        PaymentId: "123",
        OrderId: "premium-test",
        TerminalKey: "test-terminal",
        Amount: 250000,
        Success: true,
        Status: status,
    };

    return {
        calls,

        input: {
            paymentId: payment.PaymentId,
            orderId: payment.OrderId,
            amountKopecks: payment.Amount,
            terminalKey: payment.TerminalKey,

            async requestTBank(method) {
                calls.push(method);

                if (method === "Cancel") {
                    payment.Status = afterCancel;

                    if (afterCancel === "CANCELED") {
                        payment.Amount = 0;
                    }

                    if (cancelError) {
                        throw new Error("Timeout");
                    }
                }

                return { ...payment };
            },
        },
    };
}

test("NEW is canceled and verified", async () => {
    const f = setup("NEW", "CANCELED");

    assert.equal(
        await cancelVerifiedNewPayment(f.input),
        "CANCELED"
    );

    assert.deepEqual(f.calls, [
        "GetState",
        "Cancel",
        "GetState",
    ]);
});

test("Lost Cancel response does not trigger a new Charge", async () => {
    const f = setup("NEW", "CANCELED", true);

    assert.equal(
        await cancelVerifiedNewPayment(f.input),
        "CANCELED"
    );

    assert.deepEqual(f.calls, [
        "GetState",
        "Cancel",
        "GetState",
    ]);
});

test("Unconfirmed cancellation remains NEW", async () => {
    const f = setup("NEW", "NEW", true);

    assert.equal(
        await cancelVerifiedNewPayment(f.input),
        "NEW"
    );
});

for (const status of [
    "CONFIRMED",
    "AUTHORIZED",
    "AUTHORIZING",
    "CANCELED",
]) {
    test(`${status} must not be canceled`, async () => {
        const f = setup(status, "CANCELED");

        assert.equal(
            await cancelVerifiedNewPayment(f.input),
            status
        );

        assert.deepEqual(f.calls, ["GetState"]);
    });
}

test("Payment identity mismatch prevents cancellation", async () => {
    const f = setup("NEW", "CANCELED");

    f.input.amountKopecks = 5000;

    await assert.rejects(
        cancelVerifiedNewPayment(f.input),
        /RECOVERY_PAYMENT_MISMATCH/
    );

    assert.deepEqual(f.calls, ["GetState"]);
});
