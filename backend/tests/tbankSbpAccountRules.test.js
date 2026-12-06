"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    validateConfirmedSbpAccount,
} = require("../services/tbankSbpAccountRules");

function fixture() {
    return {
        purchase: {
            id: 101,
            user_id: 1,
            provider: "tbank",
            duration: "7d",
            payment_mode: "sbp_bind",
            agreement_confirmed: 1,
            payment_status: "succeeded",
            provider_status: "CONFIRMED",
            provider_payment_id: "12345",
            provider_order_id: "premium_1_7d_test",
            amount_kopecks: 250000,
            nspk_bank_id: "100000000111",
        },
        binding: {
            id: 55,
            user_id: 1,
            purpose: "premium",
            payment_intent_id: 101,
            status: "pending",
            provider_payment_id: "12345",
            provider_order_id: "premium_1_7d_test",
            provider_request_key: "12345678901234567890",
            expected_amount_kopecks: 250000,
            nspk_bank_id: "100000000111",
            consent_version: "1.0",
            consent_at: new Date(),
        },
        paymentId: "12345",
        requestKey: "12345678901234567890",
        accountToken: "test-account-token",
    };
}

test("SBP account: accepts confirmed purchase", () => {
    const result =
        validateConfirmedSbpAccount(fixture());

    assert.equal(result.userId, 1);
    assert.equal(result.bindingId, 55);
    assert.equal(result.paymentIntentId, 101);
});

test("SBP account: does not return raw token", () => {
    const result =
        validateConfirmedSbpAccount(fixture());

    assert.equal(result.accountToken, undefined);

    assert.equal(
        JSON.stringify(result)
            .includes("test-account-token"),
        false
    );
});

const invalidCases = [
    [
        "foreign user",
        value => value.binding.user_id = 2,
    ],
    [
        "foreign purchase",
        value => value.binding.payment_intent_id = 102,
    ],
    [
        "missing consent",
        value => value.purchase.agreement_confirmed = 0,
    ],
    [
        "ordinary SBP payment",
        value => value.purchase.payment_mode = "sbp",
    ],
    [
        "unconfirmed payment",
        value => value.purchase.payment_status = "pending",
    ],
    [
        "unconfirmed bank status",
        value => value.purchase.provider_status = "AUTHORIZED",
    ],
    [
        "revoked binding",
        value => value.binding.status = "revoked",
    ],
    [
        "failed binding",
        value => value.binding.status = "failed",
    ],
    [
        "completed binding",
        value => value.binding.status = "bound",
    ],
    [
        "different amount",
        value => value.binding.expected_amount_kopecks = 900000,
    ],
    [
        "different order",
        value => value.binding.provider_order_id = "another-order",
    ],
    [
        "different bank",
        value => value.binding.nspk_bank_id = "100000000005",
    ],
    [
        "different PaymentId",
        value => value.paymentId = "99999",
    ],
    [
        "different RequestKey",
        value => value.requestKey = "98765432109876543210",
    ],
    [
        "missing registered RequestKey",
        value => value.binding.provider_request_key = null,
    ],
    [
        "empty AccountToken",
        value => value.accountToken = "",
    ],
    [
        "oversized AccountToken",
        value => value.accountToken = "x".repeat(8193),
    ],
    [
        "missing consent version",
        value => value.binding.consent_version = null,
    ],
    [
        "missing consent timestamp",
        value => value.binding.consent_at = null,
    ],
    [
        "wrong provider",
        value => value.purchase.provider = "yookassa",
    ],
];

for (const [name, mutate] of invalidCases) {
    test(`SBP account: rejects ${name}`, () => {
        const value = fixture();

        mutate(value);

        assert.throws(
            () => validateConfirmedSbpAccount(value),
            {
                httpStatus: 409,
            }
        );
    });
}
