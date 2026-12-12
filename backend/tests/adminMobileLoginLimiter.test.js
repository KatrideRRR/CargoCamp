"use strict";

const {
    test,
    beforeEach,
} = require("node:test");

const assert = require("node:assert/strict");

const {
    adminMobileLoginLimiter,
    resetForTests,
} = require("../utils/adminMobileLoginLimiter");

beforeEach(resetForTests);

function attempt(ip, phone) {
    let allowed = false;
    let status = 200;

    const headers = {};

    const req = {
        ip,
        socket: {},
        body: { phone },
    };

    const res = {
        set(key, value) {
            headers[key] = value;
            return this;
        },

        status(value) {
            status = value;
            return this;
        },

        json() {
            return this;
        },
    };

    adminMobileLoginLimiter(
        req,
        res,
        () => {
            allowed = true;
        }
    );

    return { allowed, status, headers };
}

test("First login attempt is permitted", () => {
    assert.equal(
        attempt("192.0.2.1", "79000000001").allowed,
        true
    );
});

test("Sixth attempt for the same phone is blocked", () => {
    for (let i = 0; i < 5; i++) {
        assert.equal(
            attempt("192.0.2.1", "79000000001").allowed,
            true
        );
    }

    const result =
        attempt("192.0.2.1", "79000000001");

    assert.equal(result.allowed, false);
    assert.equal(result.status, 429);
    assert.ok(Number(result.headers["Retry-After"]) > 0);
});

test("Changing IP cannot bypass phone limit", () => {
    for (let i = 1; i <= 5; i++) {
        assert.equal(
            attempt(`192.0.2.${i}`, "79000000001").allowed,
            true
        );
    }

    assert.equal(
        attempt("192.0.2.100", "79000000001").status,
        429
    );
});

test("Changing phone cannot bypass IP limit", () => {
    for (let i = 0; i < 10; i++) {
        const phone =
            "790000000" + String(i).padStart(2, "0");

        assert.equal(
            attempt("192.0.2.1", phone).allowed,
            true
        );
    }

    assert.equal(
        attempt("192.0.2.1", "79000000100").status,
        429
    );
});

test("Independent IP and phone remain available", () => {
    for (let i = 0; i < 5; i++) {
        attempt("192.0.2.1", "79000000001");
    }

    assert.equal(
        attempt("192.0.2.2", "79000000002").allowed,
        true
    );
});

test("Invalid phone input still counts toward IP limit", () => {
    for (let i = 0; i < 10; i++) {
        assert.equal(
            attempt("192.0.2.1", "invalid").allowed,
            true
        );
    }

    assert.equal(
        attempt("192.0.2.1", "invalid").status,
        429
    );
});

test("Login limit expires after fifteen minutes", (t) => {
    const start = Date.now();

    t.mock.method(Date, "now", () => start);

    for (let i = 0; i < 5; i++) {
        attempt("192.0.2.1", "79000000001");
    }

    assert.equal(
        attempt("192.0.2.1", "79000000001").status,
        429
    );

    t.mock.restoreAll();

    t.mock.method(
        Date,
        "now",
        () => start + 15 * 60 * 1000 + 1
    );

    assert.equal(
        attempt("192.0.2.1", "79000000001").allowed,
        true
    );
});
