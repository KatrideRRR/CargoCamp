"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

function setup({
    ok = true,
    status = 200,
    data = {},
} = {}) {
    const logs = [];
    const calls = [];

    const source = fs.readFileSync(
        path.resolve(
            __dirname,
            "../config/tbankClient.js"
        ),
        "utf8"
    );

    const module = { exports: {} };

    const factory = new Function(
        "require",
        "module",
        "process",
        "console",
        "fetch",
        source
    );

    factory(
        name => {
            assert.equal(name, "crypto");
            return crypto;
        },
        module,
        {
            env: {
                TBANK_TERMINAL_KEY: "test-terminal",
                TBANK_PASSWORD: "test-password",
            },
        },
        {
            warn(...args) {
                logs.push(args);
            },
            error(...args) {
                logs.push(args);
            },
        },
        async (url, options) => {
            calls.push({ url, options });

            return {
                ok,
                status,
                async json() {
                    return data;
                },
            };
        }
    );

    return {
        client: module.exports,
        logs,
        calls,
    };
}

test("TBank errors: hides raw bank message", async () => {
    const { client, logs } = setup({
        data: {
            Success: false,
            ErrorCode: "51",
            Message: "AccountToken=PRIVATE_ACCOUNT",
            Details: "RebillId=PRIVATE_REBILL",
        },
    });

    await assert.rejects(
        client.requestTBank("Init"),
        error => {
            assert.equal(
                error.name,
                "TBankApiError"
            );

            assert.equal(
                error.code,
                "TBANK_51"
            );

            assert.equal(
                error.bankErrorCode,
                "51"
            );

            assert.equal(
                error.message.includes("PRIVATE_"),
                false
            );

            assert.equal(
                JSON.stringify(error)
                    .includes("PRIVATE_"),
                false
            );

            return true;
        }
    );

    assert.equal(
        JSON.stringify(logs).includes("PRIVATE_"),
        false
    );
});

test("TBank errors: preserves HTTP status", async () => {
    const { client } = setup({
        ok: false,
        status: 503,
        data: {
            ErrorCode: "999",
            Message: "PRIVATE_MESSAGE",
        },
    });

    await assert.rejects(
        client.requestTBank("Init"),
        {
            name: "TBankApiError",
            code: "TBANK_999",
            bankHttpStatus: 503,
        }
    );
});

test("TBank errors: rejects unsafe error codes", async () => {
    const { client, logs } = setup({
        data: {
            Success: false,
            ErrorCode: "PRIVATE_SECRET_CODE",
        },
    });

    await assert.rejects(
        client.requestTBank("Init"),
        error => {
            assert.equal(
                error.code,
                "TBANK_REQUEST_FAILED"
            );

            assert.equal(
                error.bankErrorCode,
                null
            );

            assert.equal(
                JSON.stringify(error)
                    .includes("PRIVATE_SECRET_CODE"),
                false
            );

            return true;
        }
    );

    assert.equal(
        JSON.stringify(logs)
            .includes("PRIVATE_SECRET_CODE"),
        false
    );
});

test("TBank errors: handles absent bank error code", async () => {
    const { client } = setup({
        data: {
            Success: false,
            Message: "PRIVATE_MESSAGE",
        },
    });

    await assert.rejects(
        client.requestTBank("GetState"),
        {
            name: "TBankApiError",
            code: "TBANK_REQUEST_FAILED",
            bankErrorCode: null,
        }
    );
});

test("TBank errors: accepts numeric bank error code", async () => {
    const { client } = setup({
        data: {
            Success: false,
            ErrorCode: 51,
        },
    });

    await assert.rejects(
        client.requestTBank("Charge"),
        {
            code: "TBANK_51",
            bankErrorCode: "51",
        }
    );
});

test("TBank client: successful response remains unchanged", async () => {
    const data = {
        Success: true,
        PaymentId: "12345",
        Status: "NEW",
        PaymentURL: "https://example.test/payment",
    };

    const { client, logs } = setup({ data });

    const result =
        await client.requestTBank("Init");

    assert.deepEqual(result, data);
    assert.equal(logs.length, 0);
});

test("TBank client: preserves GetCardList response", async () => {
    const data = [
        {
            CardId: "12345",
            Pan: "4111******1111",
            Status: "A",
        },
    ];

    const { client } = setup({ data });

    const result =
        await client.requestTBank("GetCardList");

    assert.deepEqual(result, data);
});

test("TBank errors: does not log outgoing credentials", async () => {
    const { client, logs } = setup({
        data: {
            Success: false,
            ErrorCode: "51",
        },
    });

    await assert.rejects(
        client.requestTBank("ChargeQr", {
            PaymentId: "12345",
            AccountToken: "PRIVATE_ACCOUNT_TOKEN",
        })
    );

    assert.equal(
        JSON.stringify(logs)
            .includes("PRIVATE_ACCOUNT_TOKEN"),
        false
    );
});
