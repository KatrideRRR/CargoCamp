"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    classifyProviderStatus,
    existingPremiumPaymentResponse,
    isActivePremiumStatus,
} = require("../services/premiumPaymentIntentRules");

test("Истекший платеж Т-Банка не блокирует новую покупку Premium", () => {
    const status = classifyProviderStatus(
        "tbank",
        "DEADLINE_EXPIRED"
    );

    assert.equal(status, "failed");
    assert.equal(isActivePremiumStatus(status), false);

    const response = existingPremiumPaymentResponse({
        id: 1,
        provider: "tbank",
        provider_payment_id: "test-payment",
        provider_status: "DEADLINE_EXPIRED",
        payment_status: status,
        payment_mode: "redirect_bind",
    });

    assert.equal(response.paid, false);
    assert.equal(response.success, false);
    assert.equal(response.paymentProcessing, false);
});

test("Незавершенные платежи сохраняют защиту от повторного списания", () => {
    for (const status of [
        "NEW",
        "FORM_SHOWED",
        "AUTHORIZING",
        "AUTHORIZED",
        "CONFIRMING",
    ]) {
        assert.equal(
            classifyProviderStatus("tbank", status),
            "pending"
        );
    }

    assert.equal(
        classifyProviderStatus("tbank", "CONFIRMED"),
        "succeeded"
    );
});
