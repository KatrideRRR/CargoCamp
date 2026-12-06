"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    redactSensitiveText,
    redactSensitiveData,
} = require("../utils/sensitiveDataRedaction");

test("Redaction: hides AccountToken", () => {
    const result = redactSensitiveText(
        "AccountToken=TEST_ACCOUNT_SECRET"
    );

    assert.equal(
        result,
        "AccountToken=[HIDDEN]"
    );
});

test("Redaction: hides JSON payment credentials", () => {
    const result = redactSensitiveText(
        JSON.stringify({
            AccountToken: "SECRET_ACCOUNT",
            RebillId: "SECRET_REBILL",
            RequestKey: "SECRET_REQUEST",
            PaymentId: "12345",
        })
    );

    const parsed = JSON.parse(result);

    assert.equal(parsed.AccountToken, "[HIDDEN]");
    assert.equal(parsed.RebillId, "[HIDDEN]");
    assert.equal(parsed.RequestKey, "[HIDDEN]");
    assert.equal(parsed.PaymentId, "12345");
});

test("Redaction: hides quoted passwords containing spaces", () => {
    const result = redactSensitiveText(
        'password="secret with spaces"'
    );

    assert.equal(
        result.includes("secret with spaces"),
        false
    );
});

test("Redaction: hides JWT", () => {
    const result = redactSensitiveText(
        "Session eyJabc123.def456.ghi789"
    );

    assert.equal(
        result.includes("eyJabc123"),
        false
    );
});

test("Redaction: hides authorization credentials", () => {
    for (const value of [
        "Bearer secret-token",
        "Basic c2VjcmV0OnBhc3M=",
    ]) {
        assert.equal(
            redactSensitiveText(value)
                .includes(value),
            false
        );
    }
});

test("Redaction: hides card number", () => {
    for (const number of [
        "4111111111111111",
        "4111 1111 1111 1111",
        "4111-1111-1111-1111",
    ]) {
        assert.equal(
            redactSensitiveText(number),
            "[HIDDEN]"
        );
    }
});

test("Redaction: hides nested banking credentials", () => {
    const result = redactSensitiveData({
        payment: {
            AccountToken: "SECRET_ACCOUNT",
            account_token_encrypted: "SECRET_ENCRYPTED",
            tbankRebillId: "SECRET_REBILL",
            provider_request_key: "SECRET_REQUEST",
            token_fingerprint: "SECRET_FINGERPRINT",
        },
    });

    assert.equal(
        JSON.stringify(result).includes("SECRET_"),
        false
    );
});

test("Redaction: preserves ordinary payment metadata", () => {
    const input = {
        provider: "tbank",
        paymentId: "12345",
        orderId: 123,
        userId: 42,
        amount: 2500,
        status: "CONFIRMED",
        errorCode: "51",
    };

    const result = redactSensitiveData(input);

    assert.deepEqual(
        JSON.parse(JSON.stringify(result)),
        input
    );
});

test("Redaction: handles arrays", () => {
    const result = redactSensitiveData([
        {
            AccountToken: "SECRET_ONE",
        },
        {
            RebillId: "SECRET_TWO",
        },
    ]);

    assert.equal(
        JSON.stringify(result).includes("SECRET_"),
        false
    );
});

test("Redaction: does not modify original data", () => {
    const source = {
        AccountToken: "ORIGINAL_TOKEN",
        payment: {
            RebillId: "ORIGINAL_REBILL",
        },
    };

    const result = redactSensitiveData(source);

    assert.equal(
        result.AccountToken,
        "[HIDDEN]"
    );

    assert.equal(
        source.AccountToken,
        "ORIGINAL_TOKEN"
    );

    assert.equal(
        source.payment.RebillId,
        "ORIGINAL_REBILL"
    );
});

test("Redaction: handles circular data", () => {
    const source = {
        AccountToken: "SECRET",
    };

    source.self = source;

    const result = redactSensitiveData(source);

    assert.equal(result.self, "[CIRCULAR]");
    assert.equal(result.AccountToken, "[HIDDEN]");
});

test("Redaction: hides encryption configuration", () => {
    const result = redactSensitiveData({
        PAYMENT_TOKEN_ENCRYPTION_KEY: "SECRET_KEY",
        TBANK_PASSWORD: "SECRET_PASSWORD",
        CARGOCAMP_NOTIFY_SECRET: "SECRET_NOTIFY",
    });

    assert.equal(
        JSON.stringify(result).includes("SECRET_"),
        false
    );
});

test("Redaction: hides secrets inside error messages", () => {
    const result = redactSensitiveData({
        error: {
            message: "Bank failed: AccountToken=SECRET",
        },
    });

    assert.equal(
        JSON.stringify(result).includes("SECRET"),
        false
    );
});

test("Redaction: preserves masked card number", () => {
    assert.equal(
        redactSensitiveText("4111******1111"),
        "4111******1111"
    );
});

test("Redaction: handles different key spellings", () => {
    const result = redactSensitiveData({
        ACCOUNT_TOKEN: "SECRET",
        "account-token": "SECRET",
        AccountToken: "SECRET",
        account_token: "SECRET",
    });

    assert.equal(
        JSON.stringify(result).includes("SECRET"),
        false
    );
});

test("Redaction: hides credentials after error prefix", () => {
    for (const message of [
        "Bank failed: AccountToken=PRIVATE_VALUE",
        "Error: RebillId=PRIVATE_VALUE",
        "Details: RequestKey: PRIVATE_VALUE",
        'Bank response: AccountToken="PRIVATE_VALUE"',
        "Payment failed: password=PRIVATE_VALUE",
    ]) {
        assert.equal(
            redactSensitiveText(message)
                .includes("PRIVATE_VALUE"),
            false
        );
    }
});

test("Redaction: hides multiple credentials in error message", () => {
    const message =
        "Bank failed: AccountToken=SECRET_ONE, " +
        "RebillId=SECRET_TWO, " +
        "RequestKey=SECRET_THREE, " +
        "PaymentId=12345";

    const result = redactSensitiveText(message);

    assert.equal(result.includes("SECRET_ONE"), false);
    assert.equal(result.includes("SECRET_TWO"), false);
    assert.equal(result.includes("SECRET_THREE"), false);

    assert.match(result, /PaymentId=12345/);
});
