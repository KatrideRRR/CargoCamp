"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

const {
    encryptPaymentToken,
    decryptPaymentToken,
    fingerprintPaymentToken,
} = require("../services/paymentTokenCrypto");

process.env.PAYMENT_TOKEN_ENCRYPTION_KEY =
    crypto.randomBytes(32).toString("hex");

const token = "test-bank-account-token";

const context = {
    userId: 1,
    methodType: "sbp",
};

test("Payment token: encrypts and decrypts", () => {
    const encrypted = encryptPaymentToken(token, context);

    assert.notEqual(encrypted, token);
    assert.equal(encrypted.includes(token), false);

    assert.equal(
        decryptPaymentToken(encrypted, context),
        token
    );
});

test("Payment token: encryption uses random IV", () => {
    assert.notEqual(
        encryptPaymentToken(token, context),
        encryptPaymentToken(token, context)
    );
});

test("Payment token: rejects modified ciphertext", () => {
    const parts = encryptPaymentToken(
        token,
        context
    ).split(".");

    const bytes = Buffer.from(
        parts[3],
        "base64"
    );

    bytes[0] ^= 1;

    parts[3] = bytes.toString("base64");

    assert.throws(() =>
        decryptPaymentToken(
            parts.join("."),
            context
        )
    );
});

test("Payment token: rejects another user's token", () => {
    const encrypted = encryptPaymentToken(
        token,
        context
    );

    assert.throws(() =>
        decryptPaymentToken(encrypted, {
            userId: 2,
            methodType: "sbp",
        })
    );
});

test("Payment token: rejects different method type", () => {
    const encrypted = encryptPaymentToken(
        token,
        context
    );

    assert.throws(() =>
        decryptPaymentToken(encrypted, {
            userId: 1,
            methodType: "card",
        })
    );
});

test("Payment token: fingerprint is deterministic", () => {
    assert.equal(
        fingerprintPaymentToken(token, context),
        fingerprintPaymentToken(token, context)
    );
});

test("Payment token: fingerprints distinguish accounts", () => {
    assert.notEqual(
        fingerprintPaymentToken(token, context),
        fingerprintPaymentToken(
            "another-bank-token",
            context
        )
    );
});

test("Payment token: fingerprints distinguish users", () => {
    assert.notEqual(
        fingerprintPaymentToken(token, context),
        fingerprintPaymentToken(token, {
            userId: 2,
            methodType: "sbp",
        })
    );
});

test("Payment token: rejects empty token", () => {
    assert.throws(() =>
        encryptPaymentToken("", context)
    );
});

test("Payment token: rejects missing encryption key", () => {
    const previous =
        process.env.PAYMENT_TOKEN_ENCRYPTION_KEY;

    try {
        delete process.env.PAYMENT_TOKEN_ENCRYPTION_KEY;

        assert.throws(() =>
            encryptPaymentToken(token, context)
        );
    } finally {
        process.env.PAYMENT_TOKEN_ENCRYPTION_KEY =
            previous;
    }
});

test("Payment token: rejects incorrect encryption key", () => {
    const previous =
        process.env.PAYMENT_TOKEN_ENCRYPTION_KEY;

    const encrypted = encryptPaymentToken(
        token,
        context
    );

    try {
        process.env.PAYMENT_TOKEN_ENCRYPTION_KEY =
            crypto.randomBytes(32).toString("hex");

        assert.throws(() =>
            decryptPaymentToken(
                encrypted,
                context
            )
        );
    } finally {
        process.env.PAYMENT_TOKEN_ENCRYPTION_KEY =
            previous;
    }
});
