const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const express = require("express");
const jwt = require("jsonwebtoken");
const sequelize = require("sequelize");

const {
    loadIsolatedRouter,
} = require("./helpers/loadIsolatedRouter");

const SECRET =
    "cargocamp-isolated-document-http-test-secret";

const BASE = "/api/admin/identity";

const LIST =
    "/orders/101/documents";

const FILE =
    "/orders/101/documents/401/file";

const PDF = Buffer.from(
    "%PDF-1.4\nSynthetic document fixture\n%%EOF\n"
);

function makeToken(payload = {}, options = {}) {
    return jwt.sign({
        id: 1,
        role: "admin",
        scope: "admin",
        sid: "session-1",
        ...payload,
    }, options.secret || SECRET, {
        expiresIn: options.expiresIn ?? "30m",
    });
}

function httpError(status, message) {
    return Object.assign(
        new Error(message),
        { httpStatus: status }
    );
}

async function setup(t) {
    const users = new Map([
        [1, {
            id: 1,
            role: "admin",
        }],
        [2, {
            id: 2,
            role: "user",
        }],
    ]);

    const sessions = new Map(
        [1, 2].map(id => [
            `session-${id}`,
            {
                id: `session-${id}`,
                userId: id,
                scope: "admin",
                revokedAt: null,
                expiresAt: new Date(Date.now() + 3600000),
                absoluteExpiresAt: new Date(Date.now() + 86400000),
            },
        ])
    );

    const models = {
        User: {
            findByPk: async id =>
                users.get(Number(id)) || null,
        },

        AuthSession: {
            findByPk: async id =>
                sessions.get(String(id)) || null,
        },
    };

    const jwtMock = {
        verify(token) {
            return jwt.verify(token, SECRET);
        },
    };

    const filename = path.resolve(
        __dirname,
        "../middlewares/adminAuth.js"
    );

    const authModule = { exports: {} };

    const authDependencies = {
        jsonwebtoken: jwtMock,
        "../models": models,
    };

    new Function(
        "require",
        "module",
        "exports",
        fs.readFileSync(filename, "utf8")
    )(
        name => {
            assert.ok(
                Object.hasOwn(authDependencies, name),
                `Unexpected import: ${name}`
            );

            return authDependencies[name];
        },
        authModule,
        authModule.exports
    );

    const calls = [];

    const state = {
        listError: null,
        fileError: null,
    };

    const documents = {
        async listOrderDocuments(orderId) {
            calls.push({
                action: "list",
                orderId,
            });

            if (state.listError) {
                throw state.listError;
            }

            return {
                success: true,
                orderId: Number(orderId),
                documents: [{
                    id: "401",
                    orderId: Number(orderId),
                    type: "verified_assignment",
                    version: 1,
                    pdfAvailable: true,
                }],
            };
        },

        async readOrderDocument(params) {
            calls.push({
                action: "file",
                ...params,
            });

            if (state.fileError) {
                throw state.fileError;
            }

            return {
                buffer: PDF,
                filename: "verified_assignment-101-401-v1.pdf",
                sha256: "a".repeat(64),
            };
        },
    };

    const router = loadIsolatedRouter(
        "adminIdentity.js",
        {
            express,
            jsonwebtoken: jwtMock,
            sequelize,

            "../models": models,

            "../services/verifiedPdfIntegrity": {},
            "../services/contractEvidenceService": {},
            "../services/identityStatusService": {},
            "../services/privateDocumentStorage": {},

            "../middlewares/adminAuth":
                authModule.exports,

            "../services/adminOrderDocumentsService":
                documents,
        }
    );

    const app = express();

    app.use(BASE, router);

    const server = await new Promise(
        (resolve, reject) => {
            const instance = app.listen(
                0,
                "127.0.0.1",
                () => resolve(instance)
            );

            instance.once("error", reject);
        }
    );

    t.after(async () => {
        await new Promise((resolve, reject) => {
            server.close(error =>
                error ? reject(error) : resolve()
            );

            server.closeAllConnections?.();
        });
    });

    async function request(
        endpoint,
        token = makeToken()
    ) {
        const response = await fetch(
            `http://127.0.0.1:${server.address().port}` +
            BASE + endpoint,
            {
                headers: token
                    ? {
                        Authorization: `Bearer ${token}`,
                    }
                    : {},
            }
        );

        const body = Buffer.from(
            await response.arrayBuffer()
        );

        return {
            status: response.status,
            headers: response.headers,
            body,

            json() {
                return JSON.parse(
                    body.toString("utf8")
                );
            },
        };
    }

    return {
        request,
        calls,
        users,
        sessions,
        state,
    };
}

async function expectDenied(x, token, status = 401) {
    for (const endpoint of [LIST, FILE]) {
        const result = await x.request(
            endpoint,
            token
        );

        assert.equal(result.status, status);
        assert.notEqual(result.json().success, true);

        assert.doesNotMatch(
            result.headers.get("content-type") || "",
            /application\/pdf/
        );
    }

    assert.equal(x.calls.length, 0);
}

test("Documents HTTP: valid admin receives archive", async t => {
    const x = await setup(t);

    const result = await x.request(LIST);

    assert.equal(result.status, 200);
    assert.equal(result.json().orderId, 101);
    assert.equal(result.json().documents[0].id, "401");

    assert.match(
        result.headers.get("cache-control"),
        /no-store/
    );

    assert.deepEqual(x.calls, [{
        action: "list",
        orderId: "101",
    }]);
});

test("Documents HTTP: original PDF and protected headers", async t => {
    const x = await setup(t);

    const result = await x.request(FILE);

    assert.equal(result.status, 200);
    assert.deepEqual(result.body, PDF);

    assert.match(
        result.headers.get("content-type"),
        /^application\/pdf/
    );

    assert.match(
        result.headers.get("cache-control"),
        /private.*no-store/
    );

    assert.equal(
        result.headers.get("x-content-type-options"),
        "nosniff"
    );

    assert.match(
        result.headers.get("content-disposition"),
        /^attachment; filename=/
    );

    assert.equal(
        Number(result.headers.get("content-length")),
        PDF.length
    );

    assert.deepEqual(x.calls, [{
        action: "file",
        orderId: "101",
        documentId: "401",
        adminId: 1,
    }]);
});

test("Documents HTTP: missing token denied", async t => {
    await expectDenied(await setup(t), null);
});

test("Documents HTTP: malformed token denied", async t => {
    await expectDenied(await setup(t), "invalid-jwt");
});

test("Documents HTTP: forged JWT denied", async t => {
    await expectDenied(
        await setup(t),
        makeToken({}, { secret: "wrong-secret" })
    );
});

test("Documents HTTP: expired JWT denied", async t => {
    await expectDenied(
        await setup(t),
        makeToken({}, { expiresIn: -10 })
    );
});

test("Documents HTTP: legacy JWT denied", async t => {
    await expectDenied(
        await setup(t),
        makeToken({
            scope: undefined,
            sid: undefined,
        })
    );
});

test("Documents HTTP: user scope denied", async t => {
    await expectDenied(
        await setup(t),
        makeToken({ scope: "user" })
    );
});

test("Documents HTTP: non-admin denied", async t => {
    await expectDenied(
        await setup(t),
        makeToken({
            id: 2,
            sid: "session-2",
        }),
        403
    );
});

test("Documents HTTP: removed admin role denied", async t => {
    const x = await setup(t);

    x.users.get(1).role = "user";

    await expectDenied(x, makeToken(), 403);
});

test("Documents HTTP: missing session denied", async t => {
    const x = await setup(t);

    x.sessions.delete("session-1");

    await expectDenied(x, makeToken());
});

test("Documents HTTP: revoked session denied", async t => {
    const x = await setup(t);

    x.sessions.get("session-1").revokedAt = new Date();

    await expectDenied(x, makeToken());
});

test("Documents HTTP: expired session denied", async t => {
    const x = await setup(t);

    x.sessions.get("session-1").expiresAt =
        new Date(Date.now() - 1000);

    await expectDenied(x, makeToken());
});

test("Documents HTTP: absolute expiration enforced", async t => {
    const x = await setup(t);

    x.sessions.get("session-1").absoluteExpiresAt =
        new Date(Date.now() - 1000);

    await expectDenied(x, makeToken());
});

test("Documents HTTP: foreign session denied", async t => {
    await expectDenied(
        await setup(t),
        makeToken({ sid: "session-2" })
    );
});

test("Documents HTTP: missing order returns 404", async t => {
    const x = await setup(t);

    x.state.listError =
        httpError(404, "Заказ не найден");

    const result = await x.request(LIST);

    assert.equal(result.status, 404);
    assert.equal(result.json().success, false);
});

test("Documents HTTP: invalid order returns 400", async t => {
    const x = await setup(t);

    x.state.listError =
        httpError(400, "Некорректный ID заказа");

    const result = await x.request(
        "/orders/invalid/documents"
    );

    assert.equal(result.status, 400);
});

test("Documents HTTP: foreign document returns 404", async t => {
    const x = await setup(t);

    x.state.fileError =
        httpError(404, "Документ не найден");

    const result = await x.request(FILE);

    assert.equal(result.status, 404);
    assert.equal(result.json().success, false);
});

test("Documents HTTP: damaged document returns 409", async t => {
    const x = await setup(t);

    x.state.fileError =
        httpError(409, "Нарушена целостность PDF");

    const result = await x.request(FILE);

    assert.equal(result.status, 409);
    assert.equal(result.json().success, false);

    assert.doesNotMatch(
        result.headers.get("content-type") || "",
        /application\/pdf/
    );
});

test("Documents HTTP: internal failure does not expose secrets", async t => {
    const x = await setup(t);

    x.state.fileError = new Error(
        "/private/test/storage/internal.pdf"
    );

    const result = await x.request(FILE);

    assert.equal(result.status, 500);
    assert.equal(result.json().success, false);

    assert.ok(
        !result.body.toString().includes("/private/")
    );
});
