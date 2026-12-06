"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    verifyTbankChargeCandidate,
} = require("../services/tbankChargeVerificationRules");

const payment = {
    Success: true,
    TerminalKey: "test-terminal",
    PaymentId: "12345",
    OrderId: "test-order",
    Amount: 20000,
    Status: "NEW",
};

function verify(overrides = {}, expected = {}) {
    return verifyTbankChargeCandidate({
        payment: {
            ...payment,
            ...overrides,
        },
        terminalKey: "test-terminal",
        paymentId: "12345",
        orderId: "test-order",
        amountKopecks: 20000,
        ...expected,
    });
}

test("Charge verification accepts matching payment", () => {
    assert.equal(verify(), true);
});

for (const [field, value] of [
    ["Success", false],
    ["TerminalKey", "foreign-terminal"],
    ["PaymentId", "99999"],
    ["OrderId", "foreign-order"],
    ["Amount", 1],
    ["Status", "CONFIRMED"],
    ["Status", "AUTHORIZED"],
    ["Status", "AUTHORIZING"],
    ["Status", "DEADLINE_EXPIRED"],
    ["Status", "CANCELED"],
    ["Status", null],
]) {
    test(`Charge verification rejects ${field}=${value}`, () => {
        assert.throws(
            () => verify({ [field]: value }),
            { code: "TBANK_CHARGE_VERIFICATION_FAILED" }
        );
    });
}

for (const [field, value] of [
    ["terminalKey", ""],
    ["paymentId", ""],
    ["orderId", ""],
    ["amountKopecks", 0],
    ["amountKopecks", -1],
    ["amountKopecks", 1.5],
]) {
    test(`Charge verification rejects expected ${field}=${value}`, () => {
        assert.throws(
            () => verify({}, { [field]: value }),
            { code: "TBANK_CHARGE_VERIFICATION_FAILED" }
        );
    });
}
