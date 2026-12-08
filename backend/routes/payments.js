const { v4: uuidv4 } = require("uuid");
const express = require("express");
const router = express.Router();

// Historical payments remain available for reconciliation.
// New platform payments are processed exclusively by T-Bank.
router.post(
    [
        "/premium/create",
        "/debt/create",
        "/debt/intent/create",
        "/order/promotion/create",
        "/card/bind/create",
    ],
    (req, res) => {
        return res.status(410).json({
            success: false,
            error: "Оплата доступна через Т-Банк. Обновите приложение.",
        });
    }
);
const { Order, User } = require('../models'); // sequelize models
const {
    applyConfirmedPayment,
} = require("../services/paymentReceiptService");
const {
    settleConfirmedDebtPayment,
} = require("../services/debtPaymentSettlementService");
const {
    createYooDebtPayment,
} = require("../services/yooDebtPaymentService");
const {
    reconcileDebtPayment,
} = require("../services/debtPaymentReconciliationService");
const {
    getDebtPaymentIntent,
    getActiveDebtPaymentIntent,
    publicDebtPaymentIntent,
} = require("../services/debtPaymentIntentService");
const db = require("../models");
const authenticateToken = require('../middlewares/userAuth'); // если нужен
const { randomUUID } = require('crypto');
const yooKassa = require('../config/yookassaClient');
const { sendOrderPush } = require("../utils/orderPushService");
const {
    publishPaidOrder,
} = require("../services/orderPublicationService");
const {
    sendAdminNotification,
    adminUsersUrl,
    adminOrderUrl,
    notifySystemError,
} = require("../services/adminNotificationService");
const {sendBusinessCashPayment, sendBusinessCashRefund,} = require("../services/businessCashService");
const {getGuaranteeEligibility,} = require("../services/guaranteeEligibilityService");
const {OrderSafeDeal,} = require("../models");
const {getDeal, getPayment,} = require("../services/yooSafeDealClient");
const {verifySafeDealFunding,} = require("../services/safeDealFundingVerifier");
const {
    verifyYooPromotion,
    applyVerifiedPromotion,
} = require("../services/promotionPaymentService");
const {
    reconcilePromotionPayment,
} = require("../services/promotionPaymentReconciliationService");
const {
    claimPromotionPaymentIntent,
    recordPromotionPaymentIntent,
    existingPromotionPaymentResponse,
} = require("../services/promotionPaymentIntentService");
const {
    preparePromotionPaymentRetry,
} = require("../services/promotionPaymentRetryService");

function notifyPaymentProblem({provider, type, title, message, userId = null, orderId = null,}) {
    const buttonUrl =
        orderId
            ? adminOrderUrl(orderId)
            : adminUsersUrl();

    const buttonText =
        orderId
            ? "Открыть заказ"
            : "Открыть пользователей";

    void sendAdminNotification({
        topic: "payments",

        title,

        message: [
            `Провайдер: ${provider}`,
            type ? `Тип: ${type}` : null,
            userId ? `Пользователь ID: ${userId}` : null,
            orderId ? `Заказ ID: ${orderId}` : null,
            "",
            message,
        ]
            .filter(Boolean)
            .join("\n"),

        buttonText,
        buttonUrl,
    });
}

router.get(
    "/premium/intent/active",
    authenticateToken,
    async (req, res) => {
        try {
            const {
                getActivePremiumPaymentIntent,
            } = require("../services/premiumPaymentIntentService");

            const {
                existingPremiumPaymentResponse,
            } = require("../services/premiumPaymentIntentRules");

            const {
                reconcilePremiumPayment,
            } = require("../services/premiumPaymentReconciliationService");

            const intent =
                await getActivePremiumPaymentIntent({
                    userId: req.user.id,
                    requestKey: req.query.requestKey ?? null,
                });

            res.setHeader("Cache-Control", "no-store");

            if (!intent) {
                return res.json({
                    success: true,
                    intent: null,
                });
            }

            let result;

            try {
                result =
                    await reconcilePremiumPayment({
                        intentId: intent.id,
                        userId: req.user.id,
                    });
            } catch {
                result =
                    existingPremiumPaymentResponse(intent);
            }

            // Отменённая покупка больше не занимает активный слот.
            // По конкретному requestKey сохраняем доступ к истории.
            const failed =
                result.success === false &&
                result.paymentProcessing === false &&
                result.paid !== true;

            return res.json({
                success: true,
                intent:
                    !req.query.requestKey && failed
                        ? null
                        : result,
            });

        } catch (error) {
            return res.status(503).json({
                success: false,
                error:
                    "Не удалось проверить состояние покупки Premium",
            });
        }
    }
);

router.post(
    "/premium/intent/:intentId/cancel",
    authenticateToken,
    async (req, res) => {
        try {
            const {
                cancelPremiumPayment,
            } = require(
                "../services/premiumPaymentReconciliationService"
            );

            const result = await cancelPremiumPayment({
                intentId: req.params.intentId,
                userId: req.user.id,
            });

            res.setHeader("Cache-Control", "no-store");

            return res.json(result);

        } catch (error) {
            return res.status(
                error.httpStatus || 503
            ).json({
                success: false,
                error: error.httpStatus
                    ? error.message
                    : "Не удалось проверить отмену платежа",
            });
        }
    }
);

router.get(
    "/premium/intent/:intentId",
    authenticateToken,
    async (req, res) => {
        try {
            const {
                reconcilePremiumPayment,
            } = require("../services/premiumPaymentReconciliationService");

            const result =
                await reconcilePremiumPayment({
                    intentId: req.params.intentId,
                    userId: req.user.id,
                });

            res.setHeader("Cache-Control", "no-store");

            return res.json(result);

        } catch (error) {
            return res.status(error.httpStatus || 503).json({
                success: false,
                error: error.httpStatus
                    ? error.message
                    : "Не удалось проверить состояние платежа",
            });
        }
    }
);

router.post('/premium/create', authenticateToken, async (req, res) => {
    let intent = null;
    let guard = null;

    try {
        const userId = req.user.id;
        const {
            duration,
            paymentMode: requestedMode = "auto",
            agreementConfirmed = false,
            requestKey,
        } = req.body || {};

        let paymentMode = requestedMode;

        if (
            ![
                "auto",
                "saved_card",
                "redirect",
                "redirect_bind",
            ].includes(paymentMode)
        ) {
            return res.status(400).json({
                success: false,
                error: "Неверный способ оплаты",
            });
        }

        const prices = {
            "7d": "2500.00",
            "30d": "9000.00",
        };

        const amountValue = prices[duration];

        if (!["7d", "30d"].includes(duration) || !amountValue) {
            return res.status(400).json({
                success: false,
                error: "Неверная длительность",
            });
        }

        const user = await User.findByPk(userId);

        if (!user) {
            return res.status(404).json({
                success: false,
                error: "Пользователь не найден",
            });
        }

        const addDays = duration === "7d" ? 7 : 30;
        if (paymentMode === "auto") {
            paymentMode =
                user.yookassa_payment_method_id
                    ? "saved_card"
                    : "redirect";
        }

        guard = require("../services/premiumPaymentGuard");

        const purchase = await guard.beginPremiumPurchase({
            userId,
            provider: "yookassa",
            duration,
            paymentMode,
            requestKey,
            agreementConfirmed,
        });

        if (!purchase.created) {
            return res.json(purchase.response);
        }

        intent = purchase.intent;

        const idempotenceKey =
            intent.idempotency_key;

        const basePayload = {
            amount: {
                value: amountValue,
                currency: "RUB",
            },
            capture: true,
            description: `Premium ${duration} для пользователя #${userId}`,
            metadata: {
                type: "premium",
                userId: String(userId),
                premiumIntentId: String(intent.id),
                duration,
                bindCard: paymentMode === "redirect_bind"
                    ? "1"
                    : "0",
            },
            receipt: {
                customer: {
                    phone: String(user.phone || "").replace(/[^\d+]/g, ""),
                },
                items: [
                    {
                        description: `Подписка Premium (${addDays} дней)`,
                        quantity: 1,
                        amount: {
                            value: amountValue,
                            currency: "RUB",
                        },
                        vat_code: 1,
                        payment_mode: "full_payment",
                        payment_subject: "service",
                    },
                ],
                tax_system_code: 2,
            },
        };

        /**
         * ✅ 1) Если карта привязана — пробуем списать сразу.
         */
        if (
            paymentMode === "saved_card" &&
            !user.yookassa_payment_method_id
        ) {
            return res.status(409).json({
                success: false,
                error: "Сохранённая карта недоступна",
            });
        }

        if (
            ["auto", "saved_card"].includes(paymentMode) &&
            user.yookassa_payment_method_id
        ) {
            const payment = await yooKassa.createPayment(
                {
                    ...basePayload,
                    payment_method_id: user.yookassa_payment_method_id,
                },
                idempotenceKey
            );

            intent = await guard.recordPremiumPurchase({
                intent,
                paymentId: payment.id,
                providerStatus: payment.status,
            });

            const verified =
                await yooKassa.getPayment(payment.id);

            const result =
                await guard.settleVerifiedPremiumPayment({
                    intent,
                    payment: verified,
                });

            return res.json(result);
        }

        /**
         * ✅ 2) Если карты нет — обычная оплата через redirect.
         */
        const payment = await yooKassa.createPayment(
            {
                ...basePayload,

                save_payment_method:
                    paymentMode === "redirect_bind",

                ...(paymentMode === "redirect_bind"
                    ? {
                        payment_method_data: {
                            type: "bank_card",
                        },
                    }
                    : {}),

                confirmation: {
                    type: "redirect",
                    return_url: `${process.env.FRONTEND_URL}/profile?premiumReturn=1&paymentId={payment_id}`,
                },
            },
            idempotenceKey
        );

        intent = await guard.recordPremiumPurchase({
            intent,
            paymentId: payment.id,
            confirmationUrl:
                payment.confirmation?.confirmation_url,
            providerStatus: payment.status,
        });

        const verified =
            await yooKassa.getPayment(payment.id);

        const result =
            await guard.settleVerifiedPremiumPayment({
                intent,
                payment: verified,
            });

        return res.json(result);

    } catch (e) {
        if (intent && guard) {
            await guard.markPurchaseUnknown(intent);
        }

        console.error(
            "premium/create error:",
            e?.name || "Error"
        );

        return res.status(e.httpStatus || 500).json({
            success: false,
            error: e.httpStatus
                ? e.message
                : "Не удалось установить результат оплаты. Проверьте состояние покупки.",
        });
    }
});

router.get(
    "/debt/intent/active",
    authenticateToken,
    async (req, res) => {
        try {
            const intent =
                await getActiveDebtPaymentIntent({
                    userId: req.user.id,
                });

            res.setHeader(
                "Cache-Control",
                "no-store"
            );

            return res.json({
                success: true,

                intent: intent
                    ? publicDebtPaymentIntent(
                        intent
                    )
                    : null,
            });

        } catch (error) {
            return res.status(
                error.httpStatus || 500
            ).json({
                success: false,

                error:
                    "Не удалось получить " +
                    "состояние текущего платежа",
            });
        }
    }
);

router.post(
    "/debt/intent/create",
    authenticateToken,
    async (req, res) => {
        try {
            const result =
                await createYooDebtPayment({
                    userId: req.user.id,

                    paymentMode:
                    req.body?.paymentMode,

                    expectedAmountKopecks:
                    req.body
                        ?.expectedAmountKopecks,

                    request:
                        req.body?.request || null,

                    returnPath:
                    req.body?.returnPath,
                });

            res.setHeader(
                "Cache-Control",
                "no-store"
            );

            return res.json(result);

        } catch (error) {
            console.error(
                "YooKassa debt intent error:",
                error.message
            );

            return res.status(
                error.httpStatus || 502
            ).json({
                success: false,

                error: error.httpStatus
                    ? error.message
                    : "Не удалось установить результат " +
                    "платежа. Не повторяйте оплату.",
            });
        }
    }
);

router.get(
    "/debt/intent/:id",
    authenticateToken,
    async (req, res) => {
        try {
            const intent =
                await getDebtPaymentIntent({
                    intentId: req.params.id,
                    userId: req.user.id,
                });

            res.setHeader(
                "Cache-Control",
                "no-store"
            );

            return res.json(
                publicDebtPaymentIntent(
                    intent
                )
            );

        } catch (error) {
            return res.status(
                error.httpStatus || 500
            ).json({
                success: false,

                error: error.httpStatus
                    ? error.message
                    : "Не удалось проверить платёж",
            });
        }
    }
);

router.post(
    "/debt/intent/:id/reconcile",
    authenticateToken,
    async (req, res) => {
        try {
            const result =
                await reconcileDebtPayment({
                    intentId: req.params.id,
                    userId: req.user.id,
                });

            res.setHeader(
                "Cache-Control",
                "no-store"
            );

            return res.json(result);

        } catch (error) {
            console.error(
                "Debt reconciliation error:",
                {
                    intentId: req.params.id,

                    errorCode:
                        error?.code ||
                        error?.name ||
                        "Error",
                }
            );

            return res.status(
                error.httpStatus || 502
            ).json({
                success: false,

                error: error.httpStatus
                    ? error.message
                    : "Не удалось подтвердить состояние " +
                    "платежа. Не повторяйте оплату.",
            });
        }
    }
);

router.post(
    "/debt/create",
    authenticateToken,
    async (req, res) => {
        try {
            const userId =
                req.user.id;

            const user =
                await User.findByPk(
                    userId
                );

            if (!user) {
                return res.status(404).json({
                    success: false,
                    error:
                        "Пользователь не найден",
                });
            }

            const requestedMode =
                req.body?.paymentMode ||
                "legacy";

            if (
                ![
                    "legacy",
                    "saved_card",
                    "redirect",
                ].includes(requestedMode)
            ) {
                return res.status(400).json({
                    success: false,
                    error:
                        "Неверный способ оплаты",
                });
            }

            const paymentMode =
                requestedMode === "legacy"
                    ? (
                        user.yookassa_payment_method_id
                            ? "saved_card"
                            : "redirect"
                    )
                    : requestedMode;

            const result =
                await createYooDebtPayment({
                    userId,
                    paymentMode,

                    expectedAmountKopecks:
                        Number(
                            user.debt || 0
                        ),

                    returnPath:
                    req.body?.returnPath,
                });

            res.setHeader(
                "Cache-Control",
                "no-store"
            );

            return res.json({
                ...result,

                status:
                    result.paymentStatus ||
                    result.status,
            });

        } catch (error) {
            console.error(
                "Legacy YooKassa debt payment:",
                error?.name || "Error"
            );

            return res.status(
                error.httpStatus || 502
            ).json({
                success: false,

                error: error.httpStatus
                    ? error.message
                    : "Не удалось проверить результат " +
                    "оплаты. Не повторяйте платёж.",
            });
        }
    }
);

router.post(
    "/order/promotion/retry/prepare",
    authenticateToken,
    async (req, res) => {
        try {
            const result = await preparePromotionPaymentRetry({
                orderId: req.body?.orderId,
                userId: req.user.id,
            });

            res.setHeader("Cache-Control", "no-store");

            return res.json({
                success: true,
                ...result,
            });
        } catch (error) {
            console.error(
                "Promotion retry preparation error:",
                error
            );

            return res.status(error.httpStatus || 502).json({
                success: false,
                error:
                    error.httpStatus
                        ? error.message
                        : "Не удалось проверить предыдущий платёж. " +
                        "Новая операция не создавалась.",
            });
        }
    }
);

router.post('/card/bind/create', authenticateToken, async (req, res) => {
    try {
        const userId = req.user.id;
        const bindToken = uuidv4();

        const user = await User.findByPk(userId);
        if (!user) return res.status(404).json({ success: false, error: 'Пользователь не найден' });

        const idempotenceKey = uuidv4();

        const payment = await yooKassa.createPayment(
            {
                amount: {
                    value: "1.00",
                    currency: "RUB",
                },

                capture: true,
                save_payment_method: true,

                confirmation: {
                    type: "redirect",
                    return_url: `${process.env.FRONTEND_URL}/profile?bindReturn=1&bindToken=${bindToken}`,
                },

                description: `Привязка карты пользователя #${userId}`,

                metadata: {
                    type: "bind_card",
                    userId: String(userId),
                    bindToken,
                },
                receipt: {
                    customer: {
                        phone: String(user.phone || "").replace(/[^\d+]/g, ""),
                    },
                    items: [
                        {
                            description: "Привязка карты",
                            quantity: 1,
                            amount: { value: "1.00", currency: "RUB" },
                            vat_code: 1,
                            payment_mode: "full_payment",
                            payment_subject: "service",
                        },
                    ],
                    tax_system_code: 2,
                },
            },
            idempotenceKey
        );

        await req.logAction?.({
            req,
            actorUserId: userId,
            actorRole: "user",
            actionType: "payment_create",
            entityType: "payment",
            paymentId: payment.id,
            severity: "info",
            meta: {
                provider: "yookassa",
                type: "bind_card",
                amount: "0.00",
                status: payment.status,
            },
        });

        return res.json({
            success: true,
            paymentId: payment.id,
            confirmationUrl: payment.confirmation?.confirmation_url,
            status: payment.status,
        });
    } catch (e) {
        console.error("card/bind/create error:", e);

        notifyPaymentProblem({

            provider: "YooKassa",

            type: "premium",

            title: "🚨 Ошибка привязки карты ",

            userId: req.user?.id,

            message:

                `Ошибка: ${e?.message || "Unknown error"}`,

        });

        return res.status(500).json({
            success: false,
            error: e?.message || "Internal server error",
        });
    }
});

router.post('/card/unbind', authenticateToken, async (req, res) => {
    try {
        const userId = req.user.id;

        const user = await User.findByPk(userId);
        if (!user) return res.status(404).json({ success: false, error: 'Пользователь не найден' });

        await user.update({
            yookassa_payment_method_id: null,
            yookassa_payment_method_saved_at: null,
            cardLastFour: null,
            cardType: null,

            autoCommissionProvider:
                user.autoCommissionProvider === "yookassa"
                    ? "none"
                    : user.autoCommissionProvider,
        });

        return res.json({ success: true });
    } catch (e) {
        console.error('card/unbind error:', e);
        return res.status(500).json({ success: false, error: e?.message || 'Internal server error' });
    }
});

router.post('/order/promotion/create', authenticateToken, async (req, res) => {
    try {
        const userId = req.user.id;
        const { orderId, paymentMode = null } = req.body || {};

        if (!orderId) {
            return res.status(400).json({
                success: false,
                error: 'orderId обязателен',
            });
        }

        const user = await User.findByPk(userId);
        if (!user) {
            return res.status(404).json({
                success: false,
                error: 'Пользователь не найден',
            });
        }

        const order = await Order.findByPk(orderId);
        if (!order) {
            return res.status(404).json({
                success: false,
                error: 'Заказ не найден',
            });
        }

        if (Number(order.creatorId) !== Number(userId)) {
            return res.status(403).json({
                success: false,
                error: 'Нет доступа к этому заказу',
            });
        }

        if (order.status !== 'pending_payment') {
            return res.status(400).json({
                success: false,
                error: 'Этот заказ не требует оплаты продвижения',
            });
        }

        if (
            paymentMode !== null &&
            !["redirect", "saved"].includes(paymentMode)
        ) {
            return res.status(400).json({
                success: false,
                error: "Недопустимый способ оплаты",
            });
        }

        if (
            paymentMode === "saved" &&
            !user.yookassa_payment_method_id
        ) {
            return res.status(409).json({
                success: false,
                error: "Привязанная карта ЮKassa не найдена",
            });
        }

// Старые вызовы без paymentMode сохраняют прежнее поведение.
        const useSavedCard =
            paymentMode === "redirect"
                ? false
                : Boolean(user.yookassa_payment_method_id);

        const intent = await claimPromotionPaymentIntent({
            orderId: order.id,
            userId,
            provider: "yookassa",

            mode: useSavedCard ? "saved" : "redirect",
        });

        if (!intent.created) {
            const previous =
                existingPromotionPaymentResponse(intent);

            return res.status(previous.httpStatus)
                .json(previous.body);
        }

        const amountValue =
            (intent.amountKopecks / 100).toFixed(2);

        const idempotenceKey = intent.idempotencyKey;

        const basePayload = {
            amount: {
                value: amountValue,
                currency: 'RUB',
            },
            capture: true,
            description: `Продвижение заказа #${orderId}`,
            metadata: {
                type: 'order_promotion',
                orderId: String(orderId),
                userId: String(userId),
            },
            receipt: {
                customer: {
                    phone: String(user.phone || '').replace(/[^\d+]/g, ''),
                },
                items: [
                    {
                        description: `Продвижение заказа #${orderId}`,
                        quantity: 1,
                        amount: {
                            value: amountValue,
                            currency: 'RUB',
                        },
                        vat_code: 1,
                        payment_mode: 'full_payment',
                        payment_subject: 'service',
                    },
                ],
                tax_system_code: 2,
            },
        };

        /**
         * ✅ 1) Если карта привязана — пробуем списать сразу.
         */
        if (useSavedCard) {
            const payment = await yooKassa.createPayment(
                {
                    ...basePayload,
                    payment_method_id: user.yookassa_payment_method_id,
                },
                idempotenceKey
            );

            await recordPromotionPaymentIntent({
                orderId: order.id,
                provider: "yookassa",
                paymentId: payment.id,
                confirmationUrl:
                    payment.confirmation?.confirmation_url || null,
                paymentStatus: payment.status,
            });

            await req.logAction?.({
                req,
                actorUserId: userId,
                actorRole: "user",
                actionType: "payment_create",
                entityType: "payment",
                paymentId: payment.id,
                orderId: Number(orderId),
                severity: payment.status === "canceled" ? "warn" : "info",
                meta: {
                    provider: "yookassa",
                    type: "order_promotion",
                    amount: amountValue,
                    status: payment.status,
                    paidBySavedCard: true,
                },
            });

            if (payment.status === "canceled") {

                notifyPaymentProblem({
                    provider: "YooKassa",
                    type: "order_promotion",
                    title: "❌ Ошибка оплаты продвижения",
                    userId,
                    orderId: order.id,
                    message: [
                        `Payment ID: ${payment.id}`,
                        `Статус: ${payment.status}`,
                        `Сумма: ${amountValue} ₽`,
                    ].join("\n"),
                });

                return res.json({
                    success: false,
                    paidBySavedCard: true,
                    paymentProcessing: false,
                    paymentId: payment.id,
                    status: payment.status,
                    error:
                        "Не удалось списать с привязанной карты. Проверьте баланс карты или выберите другой способ оплаты.",
                });
            }

            /**
             * ✅ Если ЮKassa сразу вернула succeeded — можно активировать продвижение сразу,
             * не дожидаясь вебхука. Вебхук потом придёт повторно, но ничего страшного.
             */
            if (payment.status === "succeeded") {
                const verified = await yooKassa.getPayment(
                    payment.id
                );

                verifyYooPromotion(verified, order);

                const result = await applyVerifiedPromotion({
                    provider: "yookassa",
                    paymentId: payment.id,
                    orderId: order.id,
                    amountKopecks: Math.round(
                        Number(verified.amount.value) * 100
                    ),
                });

                if (!result.duplicate) {
                    await publishPaidOrder({
                        db,
                        io: req.app.locals.io,
                        orderId: order.id,
                    });
                    void sendBusinessCashPayment({
                        provider: "yookassa",
                        paymentId: payment.id,
                        kind: "promotion",
                        amountKopecks: Math.round(
                            Number(verified.amount.value) * 100
                        ),
                        userId,
                        orderId: order.id,
                        occurredAt:
                            verified.captured_at ||
                            verified.created_at ||
                            new Date().toISOString(),
                    });

                    if (result.sendPush) {
                        try {
                            await sendOrderPush({
                                db,
                                io: req.app.locals.io,
                                orderId: order.id,
                                radiusKm: 50,
                                limit: 10,
                                logAction:
                                    req.logAction ||
                                    req.app?.locals?.logAction ||
                                    null,
                            });
                        } catch (error) {
                            console.error(
                                "Promotion push error:",
                                error
                            );
                        }
                    }
                }
            }

            return res.json({
                success: true,
                paidBySavedCard: true,
                paymentProcessing: payment.status !== "succeeded",
                paid: payment.status === "succeeded",
                paymentId: payment.id,
                status: payment.status,
                message:
                    payment.status === "succeeded"
                        ? "Продвижение оплачено с привязанной карты"
                        : "Платёж создан. Продвижение активируется после подтверждения оплаты.",
            });
        }

        /**
         * ✅ 2) Если карты нет — обычный redirect.
         */
        const payment = await yooKassa.createPayment(
            {
                ...basePayload,
                confirmation: {
                    type: 'redirect',
                    return_url: `${process.env.FRONTEND_URL}/my-orders/${userId}?promoReturn=1&orderId=${orderId}`,
                },
            },
            idempotenceKey
        );

        await recordPromotionPaymentIntent({
            orderId: order.id,
            provider: "yookassa",
            paymentId: payment.id,

            confirmationUrl:
                payment.confirmation?.confirmation_url || null,

            paymentStatus: payment.status,
        });

        await req.logAction?.({
            req,
            actorUserId: userId,
            actorRole: "user",
            actionType: "payment_create",
            entityType: "payment",
            paymentId: payment.id,
            orderId: Number(orderId),
            severity: "info",
            meta: {
                provider: "yookassa",
                type: "order_promotion",
                amount: amountValue,
                status: payment.status,
                paidBySavedCard: false,
            },
        });

        return res.json({
            success: true,
            paidBySavedCard: false,
            paymentId: payment.id,
            confirmationUrl: payment.confirmation?.confirmation_url,
            status: payment.status,
        });
    } catch (e) {
        console.error('order/promotion/create error:', e);

        notifyPaymentProblem({

            provider: "YooKassa",

            type: "premium",

            title: "🚨 Ошибка оплаты продвижения",

            userId: req.user?.id,

            message:

                `Ошибка: ${e?.message || "Unknown error"}`,

        });

        return res.status(500).json({
            success: false,
            error: e?.message || 'Internal server error',
        });
    }
});

router.get("/guarantee/status/:orderId", authenticateToken, async (req, res) => {
        try {
            const orderId =
                Number(req.params.orderId);

            const userId =
                Number(req.user.id);

            if (
                !Number.isSafeInteger(orderId) ||
                orderId <= 0
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Некорректный заказ",
                });
            }

            const order =
                await Order.findByPk(orderId);

            if (
                !order ||
                (
                    Number(order.creatorId) !== userId &&
                    Number(order.executorId) !== userId
                )
            ) {
                return res.status(404).json({
                    success: false,
                    message: "Заказ не найден",
                });
            }

            res.setHeader(
                "Cache-Control",
                "no-store"
            );

            if (
                order.paymentType !== "guarantee"
            ) {
                return res.json({
                    success: true,
                    paymentType: order.paymentType,
                    funded: false,
                    status: "not_applicable",
                });
            }

            const record =
                await OrderSafeDeal.findOne({
                    where: { orderId },
                });

            if (!record) {
                return res.json({
                    success: true,
                    funded: false,
                    status: "not_started",
                });
            }

            if (
                record.status !== "funded" ||
                !record.fundedAt ||
                Number(record.fundedAmountKopecks) !==
                Number(record.expectedAmountKopecks)
            ) {
                return res.json({
                    success: true,
                    funded: false,
                    status: "reconciliation_pending",
                });
            }

            /*
             * До создания настоящего Safe Deal
             * не делаем никаких предположений
             * о наличии денег.
             */
            if (
                !record.providerDealId ||
                !record.providerPaymentId
            ) {
                return res.json({
                    success: true,
                    funded: false,
                    status: record.status,
                });
            }

            /*
             * Пока sandbox выключен,
             * не опрашиваем боевого провайдера.
             */
            if (
                process.env.CARGOCAMP_SAFE_DEAL_MODE !==
                "sandbox"
            ) {
                return res.json({
                    success: true,
                    funded: false,
                    status: "verification_unavailable",
                });
            }

            const [providerDeal, payment] =
                await Promise.all([
                    getDeal(record.providerDealId),
                    getPayment(record.providerPaymentId),
                ]);

            const verification =
                verifySafeDealFunding({
                    localDeal: record,
                    providerDeal,
                    payment,
                });

            const funded =
                verification.funded &&
                providerDeal?.test === true &&
                payment?.test === true;

            return res.json({
                success: true,

                funded,
                status: funded
                    ? "funded"
                    : "not_confirmed",

                confirmedAmountKopecks: funded
                    ? verification.confirmedAmountKopecks
                    : 0,

                expiresAt:
                verification.expiresAt,

                checkedAt:
                    new Date().toISOString(),
            });

        } catch (error) {
            console.error(
                "Safe Deal status error:",
                error.message
            );

            return res.status(502).json({
                success: false,
                funded: false,
                message:
                    "Не удалось проверить обеспечение заказа",
            });
        }
    });

router.get("/guarantee/capabilities", authenticateToken, async (req, res) => {
        try {
            const eligibility =
                await getGuaranteeEligibility(
                    req.user.id
                );

            res.setHeader(
                "Cache-Control",
                "private, no-store"
            );

            return res.json({
                success: true,
                ...eligibility,
            });

        } catch (error) {
            console.error(
                "Guarantee capability error:",
                error
            );

            return res.status(500).json({
                success: false,
                available: false,
                message:
                    "Не удалось проверить доступность гарантии",
            });
        }
    });

router.post('/guarantee/create', authenticateToken, async (req, res) => {

    return res.status(503).json({
        success: false,
        code: "LEGACY_GUARANTEE_DISABLED",
        error:
            "Старый механизм холдирования отключён. " +
            "Ожидается интеграция YooKassa Safe Deal.",
    });

    try {
        const userId = req.user.id;
        const { orderId } = req.body;

        if (!orderId) return res.status(400).json({ success: false, error: 'orderId обязателен' });

        const order = await Order.findByPk(orderId);
        if (!order) return res.status(404).json({ success: false, error: 'Заказ не найден' });

        if (order.creatorId !== userId) {
            return res.status(403).json({ success: false, error: 'Нет доступа' });
        }

        if (order.paymentType !== 'guarantee') {
            return res.status(400).json({ success: false, error: 'Этот заказ не в режиме гарантии' });
        }

        if (!order.executorId) {
            return res.status(400).json({ success: false, error: 'Сначала выберите исполнителя' });
        }

        if (order.dealStatus !== 'waiting_payment') {
            return res.status(400).json({ success: false, error: 'Этот заказ не ожидает оплату' });
        }

        const amountKopecks = Number(order.finalPriceKopecks || 0);
        if (amountKopecks <= 0) {
            return res.status(400).json({ success: false, error: 'Сумма заказа некорректна' });
        }

        const amountValue = (amountKopecks / 100).toFixed(2);

        const customer = await User.findByPk(userId);
        if (!customer) return res.status(404).json({ success: false, error: 'Пользователь не найден' });

        const idempotenceKey = randomUUID();

        const payment = await yooKassa.createPayment({
            amount: { value: amountValue, currency: 'RUB' },

            capture: false,

            confirmation: {
                type: 'redirect',
                return_url: `${process.env.FRONTEND_URL}/my-orders/${userId}?guaranteeReturn=1`            },

            description: `Гарантия по заказу #${orderId}`,
            metadata: {
                type: 'guarantee',
                orderId: String(orderId),
                creatorId: String(order.creatorId),
                executorId: String(order.executorId),
                expectedKopecks: String(amountKopecks),
            },

            // чек (как у тебя)
            receipt: {
                customer: { phone: String(customer.phone || '').replace(/[^\d+]/g, '') },
                items: [{
                    description: `Гарантия по заказу #${orderId}`,
                    quantity: 1,
                    amount: { value: amountValue, currency: 'RUB' },
                    vat_code: 1,
                    payment_mode: 'full_payment',
                    payment_subject: 'service',
                }],
                tax_system_code: 2,
            },
        }, idempotenceKey);

        await order.update({
            yookassa_payment_id: payment.id,
            yookassa_payment_status: payment.status,
        });

        await req.logAction({
            req,
            actorUserId: userId,
            actorRole: "user",
            actionType: "payment_create",
            entityType: "payment",
            paymentId: payment.id,
            orderId: Number(orderId),
            meta: {
                provider: "yookassa",
                type: "guarantee",
                amount: amountValue,
                capture: false,
                status: payment.status,
                executorId: order.executorId,
            },
        });

        return res.json({
            success: true,
            paymentId: payment.id,
            status: payment.status,
            confirmationUrl: payment.confirmation?.confirmation_url,
        });

    } catch (e) {
        console.error('guarantee/create error:', e);
        return res.status(500).json({ success: false, error: e?.message || 'Internal server error' });
    }
});

router.post("/yookassa/webhook", async (req, res) => {
    const io = req.app.locals.io;

    if (!io) {
        console.warn("⚠️ io is not initialized yet");
    }

    try {
        const event = req.body;

        const allowed = [
            "payment.waiting_for_capture",
            "payment.succeeded",
            "payment.canceled",
            "refund.succeeded",
        ];

        if (!allowed.includes(event?.event)) {
            return res.sendStatus(200);
        }

        if (event.event === "refund.succeeded") {
            const incoming = event.object || {};

            const refundId = String(
                incoming.id || ""
            );

            const paymentId = String(
                incoming.payment_id || ""
            );

            if (!refundId || !paymentId) {
                throw new Error(
                    "Некорректное уведомление о возврате ЮKassa"
                );
            }

            /*
             * Подтверждаем возврат непосредственно
             * через API ЮKassa.
             */
            const verified = await yooKassa.getRefund(
                refundId
            );

            const amountKopecks = Math.round(
                Number(verified?.amount?.value) * 100
            );

            if (
                String(verified?.id) !== refundId ||
                String(verified?.payment_id) !== paymentId ||
                verified?.status !== "succeeded" ||
                verified?.amount?.currency !== "RUB" ||
                !Number.isSafeInteger(amountKopecks) ||
                amountKopecks <= 0
            ) {
                throw new Error(
                    "ЮKassa не подтвердила возврат"
                );
            }

            const result = await sendBusinessCashRefund({
                provider: "yookassa",
                paymentId,
                refundId,
                amountKopecks,
                fullRefund: false,

                occurredAt:
                    verified.created_at ||
                    new Date().toISOString(),
            });

            if (!result?.ok) {
                throw new Error(
                    "Не удалось передать возврат в BusinessCash"
                );
            }

            try {
                await req.logAction?.({
                    req,
                    actorUserId: null,
                    actorRole: "webhook",
                    actionType: "yookassa_refund_succeeded",
                    entityType: "payment",
                    paymentId,

                    severity: "info",

                    meta: {
                        refundId,
                        amountKopecks,
                    },
                });
            } catch (error) {
                console.error(
                    "Refund audit log error:",
                    error
                );
            }

            return res.sendStatus(200);
        }

        let payment = event.object;
        let meta = payment?.metadata || {};
        let paymentStatus = payment?.status;
        const eventName = event.event;

// Для операций, изменяющих баланс или Premium,
// проверяем фактический статус через ЮKassa.
        if (
            eventName === "payment.succeeded" &&
            ["premium", "debt"].includes(meta.type)
        ) {
            if (!payment?.id) {
                throw new Error("Отсутствует paymentId");
            }

            const verified = await yooKassa.getPayment(
                payment.id
            );

            if (
                String(verified?.id) !== String(payment.id) ||
                verified?.status !== "succeeded" ||
                verified?.amount?.currency !== "RUB" ||
                verified?.metadata?.type !== meta.type
            ) {
                throw new Error(
                    "Не удалось подтвердить платёж ЮKassa"
                );
            }

            payment = verified;
            meta = verified.metadata || {};
            paymentStatus = verified.status;
        }

        if (
            meta.type === "premium" &&
            eventName === "payment.canceled" &&
            payment?.id
        ) {
            const verified =
                await yooKassa.getPayment(payment.id);

            if (
                String(verified?.id) !== String(payment.id) ||
                verified?.metadata?.type !== "premium"
            ) {
                throw new Error(
                    "Premium payment identity mismatch"
                );
            }

            const {
                settleYooPremiumIntent,
            } = require("../services/premiumWebhookIntentService");

            await settleYooPremiumIntent(verified);
        }

        /*
 * Передаём подтверждённую
 * выручку CargoCamp в BusinessCash.
 *
 * guarantee и bind_card
 * сюда специально не входят.
 */
        if (
            eventName ===
            "payment.succeeded"
        ) {
            let businessCashKind =
                null;

            if (
                meta.type ===
                "premium"
            ) {
                businessCashKind =
                    "premium";
            }

            if (
                meta.type === "debt" &&
                !meta.debtIntentId
            ) {
                businessCashKind =
                    "debt";
            }

            if (businessCashKind) {
                const amountKopecks =
                    Math.round(
                        Number(
                            payment
                                ?.amount
                                ?.value ||
                            0
                        ) *
                        100
                    );

                void sendBusinessCashPayment({
                    provider:
                        "yookassa",

                    paymentId:
                    payment.id,

                    kind:
                    businessCashKind,

                    amountKopecks,

                    userId:
                        meta.userId ||
                        null,

                    orderId:
                        meta.orderId ||
                        null,

                    occurredAt:
                        payment
                            .captured_at ||
                        payment
                            .created_at ||
                        new Date()
                            .toISOString(),
                });
            }
        }

        await req.logAction?.({
            req,
            actorUserId: null,
            actorRole: "webhook",
            actionType: `yookassa_${eventName}`,
            entityType: "payment",
            paymentId: payment.id,
            orderId: meta.orderId ? Number(meta.orderId) : null,
            severity: eventName === "payment.canceled" ? "warn" : "info",
            meta: {
                type: meta.type,
                status: paymentStatus,
                amount: payment.amount?.value,
                currency: payment.amount?.currency,
            },
        });

        /**
         * 1) Premium
         * ВАЖНО: активируем только при payment.succeeded.
         */
        if (meta.type === "premium") {
            if (eventName !== "payment.succeeded") {
                return res.sendStatus(200);
            }

            if (meta.premiumIntentId) {
                const {
                    settleYooPremiumIntent,
                } = require("../services/premiumWebhookIntentService");

                await settleYooPremiumIntent(payment);
            }

            const result = await applyConfirmedPayment({
                provider: "yookassa",
                paymentId: payment.id,
                userId: meta.userId,
                purpose: "premium",
                duration: meta.duration,
                amountKopecks: Math.round(
                    Number(payment.amount.value) * 100
                ),
            });

            if (
                meta.bindCard === "1" &&
                payment.payment_method?.saved === true &&
                payment.payment_method?.type === "bank_card" &&
                payment.payment_method?.id
            ) {
                const method = payment.payment_method;

                const bindingUser = await User.findByPk(
                    Number(meta.userId)
                );

                if (
                    bindingUser &&
                    !bindingUser.yookassa_payment_method_id
                ) {
                    await bindingUser.update({
                        yookassa_payment_method_id: method.id,
                        yookassa_payment_method_saved_at: new Date(),
                        cardLastFour: method.card?.last4 || null,
                        cardType: method.card?.card_type || null,
                    });

                    await req.logAction?.({
                        req,
                        actorUserId: Number(meta.userId),
                        actorRole: "webhook",
                        actionType: "card_bound",
                        entityType: "user",
                        entityId: Number(meta.userId),
                        paymentId: payment.id,
                        severity: "info",
                        meta: {
                            provider: "yookassa",
                            source: "premium_payment",
                            cardLastFour:
                                method.card?.last4 || null,
                        },
                    });
                }
            }

            if (!result.duplicate) {
                await req.logAction?.({
                    req,
                    actorUserId: Number(meta.userId),
                    actorRole: "webhook",
                    actionType: "premium_activated",
                    entityType: "user",
                    entityId: Number(meta.userId),
                    paymentId: payment.id,
                    severity: "info",
                    meta: {
                        provider: "yookassa",
                        duration: meta.duration,
                        subscriptionExpiresAt:
                        result.subscriptionExpiresAt,
                    },
                });
            }

            return res.sendStatus(200);
        }

        /**
         * 2) Debt / Commission
         * ВАЖНО:
         * - payment.succeeded => уменьшаем долг
         * - payment.canceled  => долг НЕ трогаем
         */
        if (meta.type === "debt") {
            const userId = Number(meta.userId);
            const orderId = meta.orderId ? Number(meta.orderId) : null;

            const user = await User.findByPk(userId);
            if (!user) {
                return res.sendStatus(200);
            }

            if (eventName === "payment.canceled") {

                if (meta.debtIntentId) {
                    await reconcileDebtPayment({
                        intentId: meta.debtIntentId,
                        userId,
                    });
                }

                notifyPaymentProblem({
                    provider: "YooKassa",
                    type: "debt",

                    title: "⚠️ YooKassa отменила платёж задолженности",

                    userId,
                    orderId,

                    message: [
                        `Payment ID: ${payment.id}`,
                        `Статус: ${paymentStatus}`,
                        `Сумма: ${payment.amount?.value || "—"} ₽`,
                        payment.cancellation_details
                            ? `Причина: ${JSON.stringify(payment.cancellation_details)}`
                            : null,
                    ]
                        .filter(Boolean)
                        .join("\n"),
                });

                await req.logAction?.({
                    req,
                    actorUserId: userId,
                    actorRole: "webhook",
                    actionType: "debt_payment_canceled",
                    entityType: "payment",
                    paymentId: payment.id,
                    orderId,
                    severity: "warn",
                    meta: {
                        provider: "yookassa",
                        currentDebt: Number(user.debt || 0),
                        amount: payment.amount?.value,
                        reason: payment.cancellation_details || null,
                    },
                });

                return res.sendStatus(200);
            }

            if (eventName !== "payment.succeeded") {
                return res.sendStatus(200);
            }

            const amountKopecks = Math.round(
                Number(payment.amount.value) * 100
            );

            if (
                meta.debtIntentId &&
                meta.autoAttemptId
            ) {
                throw new Error(
                    "Конфликт назначения платежа"
                );
            }

            const result = meta.debtIntentId
                ? await settleConfirmedDebtPayment({
                    provider: "yookassa",
                    paymentId: payment.id,
                    userId,
                    amountKopecks,
                    intentId: meta.debtIntentId,
                })
                : await applyConfirmedPayment({
                    provider: "yookassa",
                    paymentId: payment.id,
                    userId,
                    purpose: "debt",
                    amountKopecks,
                    commissionAttemptId:
                        meta.autoAttemptId || null,
                });

            if (!result.duplicate) {
                await req.logAction?.({
                    req,
                    actorUserId: userId,
                    actorRole: "webhook",
                    actionType: "debt_payment_succeeded",
                    entityType: "payment",
                    paymentId: payment.id,
                    orderId,
                    severity: "info",
                    meta: {
                        provider: "yookassa",
                        appliedKopecks:
                        result.appliedKopecks,
                        newDebt: result.debtKopecks,
                    },
                });
            }

            return res.sendStatus(200);
        }

        /**
         * 3) Bind Card
         * Сохраняем карту только при payment.succeeded
         * и только если payment_method.saved === true.
         */
        if (meta.type === "bind_card") {
            if (eventName !== "payment.succeeded") {
                return res.sendStatus(200);
            }

            const userId = Number(meta.userId);

            const user = await User.findByPk(userId);
            if (!user) {
                return res.sendStatus(200);
            }

            const pm = payment.payment_method;
            const pmId = pm?.id || null;
            const isSaved = pm?.saved === true;

            const last4 = pm?.card?.last4 || null;
            const cardType = pm?.card?.card_type || null;

            if (!pmId || !isSaved) {
                console.warn("bind_card: payment_method is not saved", {
                    paymentId: payment?.id,
                    pmId,
                    saved: pm?.saved,
                    status: payment?.status,
                });

                return res.sendStatus(200);
            }

            await user.update({
                yookassa_payment_method_id: pmId,
                yookassa_payment_method_saved_at: new Date(),
                cardLastFour: last4,
                cardType,
            });

            await req.logAction?.({
                req,
                actorUserId: userId,
                actorRole: "webhook",
                actionType: "card_bound",
                entityType: "user",
                paymentId: payment.id,
                severity: "info",
                meta: {
                    provider: "yookassa",
                    paymentMethodId: pmId,
                    cardLastFour: last4,
                    cardType,
                },
            });

            return res.sendStatus(200);
        }

        /**
         * 4) Promotion
         * ВАЖНО: активируем продвижение только при payment.succeeded.
         */
        if (meta.type === "order_promotion") {
            if (eventName !== "payment.succeeded") {
                return res.sendStatus(200);
            }

            const orderId = Number(meta.orderId);

            if (
                !Number.isSafeInteger(orderId) ||
                orderId <= 0 ||
                !payment?.id
            ) {
                throw new Error(
                    "Некорректный платёж продвижения ЮKassa"
                );
            }

            const order = await Order.findByPk(orderId);

            if (!order) {
                throw new Error(
                    "Заказ оплаченного продвижения не найден"
                );
            }

            // Подтверждаем платёж непосредственно через ЮKassa.
            const verified = await yooKassa.getPayment(
                payment.id
            );

            verifyYooPromotion(verified, order);

            if (String(verified.id) !== String(payment.id)) {
                throw new Error(
                    "PaymentId ЮKassa не совпадает"
                );
            }

            const amountKopecks = Math.round(
                Number(verified.amount.value) * 100
            );

            const result = await applyVerifiedPromotion({
                provider: "yookassa",
                paymentId: verified.id,
                orderId,
                amountKopecks,
            });

            if (result.duplicate) {
                return res.sendStatus(200);
            }

            await publishPaidOrder({
                db,
                io,
                orderId,
            });

            void sendBusinessCashPayment({
                provider: "yookassa",
                paymentId: verified.id,
                kind: "promotion",
                amountKopecks,
                userId: order.creatorId,
                orderId,
                occurredAt:
                    verified.captured_at ||
                    verified.created_at ||
                    new Date().toISOString(),
            });

            if (result.sendPush) {
                try {
                    await sendOrderPush({
                        db,
                        io,
                        orderId,
                        radiusKm: 50,
                        limit: 10,
                        logAction:
                            req.logAction ||
                            req.app?.locals?.logAction ||
                            null,
                    });
                } catch (error) {
                    console.error(
                        "Promotion push error:",
                        error
                    );
                }
            }

            return res.sendStatus(200);
        }

        /**
         * 5) Guarantee
         */
        if (meta.type === "guarantee") {
            const orderId = Number(meta.orderId);

            const order = await Order.findByPk(orderId);
            if (!order) {
                return res.sendStatus(200);
            }

            if (
                order.yookassa_payment_id &&
                order.yookassa_payment_id !== payment.id
            ) {
                return res.sendStatus(200);
            }

            if (eventName === "payment.waiting_for_capture") {
                await order.update({
                    dealStatus: "funds_held",
                    yookassa_payment_status: paymentStatus,
                    funds_held_at: new Date(),
                });

                io?.to(`user_${order.executorId}`).emit("guaranteeHeld", {
                    orderId: order.id,
                    message:
                        "Заказ оплачен по гарантии. Деньги заморожены ✅ Можно приступать.",
                });

                return res.sendStatus(200);
            }

            if (eventName === "payment.canceled") {
                await order.update({
                    dealStatus: "payment_failed",
                    yookassa_payment_status: paymentStatus,
                    payment_failed_at: new Date(),
                });

                return res.sendStatus(200);
            }

            if (eventName === "payment.succeeded") {
                await order.update({
                    dealStatus: "captured",
                    yookassa_payment_status: paymentStatus,
                    captured_at: new Date(),
                });

                return res.sendStatus(200);
            }

            return res.sendStatus(200);
        }

        return res.sendStatus(200);

    } catch (e) {
        console.error(
            "YooKassa webhook error:",
            e?.code || e?.name || "Error"
        );

        // Ошибка уже зарегистрирована.
        // HTTP-монитор не должен отправлять
        // второе уведомление о том же сбое.
        res.locals.cargoCampErrorReported = true;

        void notifySystemError({
            module: "payments.yookassa",
            phase: "webhook",
            severity: "high",
            error: e,
            req,
        });

        // Сохраняем существующую логику
        // повторной доставки вебхуков ЮKassa.
        const paymentType =
            req.body?.object?.metadata?.type;

        if (
            req.body?.event === "refund.succeeded" ||
            [
                "premium",
                "debt",
                "order_promotion",
            ].includes(paymentType)
        ) {
            return res.sendStatus(500);
        }

        return res.sendStatus(200);
    }
});


router.get("/card/bind/status", authenticateToken, async (req, res) => {
    try {
        const userId = req.user.id;
        const { paymentId } = req.query;

        if (!paymentId) {
            return res.status(400).json({
                success: false,
                error: "paymentId обязателен",
            });
        }

        const user = await User.findByPk(userId);
        if (!user) {
            return res.status(404).json({
                success: false,
                error: "Пользователь не найден",
            });
        }

        const payment = await yooKassa.getPayment(paymentId);
        const meta = payment?.metadata || {};

        if (meta.type !== "bind_card" || Number(meta.userId) !== Number(userId)) {
            return res.status(403).json({
                success: false,
                error: "Нет доступа к этому платежу",
            });
        }

        const pm = payment.payment_method;
        const pmId = pm?.id || null;
        const isSaved = pm?.saved === true;

        if (payment.status === "succeeded" && pmId && isSaved) {
            await user.update({
                yookassa_payment_method_id: pmId,
                yookassa_payment_method_saved_at: new Date(),
                cardLastFour: pm?.card?.last4 || null,
                cardType: pm?.card?.card_type || null,
            });

            return res.json({
                success: true,
                bound: true,
                status: payment.status,
                cardLastFour: pm?.card?.last4 || null,
                cardType: pm?.card?.card_type || null,
            });
        }

        return res.json({
            success: true,
            bound: false,
            status: payment.status,
            saved: pm?.saved === true,
        });
    } catch (e) {
        console.error("card/bind/status error:", e);
        return res.status(500).json({
            success: false,
            error: e?.message || "Internal error",
        });
    }
});

router.get(
    "/promotion/status",
    authenticateToken,
    async (req, res) => {
        try {
            const userId = Number(req.user.id);
            const orderId = Number(req.query.orderId);

            if (
                !Number.isSafeInteger(orderId) ||
                orderId <= 0
            ) {
                return res.status(400).json({
                    success: false,
                    error: "Некорректный номер заказа",
                });
            }

            const order = await Order.findByPk(orderId);

            if (!order) {
                return res.status(404).json({
                    success: false,
                    error: "Заказ не найден",
                });
            }

            if (Number(order.creatorId) !== userId) {
                return res.status(403).json({
                    success: false,
                    error: "Нет доступа",
                });
            }

            const result =
                await reconcilePromotionPayment({
                    orderId,
                });

            if (result.newlyApplied) {
                const io = req.app.locals.io;

                await publishPaidOrder({
                    db,
                    io,
                    orderId,
                });

                void sendBusinessCashPayment({
                    provider: result.provider,
                    paymentId: result.paymentId,
                    kind: "promotion",
                    amountKopecks:
                    result.amountKopecks,

                    userId:
                    result.userId,

                    orderId,
                    occurredAt:
                        result.occurredAt ||
                        new Date().toISOString(),
                }).catch((error) => {
                    console.error(
                        "BusinessCash promotion sync error:",
                        error
                    );
                });

                if (result.sendPush) {
                    try {
                        await sendOrderPush({
                            db,
                            io,
                            orderId,
                            radiusKm: 50,
                            limit: 10,

                            logAction:
                                req.logAction ||
                                req.app?.locals?.logAction ||
                                null,
                        });
                    } catch (error) {
                        console.error(
                            "Promotion push error:",
                            error
                        );
                    }
                }
            }

            return res.json({
                success: true,
                provider: result.provider,
                status: result.status,
                needsReview:
                    result.needsReview === true,
            });
        } catch (error) {
            console.error(
                "Promotion reconciliation error:",
                error
            );

            return res.status(
                error.httpStatus || 502
            ).json({
                success: false,
                error:
                    "Не удалось подтвердить оплату. " +
                    "Новая операция списания не создавалась.",
            });
        }
    }
);

module.exports = router;