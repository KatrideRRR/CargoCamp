"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const fs = require("node:fs");
const path = require("node:path");

const originalFrontendUrl = process.env.FRONTEND_URL;

test.before(() => {
    process.env.FRONTEND_URL = "https://cargocamp.example";
});

test.after(() => {
    if (originalFrontendUrl === undefined) {
        delete process.env.FRONTEND_URL;
    } else {
        process.env.FRONTEND_URL = originalFrontendUrl;
    }
});


const {
    loadIsolatedRouter,
} = require("./helpers/loadIsolatedRouter");

function setup(options = {}) {
    const calls = [];

    const intent = {
        id: 101,
        user_id: 1,
        provider: "tbank",
        duration: "7d",
        payment_mode: "sbp",
        nspk_bank_id: "100000000111",
        payment_status: "pending",
        provider_payment_id: "12345",
        provider_order_id: "premium_1_7d_test",
        amount_kopecks: 250000,
        ...options.intent,
    };

    const dependencies = {
        express,
        "../models": {},
        "../middlewares/userAuth": (req, res, next) => {
            if (!req.headers.authorization) {
                return res.sendStatus(401);
            }

            req.user = { id: 1 };
            next();
        },
        "../config/tbankClient": {
            async requestTBank(method, payload) {
                calls.push({ method, payload });

                return {
                    Success: true,
                    Status: options.bankStatus || "NEW",
                    PaymentId: "12345",
                };
            },
            verifyNotificationToken: () => false,
        },
        "../services/premiumPaymentReconciliationService": {
            async getPremiumIntent({ intentId, userId }) {
                calls.push({
                    method: "getPremiumIntent",
                    intentId,
                    userId,
                });

                if (options.foreignPayment) {
                    throw Object.assign(
                        new Error("Покупка не найдена"),
                        { httpStatus: 404 }
                    );
                }

                return intent;
            },
        },
        "../services/premiumPaymentVerification": {
            verifyPremiumPayment() {
                if (options.invalidPayment) {
                    throw new Error(
                        "Несоответствие платежа"
                    );
                }

                return {
                    paymentStatus: "pending",
                };
            },
        },
        "../services/tbankSbpService": {
            async getSbpBanks(params) {
                calls.push({
                    method: "getSbpBanks",
                    params,
                });

                return [
                    {
                        bankId: "bank-current",
                        nspkBankId: "100000000111",
                        name: "Сбербанк",
                    },
                ];
            },
            async resolveSbpBank(params) {
                calls.push({
                    method: "resolveSbpBank",
                    params,
                });

                return {
                    bankId: "bank-current",
                    nspkBankId: "100000000111",
                    name: "Сбербанк",
                };
            },
            async getSbpPaymentLink(params) {
                calls.push({
                    method: "getSbpPaymentLink",
                    params,
                });

                return {
                    paymentId: "12345",
                    paymentUrl: "https://qr.nspk.ru/test",
                };
            },
        },
    };

    const source = fs.readFileSync(
        path.resolve(
            __dirname,
            "../routes/tbankPayments.js"
        ),
        "utf8"
    );

    const start = source.indexOf(
        'router.get("/sbp/banks"'
    );

    const end = source.indexOf(
        'router.post("/premium/create"',
        start
    );

    assert.ok(start >= 0);
    assert.ok(end > start);

    const router = express.Router();

    const isolatedRequire = name => {
        if (!(name in dependencies)) {
            throw new Error(
                `Unexpected dependency: ${name}`
            );
        }

        return dependencies[name];
    };

    const factory = new Function(
        "router",
        "authenticateToken",
        "requestTBank",
        "require",
        source.slice(start, end)
    );

    factory(
        router,
        dependencies["../middlewares/userAuth"],
        dependencies["../config/tbankClient"]
            .requestTBank,
        isolatedRequire
    );

    const app = express();

    app.use(express.json());
    app.use(router);

    return { app, calls };
}

async function request(
    app,
    endpoint,
    {
        method = "POST",
        body,
        authorized = true,
    } = {}
) {
    const server = await new Promise(resolve => {
        const instance = app.listen(
            0,
            "127.0.0.1",
            () => resolve(instance)
        );
    });

    try {
        const response = await fetch(
            `http://127.0.0.1:${server.address().port}${endpoint}`,
            {
                method,
                headers: {
                    "Content-Type": "application/json",
                    ...(authorized
                        ? {
                            Authorization: "Bearer test",
                        }
                        : {}),
                },
                ...(body
                    ? {
                        body: JSON.stringify(body),
                    }
                    : {}),
            }
        );

        return {
            status: response.status,
            body: await response.json().catch(
                () => null
            ),
        };
    } finally {
        await new Promise(resolve =>
            server.close(resolve)
        );
    }
}

const validBody = {
    intentId: 101,
    platform: "ios",
    nspkBankId: "100000000111",
};

test("СБП HTTP: список банков требует авторизацию", async () => {
    const { app, calls } = setup();

    const result = await request(
        app,
        "/sbp/banks",
        {
            method: "GET",
            authorized: false,
        }
    );

    assert.equal(result.status, 401);
    assert.equal(calls.length, 0);
});

test("СБП HTTP: возвращает список банков", async () => {
    const { app } = setup();

    const result = await request(
        app,
        "/sbp/banks?platform=ios",
        { method: "GET" }
    );

    assert.equal(result.status, 200);
    assert.equal(result.body.success, true);
    assert.equal(result.body.banks.length, 1);
});

test("СБП HTTP: отклоняет неизвестную платформу", async () => {
    const { app, calls } = setup();

    const result = await request(
        app,
        "/sbp/banks?platform=invalid",
        { method: "GET" }
    );

    assert.equal(result.status, 400);
    assert.equal(calls.length, 0);
});

test("СБП HTTP: ссылка требует авторизацию", async () => {
    const { app, calls } = setup();

    const result = await request(
        app,
        "/premium/sbp-link",
        {
            body: validBody,
            authorized: false,
        }
    );

    assert.equal(result.status, 401);
    assert.equal(calls.length, 0);
});

test("СБП HTTP: чужая покупка недоступна", async () => {
    const { app, calls } = setup({
        foreignPayment: true,
    });

    const result = await request(
        app,
        "/premium/sbp-link",
        { body: validBody }
    );

    assert.equal(result.status, 404);

    assert.equal(
        calls.some(c =>
            c.method === "getSbpPaymentLink"
        ),
        false
    );
});

test("СБП HTTP: получает ссылку существующего платежа", async () => {
    const { app, calls } = setup();

    const result = await request(
        app,
        "/premium/sbp-link",
        { body: validBody }
    );

    assert.equal(result.status, 200);
    assert.equal(result.body.paymentId, "12345");
    assert.equal(result.body.paymentMethod, "sbp");

    assert.equal(
        calls.some(c => c.method === "Init"),
        false
    );

    assert.equal(
        calls.some(c => c.method === "Charge"),
        false
    );
});

test("СБП HTTP: отклоняет покупку ЮKassa", async () => {
    const { app } = setup({
        intent: { provider: "yookassa" },
    });

    const result = await request(
        app,
        "/premium/sbp-link",
        { body: validBody }
    );

    assert.equal(result.status, 409);
});

test("СБП HTTP: отклоняет завершенную покупку", async () => {
    const { app } = setup({
        intent: { payment_status: "succeeded" },
    });

    const result = await request(
        app,
        "/premium/sbp-link",
        { body: validBody }
    );

    assert.equal(result.status, 409);
});

test("СБП HTTP: не выдает ссылку истекшего платежа", async () => {
    const { app } = setup({
        bankStatus: "DEADLINE_EXPIRED",
    });

    const result = await request(
        app,
        "/premium/sbp-link",
        { body: validBody }
    );

    assert.equal(result.status, 409);
});

test("СБП HTTP: несовпадающий платеж отклоняется", async () => {
    const { app, calls } = setup({
        invalidPayment: true,
    });

    const result = await request(
        app,
        "/premium/sbp-link",
        { body: validBody }
    );

    assert.equal(result.status, 502);

    assert.equal(
        calls.some(c =>
            c.method === "getSbpPaymentLink"
        ),
        false
    );
});

test("СБП HTTP: повторный запрос не создает новый платеж", async () => {
    const { app, calls } = setup();

    for (let i = 0; i < 2; i++) {
        const result = await request(
            app,
            "/premium/sbp-link",
            { body: validBody }
        );

        assert.equal(result.status, 200);
        assert.equal(result.body.paymentId, "12345");
    }

    assert.equal(
        calls.some(c =>
            ["Init", "Charge", "ChargeQr"]
                .includes(c.method)
        ),
        false
    );
});

test("СБП HTTP: нельзя использовать карточную покупку", async () => {
    const { app, calls } = setup({
        intent: {
            payment_mode: "redirect",
        },
    });

    const result = await request(
        app,
        "/premium/sbp-link",
        { body: validBody }
    );

    assert.equal(result.status, 409);

    assert.equal(
        calls.some(c =>
            c.method === "getSbpPaymentLink"
        ),
        false
    );
});

test("СБП HTTP: нельзя подменить зарегистрированный банк", async () => {
    const { app, calls } = setup();

    const result = await request(
        app,
        "/premium/sbp-link",
        {
            body: {
                ...validBody,
                nspkBankId: "100000000005",
            },
        }
    );

    assert.equal(result.status, 409);

    assert.equal(
        calls.some(c =>
            c.method === "getSbpPaymentLink"
        ),
        false
    );
});

test("СБП HTTP: восстанавливает банк из покупки", async () => {
    const { app, calls } = setup();

    const result = await request(
        app,
        "/premium/sbp-link",
        {
            body: {
                intentId: 101,
                platform: "ios",
            },
        }
    );

    assert.equal(result.status, 200);

    const bankCall = calls.find(
        c => c.method === "resolveSbpBank"
    );

    assert.equal(
        bankCall.params.nspkBankId,
        "100000000111"
    );
});

test("СБП HTTP: отклоняет покупку без зарегистрированного банка", async () => {
    const { app, calls } = setup({
        intent: {
            nspk_bank_id: null,
        },
    });

    const result = await request(
        app,
        "/premium/sbp-link",
        { body: validBody }
    );

    assert.equal(result.status, 409);

    assert.equal(
        calls.some(c =>
            c.method === "getSbpPaymentLink"
        ),
        false
    );
});

function setupPremiumCreate(options = {}) {
    const calls = [];

    const intent = {
        id: 101,
        user_id: 1,
        provider: "tbank",
        duration: "7d",
        payment_mode: options.paymentMode || "sbp",
        agreement_confirmed:
            options.paymentMode === "sbp_bind" ? 1 : 0,
        payment_status: "creating",
        request_key:
            "11111111-1111-4111-8111-111111111111",
        provider_order_id: "premium_1_7d_test",
        nspk_bank_id: "100000000111",
        saved_payment_method_id:
            options.paymentMode === "saved_sbp"
                ? 55
                : null,
        amount_kopecks: 250000,
    };

    const guard = {
        async beginPremiumPurchase(params) {
            calls.push({
                method: "beginPremiumPurchase",
                params,
            });

            if (options.reused) {
                return {
                    created: false,
                    response: {
                        success: true,
                        reused: true,
                        intentId: 101,
                        paymentId: "12345",
                        requiresSbpLink: true,
                    },
                };
            }

            return {
                created: true,
                intent,
            };
        },

        async recordPremiumPurchase(params) {
            calls.push({
                method: "recordPremiumPurchase",
                params,
            });

            return {
                ...intent,
                provider_payment_id: "12345",
                payment_status: "pending",
            };
        },

        async settleVerifiedPremiumPayment(params) {
            calls.push({
                method: "settleVerifiedPremiumPayment",
                params,
            });

            if (options.settlementError) {
                throw new Error(
                    "Isolated settlement failure"
                );
            }

            return {
                success: true,
                paid:
                    params.payment.Status === "CONFIRMED",
                paymentProcessing:
                    params.payment.Status !== "CONFIRMED",
                status: params.payment.Status,
            };
        },

        async markPurchaseUnknown(value) {
            calls.push({
                method: "markPurchaseUnknown",
                intentId: value.id,
            });
        },
    };

    const router = express.Router();

    const source = fs.readFileSync(
        path.resolve(
            __dirname,
            "../routes/tbankPayments.js"
        ),
        "utf8"
    );

    const start = source.indexOf(
        'router.post("/premium/create",'
    );

    const end = source.indexOf(
        'router.post(\n    "/debt/intent/create",',
        start
    );

    assert.ok(start >= 0);
    assert.ok(end > start);

    const dependencies = {
        "../services/premiumPaymentGuard": guard,

        "../services/tbankPremiumSavedSbpService": {
            async chargePremiumSavedSbp(params) {
                calls.push({
                    method: "chargePremiumSavedSbp",
                    params,
                });

                if (options.chargeError) {
                    throw new Error(
                        "Isolated charge timeout"
                    );
                }

                return {
                    attempted: true,
                    status: "verification_required",
                };
            },
        },

        "../services/premiumPaymentIntentService": {
            async failPremiumBeforeBankRequest(params) {
                calls.push({
                    method: "failPremiumBeforeBankRequest",
                    params,
                });

                return true;
            },
        },

        "../services/tbankSbpBindingService": {
            async registerPremiumSbpBinding(params) {
                calls.push({
                    method: "registerPremiumSbpBinding",
                    params,
                });

                if (options.bindingError) {
                    throw new Error(
                        "Binding registration failed"
                    );
                }

                return {
                    id: 55,
                    created: true,
                    status: "creating",
                };
            },

            async recordPremiumSbpBindingIdentifiers(params) {
                calls.push({
                    method: "recordPremiumSbpBindingIdentifiers",
                    params,
                });

                return {
                    id: 55,
                    status: "pending",
                    updated: true,
                };
            },
        },
    };

    const createFactory = new Function(
        "router",
        "authenticateToken",
        "User",
        "requestTBank",
        "rubToKopecks",
        "kopecksToRubString",
        "buildReceipt",
        "notifyPaymentProblem",
        "buildPaymentReturnUrl",
        "require",
        source.slice(start, end)
    );

    const factory = (...args) => {
        args.splice(args.length - 1, 0,
            require("../services/paymentReturnUrl")
                .buildPaymentReturnUrl
        );

        return createFactory(...args);
    };

    factory(
        router,

        (req, res, next) => {
            if (!req.headers.authorization) {
                return res.sendStatus(401);
            }

            req.user = { id: 1 };
            next();
        },

        {
            async findByPk(id) {
                return {
                    id,
                    phone: "+79990000000",
                };
            },
        },

        async (method, payload) => {
            calls.push({ method, payload });

            if (method === "GetState") {
                if (options.verificationError) {
                    throw new Error(
                        "Isolated verification failure"
                    );
                }

                return {
                    Success: true,
                    PaymentId: "12345",
                    OrderId: "premium_1_7d_test",
                    Amount: 250000,
                    Status:
                        options.bankStatus || "CONFIRMED",
                };
            }

            if (method !== "Init") {
                throw new Error(
                    "Unexpected bank operation: " + method
                );
            }

            if (options.bankError) {
                throw new Error(
                    "Bank connection failed"
                );
            }

            return {
                Success: true,
                PaymentId: "12345",
                Status: "NEW",
                PaymentURL:
                    "https://example.test/payment",
            };
        },

        value => Math.round(Number(value) * 100),

        value => (Number(value) / 100).toFixed(2),

        ({ amountKopecks, description }) => ({
            Items: [
                {
                    Name: description,
                    Amount: amountKopecks,
                },
            ],
        }),

        () => {},

        name => {
            if (!(name in dependencies)) {
                throw new Error(
                    "Unexpected dependency: " + name
                );
            }

            return dependencies[name];
        }
    );

    const app = express();

    app.use(express.json());
    app.use(router);

    return { app, calls };
}

const validPremiumSbp = {
    duration: "7d",
    paymentMode: "sbp",
    nspkBankId: "100000000111",
    requestKey:
        "11111111-1111-4111-8111-111111111111",
};

test("Premium create SBP: requires authorization", async () => {
    const { app, calls } = setupPremiumCreate();

    const result = await request(
        app,
        "/premium/create",
        {
            authorized: false,
            body: validPremiumSbp,
        }
    );

    assert.equal(result.status, 401);
    assert.equal(calls.length, 0);
});

test("Premium create SBP: creates one payment", async () => {
    const { app, calls } = setupPremiumCreate();

    const result = await request(
        app,
        "/premium/create",
        { body: validPremiumSbp }
    );

    assert.equal(result.status, 200);
    assert.equal(result.body.success, true);
    assert.equal(result.body.paymentId, "12345");
    assert.equal(result.body.paymentMode, "sbp");
    assert.equal(result.body.requiresSbpLink, true);
    assert.equal(result.body.confirmationUrl, null);

    assert.equal(
        calls.filter(c => c.method === "Init").length,
        1
    );

    assert.equal(
        calls.some(c =>
            ["Charge", "ChargeQr", "AddCard"]
                .includes(c.method)
        ),
        false
    );

    assert.deepEqual(
        calls.map(c => c.method),
        [
            "beginPremiumPurchase",
            "Init",
            "recordPremiumPurchase",
        ]
    );
});

test("Premium create SBP: preserves payment amount", async () => {
    const { app, calls } = setupPremiumCreate();

    await request(
        app,
        "/premium/create",
        { body: validPremiumSbp }
    );

    const init = calls.find(
        c => c.method === "Init"
    );

    assert.equal(
        init.payload.Amount,
        250000
    );

    assert.equal(
        init.payload.Receipt.Items[0].Amount,
        250000
    );

    assert.equal(init.payload.PayType, "O");
    assert.equal(init.payload.Language, "ru");
});

test("Premium create SBP: does not request binding", async () => {
    const { app, calls } = setupPremiumCreate();

    await request(
        app,
        "/premium/create",
        { body: validPremiumSbp }
    );

    const init = calls.find(
        c => c.method === "Init"
    );

    assert.notEqual(init.payload.Recurrent, "Y");
    assert.equal(init.payload.CustomerKey, undefined);
});

test("Premium create SBP: registers selected bank", async () => {
    const { app, calls } = setupPremiumCreate();

    await request(
        app,
        "/premium/create",
        { body: validPremiumSbp }
    );

    const claim = calls.find(
        c => c.method === "beginPremiumPurchase"
    );

    assert.equal(
        claim.params.nspkBankId,
        "100000000111"
    );

    assert.equal(claim.params.paymentMode, "sbp");
    assert.equal(claim.params.userId, 1);
    assert.equal(claim.params.agreementConfirmed, false);
});

test("Premium create SBP: rejects invalid bank", async () => {
    const { app, calls } = setupPremiumCreate();

    const result = await request(
        app,
        "/premium/create",
        {
            body: {
                ...validPremiumSbp,
                nspkBankId: "invalid",
            },
        }
    );

    assert.equal(result.status, 400);
    assert.equal(calls.length, 0);
});

test("Premium create SBP: rejects invalid duration", async () => {
    const { app, calls } = setupPremiumCreate();

    const result = await request(
        app,
        "/premium/create",
        {
            body: {
                ...validPremiumSbp,
                duration: "365d",
            },
        }
    );

    assert.equal(result.status, 400);
    assert.equal(calls.length, 0);
});

test("Premium create SBP: reuses existing payment", async () => {
    const { app, calls } = setupPremiumCreate({
        reused: true,
    });

    const result = await request(
        app,
        "/premium/create",
        { body: validPremiumSbp }
    );

    assert.equal(result.status, 200);
    assert.equal(result.body.reused, true);
    assert.equal(result.body.paymentId, "12345");

    assert.equal(
        calls.some(c => c.method === "Init"),
        false
    );
});

test("Premium create SBP: bank error marks payment unknown", async () => {
    const { app, calls } = setupPremiumCreate({
        bankError: true,
    });

    const result = await request(
        app,
        "/premium/create",
        { body: validPremiumSbp }
    );

    assert.equal(result.status, 500);

    assert.equal(
        calls.filter(c => c.method === "Init").length,
        1
    );

    assert.equal(
        calls.filter(
            c => c.method === "markPurchaseUnknown"
        ).length,
        1
    );

    assert.equal(
        calls.some(
            c => c.method === "recordPremiumPurchase"
        ),
        false
    );
});

const validPremiumSbpBinding = {
    ...validPremiumSbp,
    paymentMode: "sbp_bind",
    agreementConfirmed: true,
};

async function withSbpBindingEnabled(
    enabled,
    callback
) {
    const key = "TBANK_SBP_BINDING_ENABLED";
    const previous = process.env[key];

    try {
        if (enabled) {
            process.env[key] = "true";
        } else {
            delete process.env[key];
        }

        return await callback();

    } finally {
        if (previous === undefined) {
            delete process.env[key];
        } else {
            process.env[key] = previous;
        }
    }
}

test("Premium SBP binding: available without feature flag", async () => {
    await withSbpBindingEnabled(false, async () => {
        const { app, calls } = setupPremiumCreate({
            paymentMode: "sbp_bind",
        });

        const result = await request(
            app,
            "/premium/create",
            { body: validPremiumSbpBinding }
        );

        assert.equal(result.status, 200);
        assert.ok(calls.length > 0);
    });
});

test("Premium SBP binding: requires explicit consent", async () => {
    await withSbpBindingEnabled(true, async () => {
        const { app, calls } = setupPremiumCreate({
            paymentMode: "sbp_bind",
        });

        const result = await request(
            app,
            "/premium/create",
            {
                body: {
                    ...validPremiumSbpBinding,
                    agreementConfirmed: false,
                },
            }
        );

        assert.equal(result.status, 400);
        assert.equal(calls.length, 0);
    });
});

test("Premium SBP binding: rejects string consent", async () => {
    await withSbpBindingEnabled(true, async () => {
        const { app, calls } = setupPremiumCreate({
            paymentMode: "sbp_bind",
        });

        const result = await request(
            app,
            "/premium/create",
            {
                body: {
                    ...validPremiumSbpBinding,
                    agreementConfirmed: "true",
                },
            }
        );

        assert.equal(result.status, 400);
        assert.equal(calls.length, 0);
    });
});

test("Premium SBP binding: registers consent before bank Init", async () => {
    await withSbpBindingEnabled(true, async () => {
        const { app, calls } = setupPremiumCreate({
            paymentMode: "sbp_bind",
        });

        const result = await request(
            app,
            "/premium/create",
            { body: validPremiumSbpBinding }
        );

        assert.equal(result.status, 200);
        assert.equal(result.body.paymentMode, "sbp_bind");
        assert.equal(result.body.requiresSbpLink, true);
        assert.equal(result.body.confirmationUrl, null);

        assert.deepEqual(
            calls.map(c => c.method),
            [
                "beginPremiumPurchase",
                "registerPremiumSbpBinding",
                "Init",
                "recordPremiumPurchase",
                "recordPremiumSbpBindingIdentifiers",
            ]
        );

        const registration = calls.find(
            c => c.method === "registerPremiumSbpBinding"
        );

        assert.equal(
            registration.params.agreementConfirmed,
            true
        );

        assert.equal(
            registration.params.nspkBankId,
            "100000000111"
        );
    });
});

test("Premium SBP binding: prepares recurrent bank payment", async () => {
    await withSbpBindingEnabled(true, async () => {
        const { app, calls } = setupPremiumCreate({
            paymentMode: "sbp_bind",
        });

        const result = await request(
            app,
            "/premium/create",
            { body: validPremiumSbpBinding }
        );

        assert.equal(result.status, 200);

        const init = calls.find(
            c => c.method === "Init"
        );

        assert.equal(init.payload.Recurrent, "Y");
        assert.equal(init.payload.DATA.QR, true);
        assert.equal(init.payload.PayType, "O");
        assert.equal(init.payload.Amount, 250000);
    });
});

test("Premium SBP binding: persists bank PaymentId", async () => {
    await withSbpBindingEnabled(true, async () => {
        const { app, calls } = setupPremiumCreate({
            paymentMode: "sbp_bind",
        });

        const result = await request(
            app,
            "/premium/create",
            { body: validPremiumSbpBinding }
        );

        assert.equal(result.status, 200);

        const record = calls.find(
            c => c.method ===
                "recordPremiumSbpBindingIdentifiers"
        );

        assert.equal(record.params.paymentId, "12345");
        assert.equal(record.params.paymentIntentId, 101);
        assert.equal(record.params.userId, 1);
    });
});

test("Premium SBP binding: failed registration prevents Init", async () => {
    await withSbpBindingEnabled(true, async () => {
        const { app, calls } = setupPremiumCreate({
            paymentMode: "sbp_bind",
            bindingError: true,
        });

        const result = await request(
            app,
            "/premium/create",
            { body: validPremiumSbpBinding }
        );

        assert.equal(result.status, 500);

        assert.equal(
            calls.some(c => c.method === "Init"),
            false
        );
    });
});

test("Premium SBP binding: repeated purchase does not call Init", async () => {
    await withSbpBindingEnabled(true, async () => {
        const { app, calls } = setupPremiumCreate({
            paymentMode: "sbp_bind",
            reused: true,
        });

        const result = await request(
            app,
            "/premium/create",
            { body: validPremiumSbpBinding }
        );

        assert.equal(result.status, 200);
        assert.equal(result.body.reused, true);

        assert.equal(
            calls.some(c =>
                [
                    "Init",
                    "Charge",
                    "ChargeQr",
                    "registerPremiumSbpBinding",
                ].includes(c.method)
            ),
            false
        );
    });
});

test("Premium SBP binding: no immediate automatic charge", async () => {
    await withSbpBindingEnabled(true, async () => {
        const { app, calls } = setupPremiumCreate({
            paymentMode: "sbp_bind",
        });

        const result = await request(
            app,
            "/premium/create",
            { body: validPremiumSbpBinding }
        );

        assert.equal(result.status, 200);

        assert.equal(
            calls.some(c =>
                ["Charge", "ChargeQr", "AddCard"]
                    .includes(c.method)
            ),
            false
        );
    });
});

test("Premium SBP binding: local failure releases purchase", async () => {
    await withSbpBindingEnabled(true, async () => {
        const { app, calls } = setupPremiumCreate({
            paymentMode: "sbp_bind",
            bindingError: true,
        });

        const result = await request(
            app,
            "/premium/create",
            { body: validPremiumSbpBinding }
        );

        assert.equal(result.status, 500);

        assert.equal(
            calls.some(c => c.method === "Init"),
            false
        );

        assert.equal(
            calls.some(
                c => c.method === "markPurchaseUnknown"
            ),
            false
        );

        const recovery = calls.filter(
            c => c.method ===
                "failPremiumBeforeBankRequest"
        );

        assert.equal(recovery.length, 1);
        assert.equal(recovery[0].params.intentId, 101);
        assert.equal(recovery[0].params.userId, 1);
    });
});

test("Premium SBP binding: uncertain bank failure stays protected", async () => {
    await withSbpBindingEnabled(true, async () => {
        const { app, calls } = setupPremiumCreate({
            paymentMode: "sbp_bind",
            bankError: true,
        });

        const result = await request(
            app,
            "/premium/create",
            { body: validPremiumSbpBinding }
        );

        assert.equal(result.status, 500);

        assert.equal(
            calls.filter(
                c => c.method === "Init"
            ).length,
            1
        );

        assert.equal(
            calls.filter(
                c => c.method === "markPurchaseUnknown"
            ).length,
            1
        );

        assert.equal(
            calls.some(
                c => c.method ===
                    "failPremiumBeforeBankRequest"
            ),
            false
        );
    });
});

const validSavedSbpPurchase = {
    duration: "7d",
    paymentMode: "saved_sbp",
    savedPaymentMethodId: 55,
    requestKey:
        "11111111-1111-4111-8111-111111111111",
};

async function withSavedSbpEnabled(
    enabled,
    callback
) {
    const key = "TBANK_SBP_CHARGE_ENABLED";
    const previous = process.env[key];

    try {
        process.env[key] =
            enabled ? "true" : "false";

        return await withSbpBindingEnabled(
            enabled,
            callback
        );
    } finally {
        if (previous === undefined) {
            delete process.env[key];
        } else {
            process.env[key] = previous;
        }
    }
}

test("Premium saved SBP: available without feature flag", async () => {
    await withSavedSbpEnabled(false, async () => {
        const { app, calls } = setupPremiumCreate({
            paymentMode: "saved_sbp",
        });

        const result = await request(
            app,
            "/premium/create",
            { body: validSavedSbpPurchase }
        );

        assert.equal(result.status, 200);
        assert.ok(calls.length > 0);
    });
});

test("Premium saved SBP: requires saved method ID", async () => {
    await withSavedSbpEnabled(true, async () => {
        const { app, calls } = setupPremiumCreate({
            paymentMode: "saved_sbp",
        });

        const result = await request(
            app,
            "/premium/create",
            {
                body: {
                    ...validSavedSbpPurchase,
                    savedPaymentMethodId: null,
                },
            }
        );

        assert.equal(result.status, 400);
        assert.equal(calls.length, 0);
    });
});

test("Premium saved SBP: creates charges and verifies", async () => {
    await withSavedSbpEnabled(true, async () => {
        const { app, calls } = setupPremiumCreate({
            paymentMode: "saved_sbp",
        });

        const result = await request(
            app,
            "/premium/create",
            { body: validSavedSbpPurchase }
        );

        assert.equal(result.status, 200);
        assert.equal(result.body.paid, true);
        assert.equal(
            result.body.paidBySavedSbp,
            true
        );
        assert.equal(
            result.body.confirmationUrl,
            null
        );

        assert.deepEqual(
            calls.map(c => c.method),
            [
                "beginPremiumPurchase",
                "Init",
                "recordPremiumPurchase",
                "chargePremiumSavedSbp",
                "GetState",
                "settleVerifiedPremiumPayment",
            ]
        );
    });
});

test("Premium saved SBP: uses correct Init fields", async () => {
    await withSavedSbpEnabled(true, async () => {
        const { app, calls } = setupPremiumCreate({
            paymentMode: "saved_sbp",
        });

        await request(
            app,
            "/premium/create",
            { body: validSavedSbpPurchase }
        );

        const init = calls.find(
            c => c.method === "Init"
        );

        assert.equal(
            init.payload.Recurrent,
            "Y"
        );
        assert.equal(
            init.payload.DATA.QR,
            "true"
        );
        assert.equal(init.payload.PayType, "O");
        assert.equal(init.payload.Amount, 250000);

        const claim = calls.find(
            c => c.method === "beginPremiumPurchase"
        );

        assert.equal(
            claim.params.savedPaymentMethodId,
            55
        );
    });
});

test("Premium saved SBP: repeated request never charges again", async () => {
    await withSavedSbpEnabled(true, async () => {
        const { app, calls } = setupPremiumCreate({
            paymentMode: "saved_sbp",
            reused: true,
        });

        const result = await request(
            app,
            "/premium/create",
            { body: validSavedSbpPurchase }
        );

        assert.equal(result.status, 200);

        assert.equal(
            result.body.reused,
            true
        );

        assert.deepEqual(
            calls.map(c => c.method),
            ["beginPremiumPurchase"]
        );
    });
});

test("Premium saved SBP: charge timeout requires verification", async () => {
    await withSavedSbpEnabled(true, async () => {
        const { app, calls } = setupPremiumCreate({
            paymentMode: "saved_sbp",
            chargeError: true,
        });

        const result = await request(
            app,
            "/premium/create",
            { body: validSavedSbpPurchase }
        );

        assert.equal(result.status, 200);
        assert.equal(result.body.paid, true);

        assert.equal(
            calls.filter(
                c => c.method === "chargePremiumSavedSbp"
            ).length,
            1
        );

        assert.equal(
            calls.filter(
                c => c.method === "GetState"
            ).length,
            1
        );
    });
});

test("Premium saved SBP: unknown bank state stays protected", async () => {
    await withSavedSbpEnabled(true, async () => {
        const { app, calls } = setupPremiumCreate({
            paymentMode: "saved_sbp",
            verificationError: true,
        });

        const result = await request(
            app,
            "/premium/create",
            { body: validSavedSbpPurchase }
        );

        assert.equal(result.status, 200);
        assert.equal(result.body.paid, false);
        assert.equal(
            result.body.paymentProcessing,
            true
        );

        assert.equal(
            result.body.status,
            "UNKNOWN"
        );

        assert.equal(
            calls.filter(
                c => c.method === "chargePremiumSavedSbp"
            ).length,
            1
        );
    });
});

test("Premium saved SBP: never returns payment URL", async () => {
    await withSavedSbpEnabled(true, async () => {
        const { app, calls } = setupPremiumCreate({
            paymentMode: "saved_sbp",
        });

        const result = await request(
            app,
            "/premium/create",
            { body: validSavedSbpPurchase }
        );

        const record = calls.find(
            c => c.method === "recordPremiumPurchase"
        );

        assert.equal(
            record.params.confirmationUrl,
            null
        );

        assert.equal(
            result.body.requiresSbpLink,
            false
        );
    });
});
