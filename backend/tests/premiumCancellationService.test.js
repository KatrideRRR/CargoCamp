"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    loadIsolatedService,
} = require("./helpers/loadIsolatedService");

const rules = require(
    "../services/premiumPaymentIntentRules"
);

const verification = require(
    "../services/premiumPaymentVerification"
);

const queue = require(
    "../services/tbankRejectedChargeQueue"
);

function setup({
    status = "NEW",
    afterCancel = "CANCELED",
    paymentMode = "redirect",
    wrongIdentity = false,
    cancelError = false,
} = {}) {
    const calls = [];
    const receipts = [];

    const intent = {
        id: 4,
        user_id: 1,
        provider: "tbank",
        duration: "7d",
        payment_mode: paymentMode,
        amount_kopecks: 250000,
        provider_payment_id: "payment-4",
        provider_order_id: "premium-test-4",
        request_key: "test-request",
        payment_status: "pending",
        provider_status: "NEW",
    };

    let bankStatus = status;

    const requestTBank = async method => {
        calls.push(method);

        if (method === "Cancel") {
            bankStatus = afterCancel;

            if (cancelError) {
                throw new Error("Timeout");
            }
        }

        return {
            Success: true,
            PaymentId: wrongIdentity
                ? "wrong-payment"
                : intent.provider_payment_id,
            OrderId: intent.provider_order_id,
            TerminalKey: "test-terminal",
            Status: bankStatus,
            Amount: bankStatus === "CANCELED"
                ? 0
                : 250000,
        };
    };

    const sequelize = {
        async query(sql, options = {}) {
            if (sql.includes("UPDATE premium_payment_intents")) {
                intent.payment_status =
                    options.replacements.paymentStatus;

                intent.provider_status =
                    options.replacements.providerStatus;

                return [];
            }

            if (
                sql.includes("SELECT") &&
                sql.includes("premium_payment_intents")
            ) {
                return [{ ...intent }];
            }

            throw new Error("Unexpected SQL");
        },

        async transaction(callback) {
            return callback({
                LOCK: { UPDATE: "UPDATE" },
            });
        },
    };

    const service = loadIsolatedService(
        "premiumPaymentReconciliationService.js",
        {
            sequelize: {
                QueryTypes: { SELECT: "SELECT" },
            },

            "../models": {
                sequelize,
                User: {
                    findByPk: async () => ({ id: 1 }),
                },
            },

            "../config/tbankClient": { requestTBank },

            "../config/yookassaClient": {},

            "./paymentReceiptService": {
                applyConfirmedPayment: async payment => {
                    receipts.push(payment);
                },
            },

            "./businessCashService": {
                sendBusinessCashPayment: async () => {},
            },

            "./premiumPaymentVerification": verification,
            "./premiumPaymentIntentRules": rules,
            "./tbankRejectedChargeQueue": queue,
        }
    );

    return {
        calls,
        receipts,
        intent,

        async cancel() {
            const previous =
                process.env.TBANK_TERMINAL_KEY;

            process.env.TBANK_TERMINAL_KEY =
                "test-terminal";

            try {
                return await service.cancelPremiumPayment({
                    intentId: 4,
                    userId: 1,
                });
            } finally {
                if (previous === undefined) {
                    delete process.env.TBANK_TERMINAL_KEY;
                } else {
                    process.env.TBANK_TERMINAL_KEY = previous;
                }
            }
        },
    };
}

test("Premium NEW: отменяется без активации", async () => {
    const f = setup();
    const result = await f.cancel();

    assert.equal(result.paid, false);
    assert.equal(result.paymentProcessing, false);
    assert.equal(f.intent.payment_status, "failed");
    assert.equal(f.intent.provider_status, "CANCELED");
    assert.equal(f.receipts.length, 0);
    assert.equal(
        f.calls.filter(x => x === "Cancel").length,
        1
    );
});

test("Premium CANCELED: повторная отмена не нужна", async () => {
    const f = setup({ status: "CANCELED" });

    await f.cancel();

    assert.equal(f.intent.payment_status, "failed");
    assert.equal(f.calls.includes("Cancel"), false);
});

test("Premium CONFIRMED: оплата учитывается", async () => {
    const f = setup({ status: "CONFIRMED" });
    const result = await f.cancel();

    assert.equal(result.paid, true);
    assert.equal(f.intent.payment_status, "succeeded");
    assert.equal(f.calls.includes("Cancel"), false);
    assert.equal(f.receipts.length, 1);
});

for (const status of [
    "AUTHORIZED",
    "AUTHORIZING",
    "CONFIRMING",
    "3DS_CHECKING",
]) {
    test(`Premium ${status}: отмена не выполняется`, async () => {
        const f = setup({ status });
        const result = await f.cancel();

        assert.equal(result.paymentProcessing, true);
        assert.equal(f.calls.includes("Cancel"), false);
        assert.equal(f.receipts.length, 0);
    });
}

test("Premium: чужой PaymentId отклоняется", async () => {
    const f = setup({ wrongIdentity: true });

    await assert.rejects(() => f.cancel());

    assert.equal(f.calls.includes("Cancel"), false);
    assert.equal(f.intent.payment_status, "pending");
});

test("Premium: потеря ответа Cancel не мешает сверке", async () => {
    const f = setup({ cancelError: true });
    const result = await f.cancel();

    assert.equal(result.paymentProcessing, false);
    assert.equal(f.intent.payment_status, "failed");
});

test("Premium: неподтверждённая отмена сохраняет блокировку", async () => {
    const f = setup({
        afterCancel: "NEW",
        cancelError: true,
    });

    const result = await f.cancel();

    assert.equal(result.paymentProcessing, true);
    assert.equal(f.intent.payment_status, "pending");
});

test("Premium: автосписание не отменяется этим API", async () => {
    const f = setup({
        paymentMode: "saved_card",
    });

    await f.cancel();

    assert.equal(f.calls.includes("Cancel"), false);
});


test("Premium FORM_SHOWED: отменяет неоплаченную форму", async () => {
    const f = setup({ status: "FORM_SHOWED" });
    const result = await f.cancel();

    assert.equal(result.paid, false);
    assert.equal(result.paymentProcessing, false);
    assert.equal(f.intent.payment_status, "failed");
    assert.equal(f.intent.provider_status, "CANCELED");
    assert.equal(f.receipts.length, 0);
    assert.equal(
        f.calls.filter(x => x === "Cancel").length,
        1
    );
});

test("Premium FORM_SHOWED: неподтверждённая отмена не разблокирует оплату", async () => {
    const f = setup({
        status: "FORM_SHOWED",
        afterCancel: "FORM_SHOWED",
        cancelError: true,
    });

    const result = await f.cancel();

    assert.equal(result.paymentProcessing, true);
    assert.equal(f.intent.payment_status, "pending");
    assert.equal(f.receipts.length, 0);
});
