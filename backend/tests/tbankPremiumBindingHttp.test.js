"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");

const {
    loadIsolatedRouter,
} = require("./helpers/loadIsolatedRouter");

const {
    loadIsolatedService,
} = require("./helpers/loadIsolatedService");

const {
    getPremiumBindingInitFields,
} = require("../services/tbankPremiumBindingValidation");

async function setup(t) {
    const oldFrontendUrl = process.env.FRONTEND_URL;

    process.env.FRONTEND_URL = "https://cargocamp.example";

    t.after(() => {
        if (oldFrontendUrl === undefined) {
            delete process.env.FRONTEND_URL;
        } else {
            process.env.FRONTEND_URL = oldFrontendUrl;
        }
    });

    const oldTerminal =
        process.env.TBANK_TERMINAL_KEY;

    process.env.TBANK_TERMINAL_KEY =
        "TEST_TERMINAL";

    const state = {
        validSignature: true,
        bankStatus: "CONFIRMED",
        bindingError: false,
        registrationError: false,
        orderId: "premium_7_7d_123456789",
        amount: 250000,
    };

    const calls = {
        bank: [],
        registered: [],
        binding: [],
        applied: [],
        accounting: [],
        sequence: [],
    };

    const router = loadIsolatedRouter(
        "tbankPayments.js",
        {
            express,

            "../models": {
                Order: {},
                User: {
                    async findByPk(id) {
                        return {
                            id,
                            phone: "+79990000000",
                            tbankRebillId: "555",
                            tbankCardId: "777",
                        };
                    },
                },
            },

            "../middlewares/userAuth":
                (req, res, next) => {
                    req.user = { id: 7 };
                    next();
                },

            "../services/tbankAutoPaymentCard":
                loadIsolatedService(
                    "tbankAutoPaymentCard.js",
                    {
                        "../models": {
                            User: {
                                async findByPk() {
                                    assert.fail(
                                        "Unexpected automatic card charge"
                                    );
                                },
                            },
                        },
                    }
                ),

            "../config/tbankClient": {
                verifyNotificationToken() {
                    return state.validSignature;
                },

                async requestTBank(method, params) {
                    calls.bank.push({
                        method,
                        params,
                    });

                    if (method === "Init") {
                        state.orderId =
                            params.OrderId;

                        state.amount =
                            params.Amount;

                        return {
                            Success: true,
                            PaymentId: "12345",
                            PaymentURL:
                                "https://payment.example.test",
                            Status: "NEW",
                        };
                    }

                    if (method === "GetState") {
                        return {
                            Success: true,
                            PaymentId: "12345",
                            OrderId:
                                state.orderId,
                            Amount:
                                state.amount,
                            TerminalKey:
                                "TEST_TERMINAL",
                            Status:
                                state.bankStatus,
                        };
                    }

                    assert.fail(
                        `Неожиданный запрос банка: ${method}`
                    );
                },
            },

            "../services/premiumPaymentGuard": {
                async beginPremiumPurchase(data) {
                    return {
                        created: true,
                        intent: {
                            id: 15,
                            user_id: data.userId,
                            provider: "tbank",
                            request_key: data.requestKey,
                            provider_order_id:
                                state.orderId,
                        },
                    };
                },

                async recordPremiumPurchase({ intent }) {
                    return intent;
                },

                async markPurchaseUnknown() {},
            },

            "../services/tbankBindingGenerationService": {
                async nextBindingGeneration() {
                    return "1";
                },
            },

            "../services/premiumWebhookIntentService": {
                async settleTbankPremiumIntent() {
                    return false;
                },
            },

            "../services/tbankPremiumBindingValidation": {
                getPremiumBindingInitFields,
            },

            "../services/tbankPremiumBindingService": {
                async registerPremiumBinding(data) {
                    calls.registered.push(data);

                    if (state.registrationError) {
                        throw new Error(
                            "Registration failed"
                        );
                    }
                },

                async processPremiumBindingNotification(body) {
                    calls.binding.push(body);

                    calls.sequence.push("binding");

                    if (state.bindingError) {
                        throw new Error(
                            "Binding failed"
                        );
                    }

                    return true;
                },
            },

            "../services/paymentReceiptService": {
                async applyConfirmedPayment(data) {
                    calls.applied.push(data);

                    calls.sequence.push("apply");

                    return {
                        duplicate: false,
                        appliedKopecks:
                            data.amountKopecks,
                    };
                },
            },

            "../services/tbankCardBindingService": {
                customerKey:
                    id => `cargocamp_${id}`,

                async processTBankCardNotification() {},
            },

            "../services/debtPaymentSettlementService": {
                async settleConfirmedDebtPayment() {},
            },

            "../services/tbankDebtPaymentService": {
                async createTbankDebtPayment() {},
            },

            "../services/debtPaymentReconciliationService": {
                async reconcileDebtPayment() {},
            },

            "../utils/orderPushService": {
                async sendOrderPush() {},
            },

            "../services/orderPublicationService": {
                async publishPaidOrder() {},
            },

            "../services/adminNotificationService": {
                async sendAdminNotification() {},
                async notifySystemError() {},
                adminUsersUrl: () => "/admin/users",
                adminOrderUrl: () => "/admin/orders",
            },

            "../services/businessCashService": {
                async sendBusinessCashPayment(data) {
                    calls.accounting.push(data);

                    calls.sequence.push("accounting");

                    return { ok: true };
                },

                async sendBusinessCashRefund() {},
            },

            "../services/promotionPaymentService": {
                verifyTBankPromotion() {},
                async applyVerifiedPromotion() {},
            },

            "../services/promotionPaymentIntentService": {
                async claimPromotionPaymentIntent() {},
                async recordPromotionPaymentIntent() {},
                existingPromotionPaymentResponse() {},
            },
        }
    );

    const app = express();

    app.use(express.json());

    app.use((req, res, next) => {
        req.logAction = async () => {};
        next();
    });

    app.use("/api/tbank-payments", router);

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
        if (oldTerminal === undefined) {
            delete process.env.TBANK_TERMINAL_KEY;
        } else {
            process.env.TBANK_TERMINAL_KEY =
                oldTerminal;
        }

        const closed = new Promise(
            (resolve, reject) => {
                server.close(error => {
                    if (error) reject(error);
                    else resolve();
                });
            }
        );

        server.closeAllConnections?.();

        await closed;
    });

    const base =
        `http://127.0.0.1:${server.address().port}` +
        "/api/tbank-payments";

    async function post(path, body) {
        const response = await fetch(
            `${base}${path}`,
            {
                method: "POST",
                headers: {
                    "Content-Type":
                        "application/json",
                },
                body: JSON.stringify(body),
            }
        );

        const text = await response.text();

        let data = null;

        try {
            data = JSON.parse(text);
        } catch {}

        return {
            status: response.status,
            data,
            text,
        };
    }

    function createPayment(overrides = {}) {
        return post("/premium/create", {
            duration: "7d",
            paymentMode: "redirect_bind",
            agreementConfirmed: true,
            requestKey:
                "12345678-1234-4234-8234-123456789abc",
            ...overrides,
        });
    }

    function webhook(status = "CONFIRMED") {
        return post("/webhook", {
            Success: true,
            PaymentId: "12345",
            OrderId: state.orderId,
            TerminalKey: "TEST_TERMINAL",
            Amount: state.amount,
            Status: status,
            CustomerKey: "cargocamp_7",
            RebillId: "555",
            CardId: "777",
            Pan: "220000******1234",
        });
    }

    return {
        state,
        calls,
        createPayment,
        webhook,
    };
}

test("Premium rejects binding during purchase", async t => {
    const c = await setup(t);

    const result = await c.createPayment({
        paymentMode: "redirect_bind",
        agreementConfirmed: true,
    });

    assert.equal(result.status, 400);
    assert.equal(result.data.success, false);
    assert.equal(c.calls.bank.length, 0);
    assert.equal(c.calls.registered.length, 0);
    assert.equal(c.calls.applied.length, 0);
});

test("Не создаёт платёж с привязкой без согласия", async t => {
    const c = await setup(t);

    const result = await c.createPayment({
        agreementConfirmed: false,
    });

    assert.equal(result.status, 400);
    assert.equal(c.calls.bank.length, 0);
    assert.equal(c.calls.registered.length, 0);
});

test("Строка true не считается явным согласием", async t => {
    const c = await setup(t);

    const result = await c.createPayment({
        agreementConfirmed: "true",
    });

    assert.equal(result.status, 400);
    assert.equal(c.calls.bank.length, 0);
});

test("Обычная оплата не создаёт привязку", async t => {
    const c = await setup(t);

    const result = await c.createPayment({
        paymentMode: "redirect",
        agreementConfirmed: false,
    });

    assert.equal(result.status, 200);

    assert.equal(
        c.calls.bank[0].params.Recurrent,
        undefined
    );

    assert.equal(c.calls.registered.length, 0);
});

test("Premium supports 30 days via hosted payment", async t => {
    const c = await setup(t);

    const result = await c.createPayment({
        duration: "30d",
        paymentMode: "redirect",
        agreementConfirmed: false,
    });

    assert.equal(result.status, 200);
    assert.equal(result.data.success, true);
    assert.equal(c.calls.bank[0].params.Amount, 900000);
    assert.equal(c.calls.registered.length, 0);
});

test("Premium rejects unsupported duration", async t => {
    const c = await setup(t);

    const result = await c.createPayment({
        duration: "constructor",
        paymentMode: "redirect",
        agreementConfirmed: false,
    });

    assert.equal(result.status, 400);
    assert.equal(c.calls.bank.length, 0);
});

test("Premium rejects obsolete direct SBP payment modes", async t => {
    const c = await setup(t);

    for (const paymentMode of [
        "sbp",
        "sbp_bind",
        "saved_sbp",
    ]) {
        const result = await c.createPayment({
            paymentMode,
            agreementConfirmed: false,
        });

        assert.equal(result.status, 400);
        assert.equal(result.data.success, false);
        assert.equal(result.data.confirmationUrl, undefined);
    }

    assert.equal(c.calls.bank.length, 0);
    assert.equal(c.calls.registered.length, 0);
});

test("AUTHORIZED передаётся сервису привязки без активации Premium", async t => {
    const c = await setup(t);

    const result = await c.webhook(
        "AUTHORIZED"
    );

    assert.equal(result.status, 200);
    assert.equal(c.calls.binding.length, 1);
    assert.equal(c.calls.applied.length, 0);
    assert.equal(c.calls.accounting.length, 0);
});

test("CONFIRMED сначала активирует Premium, затем сохраняет карту", async t => {
    const c = await setup(t);

    const result = await c.webhook();

    assert.equal(result.status, 200);

    assert.deepEqual(
        c.calls.sequence,
        [
            "apply",
            "accounting",
            "binding",
        ]
    );

    assert.equal(
        c.calls.applied[0].purpose,
        "premium"
    );

    assert.equal(
        c.calls.applied[0].amountKopecks,
        250000
    );
});

test("Ошибка привязки не препятствует учёту оплаченного Premium", async t => {
    const c = await setup(t);

    c.state.bindingError = true;

    const result = await c.webhook();

    assert.equal(result.status, 500);

    assert.equal(c.calls.applied.length, 1);
    assert.equal(c.calls.accounting.length, 1);
    assert.equal(c.calls.binding.length, 1);
});

test("Неподтверждённый банком платёж не активирует Premium", async t => {
    const c = await setup(t);

    c.state.bankStatus = "AUTHORIZED";

    const result = await c.webhook();

    assert.equal(result.status, 500);
    assert.equal(c.calls.applied.length, 0);
    assert.equal(c.calls.binding.length, 0);
});

test("Webhook с неверной подписью не обрабатывается", async t => {
    const c = await setup(t);

    c.state.validSignature = false;

    const result = await c.webhook();

    assert.equal(result.status, 200);
    assert.equal(c.calls.bank.length, 0);
    assert.equal(c.calls.applied.length, 0);
    assert.equal(c.calls.binding.length, 0);
});
