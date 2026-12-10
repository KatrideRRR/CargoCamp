"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    safeOperationalError,
    smsProviderFailureCode,
    smsTransportFailureCode,
} = require("../utils/safeOperationalError");

test("SMS recipient error code is preserved", () => {
    assert.equal(
        smsProviderFailureCode(
            { status_code: 100 },
            { status_code: 201 }
        ),
        "SMS_RU_201"
    );
});

test("SMS provider error code is preserved", () => {
    assert.equal(
        smsProviderFailureCode(
            { status_code: "230" },
            null
        ),
        "SMS_RU_230"
    );
});

test("SMS malformed responses expose no private data", () => {
    for (const raw of [
        null,
        undefined,
        "",
        "password=secret",
        "79999999999",
        { token: "secret" },
        true,
        100,
    ]) {
        assert.equal(
            smsProviderFailureCode(
                { status_code: raw },
                { status_code: raw }
            ),
            "SMS_RU_INVALID_RESPONSE"
        );
    }
});

test("SMS transport preserves known technical codes", () => {
    for (const code of [
        "ECONNABORTED",
        "ECONNRESET",
        "ETIMEDOUT",
        "ENOTFOUND",
    ]) {
        assert.equal(
            smsTransportFailureCode({ code }),
            code
        );
    }
});

test("SMS transport rejects arbitrary provider content", () => {
    assert.equal(
        smsTransportFailureCode({
            code: "SECRET_VALUE",
            config: {
                data: "private-message",
            },
        }),
        "SMS_RU_TRANSPORT_FAILED"
    );
});

test("safe errors preserve nested database codes", () => {
    assert.deepEqual(
        safeOperationalError({
            name: "SequelizeDatabaseError",
            original: {
                code: "ER_LOCK_DEADLOCK",
                sql: "private-sql",
            },
            message: "private-message",
            stack: "private-stack",
            config: {
                headers: {
                    authorization: "private-token",
                },
            },
        }),
        {
            name: "SequelizeDatabaseError",
            code: "ER_LOCK_DEADLOCK",
        }
    );
});

test("safe errors reject malformed diagnostic fields", () => {
    assert.deepEqual(
        safeOperationalError({
            name: "password=secret",
            code: "token=secret",
        }),
        {
            name: "Error",
            code: "UNSPECIFIED",
        }
    );
});

test("safe errors handle missing values", () => {
    for (const value of [
        null,
        undefined,
        "private-error",
    ]) {
        assert.deepEqual(
            safeOperationalError(value),
            {
                name: "Error",
                code: "UNSPECIFIED",
            }
        );
    }
});
