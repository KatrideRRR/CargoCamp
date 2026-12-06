"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");


const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

function setup({
    password = "test-password",
    terminal = "test-terminal",
} = {}) {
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
                TBANK_TERMINAL_KEY: terminal,
                TBANK_PASSWORD: password,
            },
        },
        {
            warn() {},
            error() {},
        },
        async () => {
            throw new Error(
                "Network access forbidden"
            );
        }
    );

    return module.exports;
}

function signedNotification(client) {
    const body = {
        TerminalKey: "test-terminal",
        PaymentId: "12345",
        OrderId: "premium_1_7d_test",
        Status: "CONFIRMED",
        Amount: 250000,
        Success: true,
    };

    return {
        ...body,
        Token: client.makeToken(body),
    };
}

test("TBank webhook security: valid signature", () => {
    const client = setup();

    assert.equal(
        client.verifyNotificationToken(
            signedNotification(client)
        ),
        true
    );
});

test("TBank webhook security: changed payment amount", () => {
    const client = setup();

    const body = signedNotification(client);
    body.Amount = 1;

    assert.equal(
        client.verifyNotificationToken(body),
        false
    );
});

test("TBank webhook security: changed payment identity", () => {
    const client = setup();

    const body = signedNotification(client);
    body.PaymentId = "99999";

    assert.equal(
        client.verifyNotificationToken(body),
        false
    );
});

test("TBank webhook security: changed AccountToken", () => {
    const client = setup();

    const body = {
        RequestKey: "test-request",
        TerminalKey: "test-terminal",
        AccountToken: "test-account-token",
    };

    body.Token = client.makeToken(body);

    assert.equal(
        client.verifyNotificationToken(body),
        true
    );

    body.AccountToken = "different-token";

    assert.equal(
        client.verifyNotificationToken(body),
        false
    );
});

test("TBank webhook security: missing password", () => {
    const client = setup({
        password: "",
    });

    assert.equal(
        client.verifyNotificationToken(
            signedNotification(client)
        ),
        false
    );
});

test("TBank webhook security: missing terminal", () => {
    const client = setup({
        terminal: "",
    });

    assert.equal(
        client.verifyNotificationToken(
            signedNotification(client)
        ),
        false
    );
});

test("TBank webhook security: malformed signatures", () => {
    const client = setup();

    for (const token of [
        null,
        undefined,
        "",
        12345,
        {},
        [],
        "a".repeat(63),
        "a".repeat(65),
        "z".repeat(64),
    ]) {
        assert.equal(
            client.verifyNotificationToken({
                ...signedNotification(client),
                Token: token,
            }),
            false
        );
    }
});

test("TBank webhook security: missing notification", () => {
    const client = setup();

    for (const value of [
        null,
        undefined,
        [],
        "",
    ]) {
        assert.equal(
            client.verifyNotificationToken(value),
            false
        );
    }
});

test("TBank webhook security: incorrect signature", () => {
    const client = setup();

    assert.equal(
        client.verifyNotificationToken({
            ...signedNotification(client),
            Token: "0".repeat(64),
        }),
        false
    );
});

test("TBank webhook security: signature from different password", () => {
    const client = setup();

    const another = setup({
        password: "different-password",
    });

    assert.equal(
        client.verifyNotificationToken(
            signedNotification(another)
        ),
        false
    );
});

test("TBank webhook security: rejects another terminal", () => {
    const client = setup();

    const body = {
        TerminalKey: "another-terminal",
        PaymentId: "12345",
        Status: "CONFIRMED",
        Amount: 250000,
    };

    body.Token = client.makeToken(body);

    assert.equal(
        client.verifyNotificationToken(body),
        false
    );
});

test("TBank webhook security: rejects missing terminal", () => {
    const client = setup();

    const body = {
        PaymentId: "12345",
        Status: "CONFIRMED",
        Amount: 250000,
    };

    body.Token = client.makeToken(body);

    assert.equal(
        client.verifyNotificationToken(body),
        false
    );
});

test("TBank webhook security: rejects malformed terminal", () => {
    const client = setup();

    for (const terminal of [
        null,
        "",
        12345,
        {},
        [],
    ]) {
        const body = {
            TerminalKey: terminal,
            PaymentId: "12345",
            Status: "CONFIRMED",
        };

        body.Token = client.makeToken(body);

        assert.equal(
            client.verifyNotificationToken(body),
            false
        );
    }
});
