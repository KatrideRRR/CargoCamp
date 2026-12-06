"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    getSbpPaymentPurpose,
    isConfirmedSbpPayment,
} = require("../services/tbankSbpPaymentPurposeRules");

test("SBP purpose: resolves Premium table", () => {
    assert.equal(
        getSbpPaymentPurpose("premium").table,
        "premium_payment_intents"
    );
});

test("SBP purpose: resolves debt table", () => {
    assert.equal(
        getSbpPaymentPurpose("debt").table,
        "debt_payment_intents"
    );
});

for (const purpose of [
    null,
    "",
    "unknown",
    "promotion",
    "__proto__",
    "constructor",
    "users",
    "premium; DROP TABLE users",
]) {
    test(`SBP purpose: rejects ${purpose}`, () => {
        assert.throws(
            () => getSbpPaymentPurpose(purpose),
            { httpStatus: 400 }
        );
    });
}

const purchase = {
    provider: "tbank",
    payment_status: "succeeded",
    provider_status: "CONFIRMED",
};

test("SBP purpose: confirmed Premium accepted", () => {
    assert.equal(
        isConfirmedSbpPayment({
            purpose: "premium",
            purchase,
        }),
        true
    );
});

test("SBP purpose: Premium requires bank confirmation", () => {
    assert.equal(
        isConfirmedSbpPayment({
            purpose: "premium",
            purchase: {
                ...purchase,
                provider_status: "NEW",
            },
        }),
        false
    );
});

test("SBP purpose: settled debt accepted", () => {
    assert.equal(
        isConfirmedSbpPayment({
            purpose: "debt",
            purchase: {
                provider: "tbank",
                payment_status: "succeeded",
            },
        }),
        true
    );
});

for (const purpose of ["premium", "debt"]) {
    for (const status of [
        "creating",
        "pending",
        "unknown",
        "failed",
    ]) {
        test(`SBP purpose: rejects ${purpose} ${status}`, () => {
            assert.equal(
                isConfirmedSbpPayment({
                    purpose,
                    purchase: {
                        ...purchase,
                        payment_status: status,
                    },
                }),
                false
            );
        });
    }

    test(`SBP purpose: rejects YooKassa for ${purpose}`, () => {
        assert.equal(
            isConfirmedSbpPayment({
                purpose,
                purchase: {
                    ...purchase,
                    provider: "yookassa",
                },
            }),
            false
        );
    });
}
