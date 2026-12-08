"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    classifyProviderStatus,
    isActivePremiumStatus,
    existingPremiumPaymentResponse,
} = require("../services/premiumPaymentIntentRules");

for (const status of [
    "CANCELED",
    "REJECTED",
    "AUTH_FAIL",
    "DEADLINE_EXPIRED",
]) {
    test(`Premium: ${status} releases active slot`, () => {
        const localStatus =
            classifyProviderStatus("tbank", status);

        assert.equal(localStatus, "failed");
        assert.equal(
            isActivePremiumStatus(localStatus),
            false
        );

        const response =
            existingPremiumPaymentResponse({
                id: 1,
                provider: "tbank",
                duration: "7d",
                payment_mode: "redirect",
                provider_payment_id: "test-payment",
                payment_status: localStatus,
                provider_status: status,
            });

        assert.equal(response.paid, false);
        assert.equal(response.success, false);
        assert.equal(
            response.paymentProcessing,
            false
        );
    });
}

for (const status of [
    "NEW",
    "FORM_SHOWED",
    "AUTHORIZING",
    "3DS_CHECKING",
    "3DS_CHECKED",
    "AUTHORIZED",
    "CONFIRMING",
    "UNKNOWN",
]) {
    test(`Premium: ${status} retains payment protection`, () => {
        const localStatus =
            classifyProviderStatus("tbank", status);

        assert.equal(
            isActivePremiumStatus(localStatus),
            true
        );
    });
}

test("Premium: confirmed payment remains successful", () => {
    assert.equal(
        classifyProviderStatus(
            "tbank",
            "CONFIRMED"
        ),
        "succeeded"
    );
});
