"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    normalizePremiumRequest,
    assertSamePremiumPurchase,
    existingPremiumPaymentResponse,
} = require("../services/premiumPaymentIntentRules");

const base = {
    userId: 1,
    provider: "tbank",
    duration: "7d",
    requestKey:
        "11111111-1111-4111-8111-111111111111",
};

const sbp = {
    ...base,
    paymentMode: "sbp",
    nspkBankId: "100000000111",
};

test("Premium SBP: ordinary payment", () => {
    const result = normalizePremiumRequest(sbp);

    assert.equal(result.paymentMode, "sbp");
    assert.equal(result.amountKopecks, 250000);
    assert.equal(result.agreementConfirmed, false);
    assert.equal(
        result.nspkBankId,
        "100000000111"
    );
});

test("Premium SBP: 30 day price is unchanged", () => {
    const result = normalizePremiumRequest({
        ...sbp,
        duration: "30d",
    });

    assert.equal(
        result.amountKopecks,
        900000
    );
});

test("Premium SBP: requires selected bank", () => {
    assert.throws(() =>
        normalizePremiumRequest({
            ...sbp,
            nspkBankId: null,
        })
    );
});

test("Premium SBP: unavailable for YooKassa", () => {
    assert.throws(() =>
        normalizePremiumRequest({
            ...sbp,
            provider: "yookassa",
        })
    );
});

test("Premium SBP: binding requires consent", () => {
    assert.throws(() =>
        normalizePremiumRequest({
            ...sbp,
            paymentMode: "sbp_bind",
            agreementConfirmed: false,
        })
    );
});

test("Premium SBP: accepts voluntary binding", () => {
    const result = normalizePremiumRequest({
        ...sbp,
        paymentMode: "sbp_bind",
        agreementConfirmed: true,
    });

    assert.equal(
        result.agreementConfirmed,
        true
    );
});

test("Premium SBP: accepts saved payment method", () => {
    const result = normalizePremiumRequest({
        ...base,
        paymentMode: "saved_sbp",
        savedPaymentMethodId: 25,
    });

    assert.equal(
        result.savedPaymentMethodId,
        25
    );
});

test("Premium SBP: rejects missing saved method", () => {
    assert.throws(() =>
        normalizePremiumRequest({
            ...base,
            paymentMode: "saved_sbp",
        })
    );
});

test("Premium SBP: rejects saved method for ordinary payment", () => {
    assert.throws(() =>
        normalizePremiumRequest({
            ...sbp,
            savedPaymentMethodId: 25,
        })
    );
});

test("Premium SBP: rejects bank for card payment", () => {
    assert.throws(() =>
        normalizePremiumRequest({
            ...sbp,
            paymentMode: "redirect",
        })
    );
});

test("Premium SBP: repeated purchase cannot change bank", () => {
    const request = normalizePremiumRequest(sbp);

    const intent = {
        user_id: 1,
        provider: "tbank",
        duration: "7d",
        payment_mode: "sbp",
        amount_kopecks: 250000,
        agreement_confirmed: 0,
        nspk_bank_id: "100000000111",
        saved_payment_method_id: null,
    };

    assert.doesNotThrow(() =>
        assertSamePremiumPurchase(
            intent,
            request
        )
    );

    assert.throws(() =>
        assertSamePremiumPurchase(
            intent,
            {
                ...request,
                nspkBankId: "100000000005",
            }
        )
    );
});

test("Premium SBP: repeated purchase cannot change saved account", () => {
    const request = normalizePremiumRequest({
        ...base,
        paymentMode: "saved_sbp",
        savedPaymentMethodId: 25,
    });

    const intent = {
        user_id: 1,
        provider: "tbank",
        duration: "7d",
        payment_mode: "saved_sbp",
        amount_kopecks: 250000,
        agreement_confirmed: 0,
        saved_payment_method_id: 25,
    };

    assert.throws(() =>
        assertSamePremiumPurchase(
            intent,
            {
                ...request,
                savedPaymentMethodId: 26,
            }
        )
    );
});

test("Premium SBP: does not expose ordinary card payment URL", () => {
    for (const mode of [
        "sbp",
        "sbp_bind",
        "saved_sbp",
    ]) {
        const response =
            existingPremiumPaymentResponse({
                id: 1,
                provider: "tbank",
                payment_mode: mode,
                payment_status: "pending",
                confirmation_url:
                    "https://example.test/card-payment",
            });

        assert.equal(
            response.confirmationUrl,
            null
        );
    }
});

test("Premium SBP: existing card payment remains compatible", () => {
    const result = normalizePremiumRequest({
        ...base,
        paymentMode: "redirect",
    });

    assert.equal(
        result.paymentMode,
        "redirect"
    );

    assert.equal(
        result.amountKopecks,
        250000
    );
});
