"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");

const {
    loadIsolatedRouter,
} = require("./helpers/loadIsolatedRouter");

const REFRESH = "a".repeat(96);
const NEXT_REFRESH = "b".repeat(96);

async function createServer(t, options = {}) {
    const calls = [];

    const user = {
        id: 100,
        role: "admin",
        accountDeletionState: "active",
        password: "test-hash",
        ...options.user,
    };

    const session = {
        token: "test-access-token",
        refreshToken: REFRESH,
        expiresAt: new Date("2030-01-01"),
    };

    const router = loadIsolatedRouter(
        "adminMobileSession.js",
        {
            express,

            bcrypt: {
                async compare(password) {
                    return password === "test-password";
                },
            },

            "../utils/adminMobileLoginLimiter": require("../utils/adminMobileLoginLimiter"),
        "../models": {
                User: {
                    async findOne() {
                        return options.missingUser
                            ? null
                            : user;
                    },
                },
            },

            "../services/authSessionService": {
                async createAuthSession(user, scope) {
                    calls.push(["login", user.id, scope]);
                    return session;
                },

                async refreshAuthSession(token, scope) {
                    calls.push(["refresh", token, scope]);

                    if (options.refreshError) {
                        throw options.refreshError;
                    }

                    return {
                        ...session,
                        token: "next-access-token",
                        refreshToken: NEXT_REFRESH,
                    };
                },

                async revokeAuthSession(token, scope) {
                    calls.push(["logout", token, scope]);

                    if (options.logoutError) {
                        throw new Error("TEST_FAILURE");
                    }
                },
            },
        }
    );

    const app = express();

    app.use(express.json());
    app.use("/api/admin/mobile/session", router);

    const server = await new Promise(resolve => {
        const instance = app.listen(
            0,
            "127.0.0.1",
            () => resolve(instance)
        );
    });

    t.after(() => new Promise(resolve => {
        server.close(resolve);
    }));

    async function request(
        action,
        body,
        origin = "capacitor://localhost"
    ) {
        return fetch(
            `http://127.0.0.1:${server.address().port}`
            + `/api/admin/mobile/session/${action}`,
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    ...(origin ? { Origin: origin } : {}),
                },
                body: JSON.stringify(body),
            }
        );
    }

    return { request, calls };
}

const LOGIN = {
    phone: "79990000001",
    password: "test-password",
};

test("Mobile admin: iOS login", async t => {
    const ctx = await createServer(t);
    const res = await ctx.request("login", LOGIN);
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.equal(body.token, "test-access-token");
    assert.equal(body.refreshToken, REFRESH);
    assert.equal(res.headers.get("set-cookie"), null);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.deepEqual(ctx.calls, [["login", 100, "admin"]]);
});

test("Mobile admin: Android login", async t => {
    const ctx = await createServer(t);

    const res = await ctx.request(
        "login", LOGIN, "https://localhost"
    );

    assert.equal(res.status, 200);
});

test("Mobile admin: external origin rejected", async t => {
    const ctx = await createServer(t);

    const res = await ctx.request(
        "login", LOGIN, "https://example.invalid"
    );

    assert.equal(res.status, 403);
    assert.equal(ctx.calls.length, 0);
});

test("Mobile admin: missing origin rejected", async t => {
    const ctx = await createServer(t);
    const res = await ctx.request("login", LOGIN, null);

    assert.equal(res.status, 403);
    assert.equal(ctx.calls.length, 0);
});

test("Mobile admin: invalid input rejected", async t => {
    const ctx = await createServer(t);

    for (const body of [
        {},
        { ...LOGIN, phone: "123" },
        { ...LOGIN, password: "" },
        { ...LOGIN, password: "x".repeat(257) },
    ]) {
        const res = await ctx.request("login", body);
        assert.equal(res.status, 400);
    }

    assert.equal(ctx.calls.length, 0);
});

test("Mobile admin: incorrect password rejected", async t => {
    const ctx = await createServer(t);

    const res = await ctx.request("login", {
        ...LOGIN,
        password: "incorrect",
    });

    assert.equal(res.status, 401);
    assert.equal(ctx.calls.length, 0);
});

for (const role of ["user", "banned"]) {
    test(`Mobile admin: ${role} cannot login`, async t => {
        const ctx = await createServer(t, {
            user: { role },
        });

        const res = await ctx.request("login", LOGIN);

        assert.equal(res.status, 401);
        assert.equal(ctx.calls.length, 0);
    });
}

for (const state of ["deleting", "deleted"]) {
    test(`Mobile admin: ${state} rejected`, async t => {
        const ctx = await createServer(t, {
            user: { accountDeletionState: state },
        });

        const res = await ctx.request("login", LOGIN);

        assert.equal(res.status, 401);
        assert.equal(ctx.calls.length, 0);
    });
}

test("Mobile admin: missing user rejected", async t => {
    const ctx = await createServer(t, {
        missingUser: true,
    });

    const res = await ctx.request("login", LOGIN);

    assert.equal(res.status, 401);
    assert.equal(ctx.calls.length, 0);
});

test("Mobile admin: refresh delegates token rotation", async t => {
    const ctx = await createServer(t);

    const res = await ctx.request("refresh", {
        refreshToken: REFRESH,
    });

    const body = await res.json();

    assert.equal(res.status, 200);
    assert.equal(body.token, "next-access-token");
    assert.equal(body.refreshToken, NEXT_REFRESH);
    assert.deepEqual(
        ctx.calls,
        [["refresh", REFRESH, "admin"]]
    );
});

test("Mobile admin: invalid refresh token rejected", async t => {
    const ctx = await createServer(t);

    const res = await ctx.request("refresh", {
        refreshToken: "invalid",
    });

    assert.equal(res.status, 401);
    assert.equal(ctx.calls.length, 0);
});

for (const status of [401, 403, 500]) {
    test(`Mobile admin: refresh error ${status}`, async t => {
        const ctx = await createServer(t, {
            refreshError: Object.assign(
                new Error("TEST_FAILURE"),
                { status }
            ),
        });

        const res = await ctx.request("refresh", {
            refreshToken: REFRESH,
        });

        const body = await res.json();

        assert.equal(res.status, status);
        assert.equal(body.refreshToken, undefined);
        assert.equal(body.token, undefined);
        assert.equal(body.message.includes("TEST_FAILURE"), false);
    });
}

test("Mobile admin: logout revokes admin session", async t => {
    const ctx = await createServer(t);

    const res = await ctx.request("logout", {
        refreshToken: REFRESH,
    });

    assert.equal(res.status, 200);
    assert.deepEqual(
        ctx.calls,
        [["logout", REFRESH, "admin"]]
    );
});

test("Mobile admin: invalid logout token rejected", async t => {
    const ctx = await createServer(t);
    const res = await ctx.request("logout", {});

    assert.equal(res.status, 400);
    assert.equal(ctx.calls.length, 0);
});

test("Mobile admin: unsuccessful revocation reported", async t => {
    const ctx = await createServer(t, {
        logoutError: true,
    });

    const res = await ctx.request("logout", {
        refreshToken: REFRESH,
    });

    assert.equal(res.status, 500);
    assert.equal((await res.json()).success, false);
});


require("node:test").beforeEach(() => {
    require("../utils/adminMobileLoginLimiter")
        .resetForTests();
});
