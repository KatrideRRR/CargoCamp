"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

function createHarness({
    orderOverrides = {},
    assignment = null,
    existingPdf = false,
    verifiedActError = null,
} = {}) {
    const calls = {
        pdf: [],
        verifiedAct: [],
        access: [],
        link: [],
        remove: [],
        updates: [],
        assignments: [],
        paymentSnapshot: 0,
    };

    const order = {
        id: 101,

        creatorId: 10,
        executorId: 20,

        status: "completed",

        paymentType: "cash",

        proposedSum: 3000,
        finalPriceKopecks: 380000,

        hourlyAgreement: null,
        hourlySettlement: null,
        settledPriceKopecks: null,

        createdAt:
            "2026-11-30T09:00:00.000Z",

        completedAt:
            "2026-11-30T13:05:00.000Z",

        workStartedAt:
            "2026-11-30T10:00:00.000Z",

        workEndedAt:
            "2026-11-30T13:00:00.000Z",

        completedBy: [10, 20],

        contractPath:
            "/contracts/contract_101.pdf",

        async update(values) {
            calls.updates.push(values);

            Object.assign(this, values);
        },

        ...orderOverrides,
    };

    const registeredRoutes = new Map();

    const router = {
        use() {},

        post(route, ...handlers) {
            registeredRoutes.set(
                `POST ${route}`,
                handlers
            );
        },

        get(route, ...handlers) {
            registeredRoutes.set(
                `GET ${route}`,
                handlers
            );
        },
    };

    const authenticateToken =
        () => {
            throw new Error(
                "Авторизация проверяется отдельно"
            );
        };

    const dependencies = {
        express: {
            Router: () => router,
        },

        crypto,
        path,

        "fs/promises": {
            async access(filename) {
                calls.access.push(filename);

                if (!existingPdf) {
                    const error =
                        new Error("Missing file");

                    error.code = "ENOENT";

                    throw error;
                }
            },

            async link(from, to) {
                calls.link.push({
                    from,
                    to,
                });
            },

            async rm(filename, options) {
                calls.remove.push({
                    filename,
                    options,
                });
            },
        },

        sequelize: {
            Op: {},
        },

        "../middlewares/userAuth":
            authenticateToken,

        "../models": {
            Order: {
                async findByPk(id) {
                    return Number(id) === order.id
                        ? order
                        : null;
                },
            },

            User: {},
            Category: {},
            Subcategory: {},
            Service: {},
            ContractSignature: {},

            Contract: {
                async findOne(options) {
                    calls.assignments.push(
                        options
                    );

                    return assignment;
                },
            },
        },

        "../services/orderCompletionWorkflowService": {},

        "../services/verifiedCompletionActService": {
            async createVerifiedCompletionActIfEligible(value) {
                calls.verifiedAct.push(
                    value.id
                );

                if (verifiedActError) {
                    throw verifiedActError;
                }

                return {
                    contract: {
                        id: "501",

                        orderId:
                            value.id,

                        type:
                            "verified_completion_act",

                        version: 1,

                        documentNumber:
                            "CC-ACT-101-V1",

                        documentHash:
                            "a".repeat(64),

                        status: "draft",

                        fullySignedAt: null,
                    },
                };
            },
        },

        "../services/completionPaymentSnapshotService": {
            async buildCompletionPaymentSnapshot() {
                calls.paymentSnapshot++;

                return {};
            },
        },

        "../services/orderContractDetailsService": {
            buildOrderContractDetails() {
                return {
                    rows: [],
                };
            },
        },

        "../services/orderPhotoAnnexService": {
            async collectOrderPhotoAnnex() {
                return [];
            },
        },

        "../utils/generateContractPDF":
            async (data, filename) => {
                calls.pdf.push({
                    data,
                    filename,
                });
            },

        "../config/storagePaths": {
            contractsRoot:
                "/isolated-test-contracts",
        },

        "../services/notificationService": {},
    };

    const filename = path.resolve(
        __dirname,
        "../routes/orderCompletionFlow.js"
    );

    const source =
        fs.readFileSync(filename, "utf8");

    const isolatedModule = {
        exports: {},
    };

    const isolatedRequire = name => {
        if (
            !Object.prototype.hasOwnProperty.call(
                dependencies,
                name
            )
        ) {
            throw new Error(
                `Незапланированная зависимость: ${name}`
            );
        }

        return dependencies[name];
    };

    const factory = new Function(
        "require",
        "module",
        "exports",
        "__filename",
        "__dirname",
        source
    );

    factory(
        isolatedRequire,
        isolatedModule,
        isolatedModule.exports,
        filename,
        path.dirname(filename)
    );

    isolatedModule.exports(null);

    async function request({
        userId = 10,
        orderId = 101,
    } = {}) {
        const handlers =
            registeredRoutes.get(
                "POST /:id/ensure-completion-act"
            );

        assert.ok(handlers);

        assert.equal(
            handlers[0],
            authenticateToken
        );

        const response = {
            statusCode: 200,
            body: null,
        };

        const res = {
            status(code) {
                response.statusCode = code;
                return this;
            },

            sendStatus(code) {
                response.statusCode = code;
                return this;
            },

            json(body) {
                response.body = body;
                return this;
            },
        };

        await handlers[1](
            {
                params: {
                    id: String(orderId),
                },

                user: {
                    id: userId,
                },
            },
            res
        );

        return response;
    }

    return {
        request,
        order,
        calls,
    };
}

test("обычный заказ без подписанного договора не получает электронный акт", async () => {
    const h = createHarness();

    const result = await h.request();

    assert.equal(result.statusCode, 200);
    assert.equal(result.body.success, true);
    assert.equal(result.body.act, null);

    assert.equal(h.calls.verifiedAct.length, 0);
    assert.equal(h.calls.pdf.length, 0);
    assert.equal(h.calls.link.length, 0);
    assert.equal(h.calls.updates.length, 0);

    assert.equal(
        h.order.finalPriceKopecks,
        380000
    );

    assert.equal(
        h.order.contractPath,
        "/contracts/contract_101.pdf"
    );
});

test("существующий PDF не перезаписывается", async () => {
    const h = createHarness({
        existingPdf: true,
    });

    const result =
        await h.request();

    assert.equal(result.statusCode, 200);

    assert.equal(h.calls.pdf.length, 0);
    assert.equal(h.calls.link.length, 0);
    assert.equal(h.calls.remove.length, 0);

    assert.equal(
        h.calls.paymentSnapshot,
        0
    );
});

for (const [field, value] of [
    [
        "hourlyAgreement",
        {
            mode: "hourly",
        },
    ],

    [
        "hourlySettlement",
        {
            payablePriceKopecks: 500000,
        },
    ],

    [
        "settledPriceKopecks",
        500000,
    ],
]) {
    test(
        `${field}: не создаёт электронный акт без подписанного договора`,

        async () => {
            const h = createHarness({
                orderOverrides: {
                    [field]: value,
                },
            });

            const result =
                await h.request();

            assert.equal(
                result.statusCode,
                200
            );

            assert.equal(result.body.success, true);
            assert.equal(result.body.act, null);

            assert.equal(
                h.calls.verifiedAct.length,
                0
            );

            assert.equal(
                h.calls.pdf.length,
                0
            );

            assert.equal(
                h.calls.access.length,
                0
            );

            assert.equal(
                h.calls.updates.length,
                0
            );

            assert.equal(
                h.calls.paymentSnapshot,
                0
            );
        }
    );
}

test("почасовой заказ использует проверенный электронный акт", async () => {
    const h = createHarness({
        assignment: {
            id: "201",
            type: "verified_assignment",
            status: "fully_signed",
            fullySignedAt: new Date("2026-11-30T09:00:00.000Z"),
            documentHash: "b".repeat(64),
            supersededAt: null,
        },

        orderOverrides: {
            hourlyAgreement: {
                mode: "hourly",
            },

            hourlySettlement: {
                payablePriceKopecks: 500000,
            },

            settledPriceKopecks:
                500000,
        },
    });

    const result =
        await h.request();

    assert.equal(result.statusCode, 200);

    assert.equal(
        result.body.act.type,
        "verified_completion_act"
    );

    assert.deepEqual(
        h.calls.verifiedAct,
        [101]
    );

    assert.equal(h.calls.pdf.length, 0);
    assert.equal(h.calls.link.length, 0);
});

test("ошибка электронного акта не запускает резервный PDF", async () => {
    const h = createHarness({
        assignment: {
            id: "201",
            type: "verified_assignment",
            status: "fully_signed",
            fullySignedAt: new Date("2026-11-30T09:00:00.000Z"),
            documentHash: "b".repeat(64),
            supersededAt: null,
        },

        orderOverrides: {
            hourlyAgreement: {
                mode: "hourly",
            },
        },

        verifiedActError:
            Object.assign(
                new Error("Повреждён договор"),

                {
                    httpStatus: 409,
                }
            ),
    });

    const result =
        await h.request();

    assert.equal(result.statusCode, 409);

    assert.equal(
        h.calls.verifiedAct.length,
        1
    );

    assert.equal(h.calls.pdf.length, 0);
    assert.equal(h.calls.updates.length, 0);
});

test("исполнитель может восстановить электронный акт своего заказа", async () => {
    const h = createHarness({
        assignment: {
            id: "201",
            type: "verified_assignment",
            status: "fully_signed",
            fullySignedAt: new Date("2026-11-30T09:00:00.000Z"),
            documentHash: "b".repeat(64),
            supersededAt: null,
        },
    });

    const result = await h.request({
        userId: 20,
    });

    assert.equal(result.statusCode, 200);

    assert.equal(
        result.body.act.type,
        "verified_completion_act"
    );

    assert.deepEqual(
        h.calls.verifiedAct,
        [101]
    );

    assert.equal(h.calls.pdf.length, 0);
});

test("посторонний пользователь не может создать документ", async () => {
    const h = createHarness();

    const result =
        await h.request({
            userId: 999,
        });

    assert.equal(result.statusCode, 404);

    assert.equal(h.calls.pdf.length, 0);

    assert.equal(
        h.calls.assignments.length,
        0
    );
});

test("незавершённый заказ не получает акт", async () => {
    const h = createHarness({
        orderOverrides: {
            status: "active",
        },
    });

    const result =
        await h.request();

    assert.equal(result.statusCode, 409);

    assert.equal(h.calls.pdf.length, 0);

    assert.equal(
        h.calls.assignments.length,
        0
    );
});

test("несуществующий заказ не получает акт", async () => {
    const h = createHarness();

    const result =
        await h.request({
            orderId: 999,
        });

    assert.equal(result.statusCode, 404);

    assert.equal(h.calls.pdf.length, 0);
});
