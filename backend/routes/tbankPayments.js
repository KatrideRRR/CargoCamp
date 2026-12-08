const {
    buildPaymentReturnUrl,
} = require("../services/paymentReturnUrl");

const { matchesTbankReconciledAmount } = require("../services/tbankReconciledAmount");

const express = require("express");
const router = express.Router();

router.post(
    [
        "/premium/create",
        "/debt/create",
        "/debt/intent/create",
        "/order/promotion/create",
    ],
    (req, res, next) => {
        const mode = req.body?.paymentMode || "redirect";

        if (!["saved_card", "redirect"].includes(mode)) {
            return res.status(400).json({
                success: false,
                error: "Используйте универсальную оплату через Т-Банк",
            });
        }

        return next();
    }
);
const { Order, User } = require("../models");

const {
    hasTbankAutoPaymentCard,
    chargeCurrentAutoPaymentCard,
} = require("../services/tbankAutoPaymentCard");
const {
    applyConfirmedPayment,
} = require("../services/paymentReceiptService");
const {
    settleConfirmedDebtPayment,
} = require("../services/debtPaymentSettlementService");
const {
    createTbankDebtPayment,
} = require("../services/tbankDebtPaymentService");
const {
    reconcileDebtPayment,
} = require("../services/debtPaymentReconciliationService");
const db = require("../models");
const authenticateToken = require("../middlewares/userAuth");
const { requestTBank, verifyNotificationToken } = require("../config/tbankClient");
const {
    processTBankCardNotification,
    customerKey,
} = require("../services/tbankCardBindingService");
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
const {
    verifyTBankPromotion,
    applyVerifiedPromotion,
} = require("../services/promotionPaymentService");
const {
    claimPromotionPaymentIntent,
    recordPromotionPaymentIntent,
    existingPromotionPaymentResponse,
} = require("../services/promotionPaymentIntentService");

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

function cleanPhone(phone) {
    return String(phone || "").replace(/[^\d+]/g, "");
}

function rubToKopecks(value) {
    return Math.round(Number(value || 0) * 100);
}

function kopecksToRubString(kopecks) {
    return (Number(kopecks || 0) / 100).toFixed(2);
}

function buildTBankOrderId(type, id, extra = null) {
    return extra
        ? `${type}_${id}_${extra}_${Date.now()}`
        : `${type}_${id}_${Date.now()}`;
}

function parseTBankOrderId(orderId) {
    const parts = String(orderId || "").split("_");

    return {
        type: parts[0] || null,
        id: parts[1] ? Number(parts[1]) : null,
        extra: parts[2] || null,
    };
}

function buildReceipt({ user, amountKopecks, description }) {
    return {
        Taxation: "usn_income",
        Phone: cleanPhone(user.phone),
        Items: [
            {
                Name: description,
                Price: amountKopecks,
                Quantity: 1,
                Amount: amountKopecks,
                Tax: "none",
                PaymentMethod: "full_payment",
                PaymentObject: "service",
            },
        ],
    };
}

// Список банков для оплаты через СБП.
router.get("/sbp/banks", authenticateToken, async (req, res) => {
    try {
        const platform = String(
            req.query.platform || "web"
        ).toLowerCase();

        if (!["ios", "android", "web"].includes(platform)) {
            return res.status(400).json({
                success: false,
                error: "Неизвестная платформа",
            });
        }

        const binding = req.query.binding === "1";

        const {
            getSbpBanks,
        } = require("../services/tbankSbpService");

        const banks = await getSbpBanks({
            platform,
            binding,
        });

        return res.json({
            success: true,
            banks,
        });

    } catch (error) {
        console.error(
            "TBank SBP bank list error:",
            error?.name || "Error"
        );

        return res.status(502).json({
            success: false,
            error: "Не удалось получить список банков",
        });
    }
});

// Получение ссылки СБП для существующей покупки Premium.
router.post("/premium/sbp-link", authenticateToken, async (req, res) => {
    try {
        const userId = Number(req.user.id);

        const {
            intentId,
            platform = "web",
            nspkBankId,
        } = req.body || {};

        if (
            !Number.isSafeInteger(Number(intentId)) ||
            Number(intentId) <= 0 ||
            !["ios", "android", "web"].includes(platform)
        ) {
            return res.status(400).json({
                success: false,
                error: "Некорректные параметры оплаты",
            });
        }

        const {
            getPremiumIntent,
        } = require("../services/premiumPaymentReconciliationService");

        const {
            verifyPremiumPayment,
        } = require("../services/premiumPaymentVerification");

        const {
            resolveSbpBank,
            getSbpPaymentLink,
        } = require("../services/tbankSbpService");

        const intent = await getPremiumIntent({
            intentId: Number(intentId),
            userId,
        });

        if (
            intent.provider !== "tbank" ||
            !["sbp", "sbp_bind"]
                .includes(intent.payment_mode) ||
            intent.payment_status !== "pending" ||
            !intent.provider_payment_id
        ) {
            return res.status(409).json({
                success: false,
                error: "Эта операция недоступна для оплаты через СБП",
            });
        }

        if (
            typeof intent.nspk_bank_id !== "string" ||
            !/^\d{12}$/.test(intent.nspk_bank_id) ||
            (
                nspkBankId != null &&
                nspkBankId !== intent.nspk_bank_id
            )
        ) {
            return res.status(409).json({
                success: false,
                error: "Выбранный банк не соответствует покупке",
            });
        }

        const bindingRequested =
            intent.payment_mode === "sbp_bind";

        if (
            bindingRequested &&
            (
                Number(intent.agreement_confirmed) !== 1
            )
        ) {
            return res.status(409).json({
                success: false,
                error: "Сохранение банковского счёта недоступно",
            });
        }

        const paymentId = String(
            intent.provider_payment_id
        );

        const payment = await requestTBank(
            "GetState",
            { PaymentId: paymentId }
        );

        verifyPremiumPayment({
            intent,
            payment,
            terminalKey: process.env.TBANK_TERMINAL_KEY,
        });

        if (!["NEW", "FORM_SHOWED"].includes(payment.Status)) {
            return res.status(409).json({
                success: false,
                error: "Сначала необходимо проверить состояние платежа",
                status: payment.Status,
            });
        }

        const bank = await resolveSbpBank({
            platform,
            nspkBankId: intent.nspk_bank_id,
            binding: bindingRequested,
        });

        const result = await getSbpPaymentLink({
            paymentId,
            bankId: bank?.bankId,
        });

        if (bindingRequested) {
            const {
                recordPremiumSbpBindingIdentifiers,
            } = require("../services/tbankSbpBindingService");

            const binding =
                await recordPremiumSbpBindingIdentifiers({
                    userId,
                    paymentIntentId: Number(intent.id),
                    paymentId,
                    requestKey: result.requestKey || null,
                });

            if (binding.status !== "pending") {
                return res.status(409).json({
                    success: false,
                    error: "Привязка счёта недоступна",
                });
            }
        }

        return res.json({
            success: true,
            provider: "tbank",
            paymentMethod: "sbp",
            bindingRequested,
            intentId: Number(intent.id),
            paymentId,
            paymentUrl: result.paymentUrl,
            bankName: bank?.name || null,
            nspkBankId: bank?.nspkBankId || null,
        });

    } catch (error) {
        console.error(
            "TBank Premium SBP link error:",
            error?.name || "Error"
        );

        return res.status(error.httpStatus || 502).json({
            success: false,
            error: "Не удалось подготовить оплату через СБП",
        });
    }
});

router.post("/premium/create", authenticateToken, async (req, res) => {
    let intent = null;
    let guard = null;
    let bankRequestStarted = false;

    try {
        const userId = req.user.id;
        const {
            duration,
            paymentMode = "redirect",
            agreementConfirmed = false,
            requestKey,
            nspkBankId = null,
            savedPaymentMethodId = null,
            expectedCardSelection = null,
        } = req.body || {};

        if (![
            "redirect",
            "saved_card",
            "redirect_bind",
            "sbp",
            "sbp_bind",
            "saved_sbp",
        ].includes(paymentMode)) {
            return res.status(400).json({
                success: false,
                error: "Неверный способ оплаты",
            });
        }

        if (
            ["redirect_bind", "sbp_bind"]
                .includes(paymentMode) &&
            agreementConfirmed !== true
        ) {
            return res.status(400).json({
                success: false,
                error: "Подтвердите согласие с условиями сохранения платёжного средства",
            });
        }

        if (
            ["sbp", "sbp_bind"].includes(paymentMode) &&
            (
                typeof nspkBankId !== "string" ||
                !/^\d{12}$/.test(nspkBankId)
            )
        ) {
            return res.status(400).json({
                success: false,
                error: "Выберите банк для оплаты через СБП",
            });
        }

        if (
            paymentMode === "sbp_bind" &&
            false
        ) {
            return res.status(503).json({
                success: false,
                error: "Сохранение банковского счёта пока недоступно",
            });
        }

        if (paymentMode === "saved_sbp") {

            if (
                !["string", "number"]
                    .includes(typeof savedPaymentMethodId) ||
                !/^[1-9][0-9]{0,15}(?![\\s\\S])/
                    .test(String(savedPaymentMethodId)) ||
                !Number.isSafeInteger(
                    Number(savedPaymentMethodId)
                )
            ) {
                return res.status(400).json({
                    success: false,
                    error: "Выберите сохранённый банковский счёт",
                });
            }
        }

        const prices = {
            "7d": 2500,
            "30d": 9000,
        };

        const amountRub = prices[duration];

        if (!["7d", "30d"].includes(duration) || !amountRub) {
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

        if (
            paymentMode === "saved_card" &&
            !hasTbankAutoPaymentCard(user, expectedCardSelection)
        ) {
            return res.status(409).json({
                success: false,
                error: "Карта для оплаты изменилась. Откройте оплату заново или обновите приложение.",
            });
        }

        const addDays = duration === "7d" ? 7 : 30;
        const amountKopecks = rubToKopecks(amountRub);
        guard = require("../services/premiumPaymentGuard");

        const purchase = await guard.beginPremiumPurchase({
            userId,
            provider: "tbank",
            duration,
            paymentMode,
            agreementConfirmed,
            requestKey,
            nspkBankId,
            savedPaymentMethodId,
        });

        if (!purchase.created) {
            return res.json(purchase.response);
        }

        intent = purchase.intent;

        const orderId = intent.provider_order_id;

        const sbpBindingService =
            paymentMode === "sbp_bind"
                ? require("../services/tbankSbpBindingService")
                : null;

        if (sbpBindingService) {
            await sbpBindingService.registerPremiumSbpBinding({
                userId,
                paymentIntentId: Number(intent.id),
                nspkBankId: intent.nspk_bank_id,
                agreementConfirmed,
            });
        }

        const bindingGeneration =
            paymentMode === "redirect_bind"
                ? await require("../services/tbankBindingGenerationService")
                    .nextBindingGeneration(userId)
                : null;

        const description = `Premium ${duration} для пользователя #${userId}`;

        bankRequestStarted = true;

        const payment = await requestTBank("Init", {
            Amount: amountKopecks,
            OrderId: orderId,
            Description: description,
            Language: "ru",
            PayType: "O",
            ...(["sbp_bind", "saved_sbp"]
                .includes(paymentMode)
                ? { Recurrent: "Y" }
                : {}),
            ...(paymentMode === "saved_card"
                ? {
                    CustomerKey: customerKey(user.id),
                    PayType: "O",
                }
                : {}),
            ...(paymentMode === "redirect_bind"
                ? require("../services/tbankPremiumBindingValidation")
                    .getPremiumBindingInitFields(userId)
                : {}),
            SuccessURL: buildPaymentReturnUrl({
                platform: req.body?.platform,
                target: "/profile",
                params: {
                    premiumReturn: "1",
                    provider: "tbank",
                },
            }),
            FailURL: buildPaymentReturnUrl({
                platform: req.body?.platform,
                target: "/profile",
                params: {
                    premiumReturn: "0",
                    provider: "tbank",
                },
            }),
            NotificationURL: `${process.env.BACKEND_URL}/api/tbank-payments/webhook`,
            DATA: {
                ...(paymentMode === "saved_card"
                    ? { OperationInitiatorType: "2" }
                    : {}),
                type: "premium",
                userId: String(userId),
                duration,
                ...(paymentMode === "sbp_bind"
                    ? { QR: true }
                    : {}),
                ...(paymentMode === "saved_sbp"
                    ? { QR: "true" }
                    : {}),
            },
            Receipt: buildReceipt({
                user,
                amountKopecks,
                description: `Подписка Premium (${addDays} дней)`,
            }),
        });

        intent = await guard.recordPremiumPurchase({
            intent,
            paymentId: String(payment.PaymentId || ""),
            confirmationUrl:
                ["saved_card", "sbp", "sbp_bind", "saved_sbp"]
                    .includes(paymentMode)
                    ? null
                    : payment.PaymentURL,
            providerStatus: payment.Status,
        });

        if (sbpBindingService) {
            await sbpBindingService.recordPremiumSbpBindingIdentifiers({
                userId,
                paymentIntentId: Number(intent.id),
                paymentId: String(payment.PaymentId),
            });
        }

        if (paymentMode === "redirect_bind") {
            if (!payment.PaymentId || !payment.PaymentURL) {
                throw new Error(
                    "Т-Банк не вернул данные оплаты с привязкой"
                );
            }

            const {
                registerPremiumBinding,
            } = require("../services/tbankPremiumBindingService");

            await registerPremiumBinding({
                userId,
                paymentId: String(payment.PaymentId),
                orderId,
                amountKopecks,
                bindingGeneration,
            });
        }

        await req.logAction?.({
            req,
            actorUserId: userId,
            actorRole: "user",
            actionType: "payment_create",
            entityType: "payment",
            paymentId: String(payment.PaymentId),
            severity: "info",
            meta: {
                provider: "tbank",
                type: "premium",
                duration,
                paymentMode,
                bindingRequested:
                    ["redirect_bind", "sbp_bind"]
                        .includes(paymentMode),
                amount: kopecksToRubString(amountKopecks),
                status: payment.Status,
                tbankOrderId: orderId,
            },
        });

        if (paymentMode === "saved_sbp") {
            const paymentId = String(
                payment.PaymentId || ""
            );

            const {
                chargePremiumSavedSbp,
            } = require(
                "../services/tbankPremiumSavedSbpService"
            );

            // Любой неопределённый результат ChargeQr
            // требует проверки GetState.
            // Повторное списание не выполняем.
            try {
                await chargePremiumSavedSbp({
                    userId: Number(userId),
                    paymentIntentId: Number(intent.id),
                    paymentId,
                });
            } catch {
                await guard.markPurchaseUnknown(intent);
            }

            try {
                const verified = await requestTBank(
                    "GetState",
                    { PaymentId: paymentId }
                );

                const result =
                    await guard.settleVerifiedPremiumPayment({
                        intent,
                        payment: verified,
                    });

                return res.json({
                    ...result,
                    paidBySavedSbp: true,
                    confirmationUrl: null,
                    requiresSbpLink: false,
                });

            } catch {
                await guard.markPurchaseUnknown(intent);

                return res.json({
                    success: true,
                    provider: "tbank",
                    intentId: Number(intent.id),
                    requestKey: intent.request_key,
                    paymentId,
                    paymentMode: "saved_sbp",
                    paidBySavedSbp: true,
                    paymentProcessing: true,
                    paid: false,
                    confirmationUrl: null,
                    requiresSbpLink: false,
                    status: "UNKNOWN",
                });
            }
        }

        if (paymentMode === "saved_card") {
            const paymentId = String(
                payment.PaymentId || ""
            );

            if (!paymentId) {
                throw new Error(
                    "Т-Банк не вернул PaymentId"
                );
            }

            let cardChargeError = null;

            try {
                await chargeCurrentAutoPaymentCard({
                    user,
                    paymentId,
                    requestTBank,
                });
            } catch (chargeError) {
                const {
                    recoverRejectedCardCharge,
                } = require("../services/tbankCardChargeRecoveryWithQueue");

                cardChargeError = await recoverRejectedCardCharge({
                    requestTBank,
                    paymentId,
                    orderId,
                    amountKopecks,
                    error: chargeError,
                });

                console.error(
                    "TBank Premium charge result unknown:",
                    {
                        paymentId,
                        code:
                            chargeError?.code ||
                            chargeError?.name ||
                            "Error",
                    }
                );
            }

            let verified;

            try {
                verified = await requestTBank(
                    "GetState",
                    {
                        PaymentId: paymentId,
                    }
                );
            } catch (verificationError) {
                await guard.markPurchaseUnknown(intent);

                return res.json({
                    success: true,
                    provider: "tbank",
                    paymentId,
                    paidBySavedCard: true,
                    paymentProcessing: true,
                    paid: false,
                    status: "UNKNOWN",
                });
            }

            if (
                String(verified.PaymentId) !== paymentId ||
                String(verified.OrderId) !== orderId ||
                !matchesTbankReconciledAmount(verified, amountKopecks) ||
                String(verified.TerminalKey) !==
                String(process.env.TBANK_TERMINAL_KEY)
            ) {
                throw new Error(
                    "Не удалось подтвердить параметры платежа"
                );
            }

            const result =
                await guard.settleVerifiedPremiumPayment({
                    intent,
                    payment: verified,
                });

            return res.json({
                ...result,
                ...(result.paid !== true &&
                    result.paymentProcessing === false &&
                    cardChargeError
                    ? { cardChargeError }
                    : {}),
            });
        }

        return res.json({
            success: true,
            provider: "tbank",
            intentId: Number(intent.id),
            requestKey: intent.request_key,
            paymentId: String(payment.PaymentId),
            orderId,
            paymentMode,
            nspkBankId:
                ["sbp", "sbp_bind"].includes(paymentMode)
                    ? intent.nspk_bank_id
                    : null,
            confirmationUrl:
                ["sbp", "sbp_bind"].includes(paymentMode)
                    ? null
                    : payment.PaymentURL,
            requiresSbpLink:
                ["sbp", "sbp_bind"].includes(paymentMode),
            status: payment.Status,
        });
    } catch (e) {
        if (intent && guard) {
            try {
                if (bankRequestStarted) {
                    await guard.markPurchaseUnknown(intent);
                } else {
                    const {
                        failPremiumBeforeBankRequest,
                    } = require(
                        "../services/premiumPaymentIntentService"
                    );

                    await failPremiumBeforeBankRequest({
                        intentId: Number(intent.id),
                        userId: Number(intent.user_id),
                    });
                }
            } catch (recoveryError) {
                console.error(
                    "Premium failure recovery error:",
                    recoveryError?.name || "Error"
                );
            }
        }

        if (e.httpStatus) {
            return res.status(e.httpStatus).json({
                success: false,
                error: e.message,
            });
        }

        console.error("tbank premium/create error:", e?.name);

        notifyPaymentProblem({
            provider: "T-Bank",
            type: "webhook",

            title: "🚨 Ошибка обработки платежа премиума",

            message: [
                `Ошибка: ${e?.message || "Unknown error"}`,
                req.body?.PaymentId
                    ? `Payment ID: ${req.body.PaymentId}`
                    : null,
                req.body?.OrderId
                    ? `Order ID: ${req.body.OrderId}`
                    : null,
                req.body?.Status
                    ? `Статус: ${req.body.Status}`
                    : null,
            ]
                .filter(Boolean)
                .join("\n"),
        });

        return res.status(500).json({
            success: false,
            error: e?.message || "Internal server error",
        });
    }
});

router.post(
    "/debt/intent/create",
    authenticateToken,
    async (req, res) => {
        try {
            if (
                ["sbp", "sbp_bind", "saved_sbp"]
                    .includes(req.body?.paymentMode) &&
                false
            ) {
                return res.status(503).json({
                    success: false,
                    error: "Оплата через СБП пока недоступна",
                });
            }

            const result =
                await createTbankDebtPayment({
                    expectedCardSelection:
                        req.body?.expectedCardSelection ?? null,
                    userId: req.user.id,

                    paymentMode:
                    req.body?.paymentMode,

                    expectedAmountKopecks:
                    req.body
                        ?.expectedAmountKopecks,

                    nspkBankId:
                        req.body?.nspkBankId ?? null,

                    savedPaymentMethodId:
                        req.body?.savedPaymentMethodId ?? null,

                    agreementConfirmed:
                        req.body?.agreementConfirmed ?? false,

                    request:
                        req.body?.request || null,

                    platform:
                    req.body?.platform || "web",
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
                "TBank debt intent error:",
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

router.post(
    "/debt/sbp-link",
    authenticateToken,
    async (req, res) => {
        res.setHeader("Cache-Control", "no-store");

        try {
            const {
                createDebtSbpLink,
            } = require(
                "../services/tbankDebtSbpLinkService"
            );

            const result =
                await createDebtSbpLink({
                    userId: req.user.id,
                    intentId: req.body?.intentId,
                    platform:
                        req.body?.platform || "web",
                });

            return res.json(result);

        } catch (error) {
            return res.status(
                error.httpStatus || 502
            ).json({
                success: false,
                error: error.httpStatus
                    ? error.message
                    : "Не удалось получить ссылку СБП",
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

            const paymentMode =
                req.body?.paymentMode ||
                "redirect";

            if (
                ![
                    "saved_card",
                    "redirect",
                ].includes(paymentMode)
            ) {
                return res.status(400).json({
                    success: false,
                    error:
                        "Неверный способ оплаты",
                });
            }

            const result =
                await createTbankDebtPayment({
                    expectedCardSelection:
                        req.body?.expectedCardSelection ?? null,
                    userId,
                    paymentMode,

                    expectedAmountKopecks:
                        Number(
                            user.debt || 0
                        ),

                    platform:
                    req.body?.platform || "web",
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
                "Legacy TBank debt payment:",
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

router.post("/order/promotion/create", authenticateToken, async (req, res) => {
    try {
        const userId = req.user.id;
        const {
            orderId,
            paymentMode = "redirect",
            nspkBankId = null,
            savedPaymentMethodId = null,
            expectedCardSelection = null,
        } = req.body || {};

        if (!["redirect", "saved_card", "sbp", "saved_sbp"].includes(paymentMode)) {
            return res.status(400).json({
                success: false,
                error: "Недоступный способ оплаты",
            });
        }

        const useSavedCard = paymentMode === "saved_card";
        const useSbp = paymentMode === "sbp";
        const useSavedSbp =
            paymentMode === "saved_sbp";

        if (
            useSavedSbp &&
            (
                false
            )
        ) {
            return res.status(503).json({
                success: false,
                error: "Оплата сохранённым счётом недоступна",
            });
        }

        if (
            useSbp &&
            false
        ) {
            return res.status(503).json({
                success: false,
                error: "Оплата через СБП пока недоступна",
            });
        }

        if (!orderId) {
            return res.status(400).json({
                success: false,
                error: "orderId обязателен",
            });
        }

        const user = await User.findByPk(userId);
        if (!user) {
            return res.status(404).json({
                success: false,
                error: "Пользователь не найден",
            });
        }

        if (
            useSavedCard &&
            !hasTbankAutoPaymentCard(user, expectedCardSelection)
        ) {
            return res.status(400).json({
                success: false,
                error: "Карта для оплаты изменилась. Откройте оплату заново или обновите приложение.",
            });
        }

        const order = await Order.findByPk(orderId);
        if (!order) {
            return res.status(404).json({
                success: false,
                error: "Заказ не найден",
            });
        }

        if (order.creatorId !== userId) {
            return res.status(403).json({
                success: false,
                error: "Нет доступа к этому заказу",
            });
        }

        if (order.status !== "pending_payment") {
            return res.status(400).json({
                success: false,
                error: "Этот заказ не требует оплаты продвижения",
            });
        }

        const intent = await claimPromotionPaymentIntent({
            orderId: order.id,
            userId,
            provider: "tbank",
            mode: useSavedCard ? "saved" : paymentMode,
            nspkBankId,
            savedPaymentMethodId,
        });

        if (!intent.created) {
            const previous =
                existingPromotionPaymentResponse(intent);

            return res.status(previous.httpStatus)
                .json(previous.body);
        }

        const amountKopecks = intent.amountKopecks;

        const tbankOrderId = intent.bankOrderId;
        const description = `Продвижение заказа #${orderId}`;

        const payment = await requestTBank("Init", {
            Amount: amountKopecks,
            OrderId: tbankOrderId,
            Description: description,
            ...(useSavedCard ? {
                CustomerKey: customerKey(user.id),
                PayType: "O",
                Language: "ru",
            } : {}),
            ...(useSbp || useSavedSbp ? {
                    Language: "ru",
                    PayType: "O",
                    ...(useSavedSbp
                        ? { Recurrent: "Y" }
                        : {}),
                }
                : {}),
            SuccessURL: buildPaymentReturnUrl({
                platform: req.body?.platform,
                target: `/my-orders/${userId}`,
                params: {
                    promoReturn: "1",
                    orderId: String(orderId),
                    provider: "tbank",
                },
            }),
            FailURL: buildPaymentReturnUrl({
                platform: req.body?.platform,
                target: `/my-orders/${userId}`,
                params: {
                    promoReturn: "0",
                    orderId: String(orderId),
                    provider: "tbank",
                },
            }),
            NotificationURL: `${process.env.BACKEND_URL}/api/tbank-payments/webhook`,
            DATA: {
                ...(useSavedCard
                    ? { OperationInitiatorType: "2" }
                    : {}),
                ...(useSavedSbp
                    ? { QR: "true" }
                    : {}),
                type: "order_promotion",
                orderId: String(orderId),
                userId: String(userId),
            },
            Receipt: buildReceipt({
                user,
                amountKopecks,
                description,
            }),
        });

        await recordPromotionPaymentIntent({
            orderId: order.id,
            provider: "tbank",
            paymentId: String(payment.PaymentId || ""),
            confirmationUrl:
                (useSavedCard || useSbp || useSavedSbp) ? null : payment.PaymentURL || null,
            paymentStatus: payment.Status,
        });

        if (useSavedCard) {
            const paymentId = String(payment.PaymentId || "");
            let cardChargeError = null;

            try {
                const {
                    verifyBeforeTbankCharge,
                } = require(
                    "../services/tbankChargeVerificationService"
                );

                await verifyBeforeTbankCharge({
                    paymentId,
                    orderId: tbankOrderId,
                    amountKopecks,
                });

                await chargeCurrentAutoPaymentCard({
                    user,
                    paymentId,
                    requestTBank,
                });
            } catch (error) {
                const {
                    recoverRejectedCardCharge,
                } = require("../services/tbankCardChargeRecoveryWithQueue");

                cardChargeError = await recoverRejectedCardCharge({
                    requestTBank,
                    paymentId,
                    orderId: tbankOrderId,
                    amountKopecks,
                    error,
                });

                console.error(
                    "Promotion card charge requires reconciliation:",
                    error?.code || error?.name || "Error"
                );
            }

            let result = null;

            try {
                const {
                    reconcilePromotionPayment,
                } = require(
                    "../services/promotionPaymentReconciliationService"
                );

                result = await reconcilePromotionPayment({
                    orderId: Number(orderId),
                });
            } catch (error) {
                console.error(
                    "Promotion payment verification pending:",
                    error?.code || error?.name || "Error"
                );
            }

            if (result?.newlyApplied) {
                const io = req.app.locals.io;

                try {
                    await publishPaidOrder({
                        db,
                        io,
                        orderId: Number(orderId),
                    });

                    if (result.sendPush) {
                        await sendOrderPush({
                            db,
                            io,
                            orderId: Number(orderId),
                            radiusKm: 50,
                            limit: 10,
                            logAction:
                                req.logAction ||
                                req.app?.locals?.logAction ||
                                null,
                        });
                    }
                } catch (error) {
                    console.error(
                        "Promotion publication error:",
                        error?.name
                    );
                }

                void sendBusinessCashPayment({
                    provider: "tbank",
                    paymentId: result.paymentId,
                    kind: "promotion",
                    amountKopecks: result.amountKopecks,
                    userId: result.userId,
                    orderId: Number(orderId),
                    occurredAt:
                        result.occurredAt ||
                        new Date().toISOString(),
                }).catch(error => {
                    console.error(
                        "Promotion BusinessCash error:",
                        error?.name
                    );
                });
            }

            const paid = result?.status === "succeeded";

            const failed = [
                "REJECTED",
                "CANCELED",
                "AUTH_FAIL",
                "DEADLINE_EXPIRED",
            ].includes(result?.status);

            return res.json({
                success: true,
                provider: "tbank",
                paymentId,
                promotionOrderId: Number(orderId),
                paymentMode: "saved_card",
                paidBySavedCard: true,
                paid,
                paymentProcessing: !paid && !failed,
                ...(failed && cardChargeError
                    ? { cardChargeError }
                    : {}),
                status: result?.status || "UNKNOWN",
                confirmationUrl: null,
                requiresSbpLink: false,
            });
        }

        if (useSavedSbp) {
            const paymentId =
                String(payment.PaymentId || "");

            try {
                const {
                    chargePromotionSavedSbp,
                } = require(
                    "../services/tbankPromotionSavedSbpService"
                );

                await chargePromotionSavedSbp({
                    userId: Number(userId),
                    orderId: Number(orderId),
                    paymentId,
                });

            } catch (error) {
                console.error(
                    "Promotion SBP charge requires reconciliation:",
                    error?.code || error?.name || "Error"
                );
            }

            // Публикация заказа выполняется только
            // существующим механизмом подтверждения
            // банковского платежа.
            return res.json({
                success: true,
                provider: "tbank",
                paymentId,
                promotionOrderId: Number(orderId),
                paymentMode: "saved_sbp",
                paidBySavedSbp: true,
                paid: false,
                paymentProcessing: true,
                confirmationUrl: null,
                requiresSbpLink: false,
                status: "verification_required",
            });
        }

        await req.logAction?.({
            req,
            actorUserId: userId,
            actorRole: "user",
            actionType: "payment_create",
            entityType: "payment",
            paymentId: String(payment.PaymentId),
            orderId: Number(orderId),
            severity: "info",
            meta: {
                provider: "tbank",
                type: "order_promotion",
                amount: kopecksToRubString(amountKopecks),
                status: payment.Status,
                tbankOrderId,
            },
        });

        return res.json({
            success: true,
            provider: "tbank",
            paymentId: String(payment.PaymentId),
            orderId: tbankOrderId,
            confirmationUrl:
                (useSbp || useSavedSbp) ? null : payment.PaymentURL,

            paymentMode,
            nspkBankId: intent.nspkBankId || null,
            requiresSbpLink: useSbp,
            promotionOrderId: Number(orderId),
            status: payment.Status,
        });
    } catch (e) {
        console.error(
            "tbank order/promotion/create error:",
            e?.code || e?.name || "Error"
        );

        if (e.httpStatus) {
            return res.status(e.httpStatus).json({
                success: false,
                error: e.message,
            });
        }

        notifyPaymentProblem({
            provider: "T-Bank",
            type: "webhook",

            title: "🚨 Ошибка оплаты продвижения",

            message: [
                `Ошибка: ${e?.message || "Unknown error"}`,
                req.body?.PaymentId
                    ? `Payment ID: ${req.body.PaymentId}`
                    : null,
                req.body?.OrderId
                    ? `Order ID: ${req.body.OrderId}`
                    : null,
                req.body?.Status
                    ? `Статус: ${req.body.Status}`
                    : null,
            ]
                .filter(Boolean)
                .join("\n"),
        });

        return res.status(500).json({
            success: false,
            error: e?.message || "Internal server error",
        });
    }
});

router.post(
    "/order/promotion/sbp-link",
    authenticateToken,
    async (req, res) => {
        res.setHeader("Cache-Control", "no-store");

        try {
            const {
                createPromotionSbpLink,
            } = require(
                "../services/tbankPromotionSbpLinkService"
            );

            const result = await createPromotionSbpLink({
                userId: req.user.id,
                orderId: req.body?.orderId,
                platform: req.body?.platform || "web",
            });

            return res.json(result);
        } catch (error) {
            return res.status(
                error.httpStatus || 502
            ).json({
                success: false,
                error: error.httpStatus
                    ? error.message
                    : "Не удалось получить ссылку СБП",
            });
        }
    }
);

router.post("/webhook", async (req, res) => {
    const io = req.app.locals.io;

    try {
        const body = req.body || {};

        const isValid = verifyNotificationToken(body);


        if (!isValid) {
            // Не выводим недоверенные данные
            // входящего webhook в технические логи.
            console.warn(
                "TBank webhook signature verification failed"
            );

            // Единый мониторинг ошибок.
            // Повторы автоматически группируются.
            void notifySystemError({
                module: "payments.tbank",
                phase: "invalid_webhook_signature",
                severity: "high",
                error: {
                    name: "WebhookSecurityError",
                    code: "INVALID_SIGNATURE",
                },
            });

            // Сохраняем существующее поведение:
            // неправильная подпись не должна
            // вызывать бесконечные повторы банка.
            return res.status(200).send("OK");
        }


        // Уведомление о привязке карты.
// Подпись Т-Банка уже проверена выше.
        if (
            String(body.NotificationType || "") === "LINKCARD"
        ) {
            await processTBankCardNotification(body);

            return res.status(200).send("OK");
        }

        // Отдельное уведомление
        // о привязке банковского счёта СБП.
        if (
            (
                body.Status === "ACTIVE" ||
                body.Status === "INACTIVE"
            ) &&
            (
                Object.hasOwn(body, "AccountToken") ||
                Object.hasOwn(body, "RequestKey")
            )
        ) {
            if (
                body.Status === "ACTIVE" &&
                false
            ) {
                return res.status(503).send("ERROR");
            }

            const {
                processSbpAccountNotification,
            } = require(
                "../services/tbankSbpAccountNotificationService"
            );

            await processSbpAccountNotification(body);

            return res.status(200).send("OK");
        }

        const status = body.Status;
        const paymentId = String(body.PaymentId || "");
        const amountKopecks = Number(body.Amount || 0);

        /**
         * У тебя в callback сейчас НЕ приходит Data/DATA.
         * Поэтому основной источник type/userId/orderId — это OrderId.
         *
         * Примеры:
         * premium_1_7d_1777460981363
         * debt_1_1777460981363
         * promo_123_1777460981363
         */
// Вложенный DATA не участвует в расчёте
// подписи Т-Банка. Для определения пользователя
// используем подписанный OrderId.
        const parsed = parseTBankOrderId(body.OrderId);

        const type = parsed.type;
        const userId = Number(parsed.id);
        const orderId = Number(parsed.id);
        const duration = parsed.extra;

        const autoChargeMatch =
            /^auto([0-9]+)$/.exec(
                String(parsed.extra || "")
            );

        const commissionAttemptId =
            autoChargeMatch
                ? Number(autoChargeMatch[1])
                : null;

        const isDebtPaymentIntent =
            type === "debt" &&
            /^[a-f0-9]{32}$/i.test(
                String(parsed.extra || "")
            );

        await req.logAction?.({
            req,
            actorUserId: null,
            actorRole: "webhook",
            actionType: `tbank_${status}`,
            entityType: "payment",
            paymentId,
            orderId: type === "promo" || type === "order_promotion" ? orderId : null,
            severity: "info",
            meta: {
                provider: "tbank",
                type,
                status,
                amount: kopecksToRubString(amountKopecks),
                rawOrderId: body.OrderId,
                userId: type === "premium" || type === "debt" ? userId : null,
                duration: type === "premium" ? duration : null,
            },
        });

        /**
         * Т-Банк может прислать AUTHORIZED и CONFIRMED.
         * Для простых платежей финально обрабатываем только CONFIRMED.
         */

        const problemStatuses = new Set([
            "CANCELED",
            "REVERSED",
            "PARTIAL_REVERSED",
            "REJECTED",
        ]);

        if (
            type === "premium" &&
            ["CANCELED", "REJECTED", "AUTH_FAIL", "DEADLINE_EXPIRED"].includes(status)
        ) {
            const verified = await requestTBank(
                "GetState",
                { PaymentId: paymentId }
            );

            if (
                String(verified.PaymentId) !== paymentId ||
                String(verified.OrderId) !== String(body.OrderId)
            ) {
                throw new Error(
                    "Premium payment identity mismatch"
                );
            }

            const {
                settleTbankPremiumIntent,
            } = require("../services/premiumWebhookIntentService");

            await settleTbankPremiumIntent(verified);
        }

        if (problemStatuses.has(status)) {

            if (isDebtPaymentIntent) {
                const { QueryTypes } = require("sequelize");

                const intents = await db.sequelize.query(
                    `
        SELECT id, user_id
        FROM debt_payment_intents
        WHERE provider = 'tbank'
          AND provider_order_id = :bankOrderId
          AND provider_payment_id = :paymentId
          AND user_id = :userId
        LIMIT 1
        `,
                    {
                        replacements: {
                            bankOrderId: String(body.OrderId),
                            paymentId,
                            userId,
                        },
                        type: QueryTypes.SELECT,
                    }
                );

                if (intents.length === 1) {
                    await reconcileDebtPayment({
                        intentId: Number(intents[0].id),
                        userId,
                    });
                }
            }

            notifyPaymentProblem({
                provider: "T-Bank",
                type,

                title: "❌ Проблема с платежом T-Bank",

                userId:
                    type === "premium" ||
                    type === "debt"
                        ? userId
                        : null,

                orderId:
                    type === "promo" ||
                    type === "order_promotion" ||
                    type === "promotion"
                        ? orderId
                        : null,

                message: [
                    `Payment ID: ${paymentId || "—"}`,
                    `Order ID: ${body.OrderId || "—"}`,
                    `Статус: ${status}`,
                    `Сумма: ${kopecksToRubString(amountKopecks)} ₽`,
                ].join("\n"),
            });

            return res.status(200).send("OK");
        }

        if (
            status ===
            "REFUNDED"
        ) {
            /*
             * Не доверяем Amount как размеру
             * возврата.
             *
             * BusinessCash сам знает исходную
             * сумму этого paymentId и вернёт
             * весь оставшийся остаток.
             */
            void sendBusinessCashRefund({
                provider:
                    "tbank",

                paymentId,

                refundId:
                    `${paymentId}:REFUNDED`,

                fullRefund:
                    true,

                occurredAt:
                    new Date()
                        .toISOString(),
            });

            return res
                .status(200)
                .send("OK");
        }

        if (
            status ===
            "PARTIAL_REFUNDED"
        ) {
            /*
             * Пока не записываем сумму вслепую.
             * В уведомлении нам нужно достоверно
             * знать именно размер конкретного
             * частичного возврата.
             */
            console.warn(
                "⚠️ TBank PARTIAL_REFUNDED требует сверки суммы возврата",
                {
                    paymentId,
                    orderId:
                    body.OrderId,
                }
            );

            return res
                .status(200)
                .send("OK");
        }

        if (
            type === "premium" &&
            status === "AUTHORIZED"
        ) {
            const {
                processPremiumBindingNotification,
            } = require("../services/tbankPremiumBindingService");

            await processPremiumBindingNotification(body);

            return res.status(200).send("OK");
        }

        if (status !== "CONFIRMED") {
            return res.status(200).send("OK");
        }

// ====== Premium / Debt ======
        if (type === "premium" || type === "debt") {
            if (
                !Number.isSafeInteger(userId) ||
                userId <= 0 ||
                !paymentId ||
                !Number.isSafeInteger(amountKopecks) ||
                amountKopecks <= 0
            ) {
                throw new Error(
                    "Некорректные данные платежа Т-Банка"
                );
            }

            // Подпись webhook уже проверена выше.
            // Дополнительно сверяем платёж с API банка.
            const verified = await requestTBank(
                "GetState",
                {
                    PaymentId: paymentId,
                }
            );

            if (
                String(verified.PaymentId) !== paymentId ||
                String(verified.OrderId) !== String(body.OrderId) ||
                verified.Status !== "CONFIRMED" ||
                Number(verified.Amount) !== amountKopecks ||
                String(verified.TerminalKey) !==
                String(process.env.TBANK_TERMINAL_KEY)
            ) {
                throw new Error(
                    "Не удалось подтвердить платёж Т-Банка"
                );
            }

            if (type === "premium") {
                const {
                    settleTbankPremiumIntent,
                } = require("../services/premiumWebhookIntentService");

                const settled =
                    await settleTbankPremiumIntent(verified);

                if (settled) {
                    // Premium уже оплачен и активирован.
                    // Привязка является отдельной операцией.
                    if (
                        body.RequestKey != null
                    ) {
                        const {
                            processPremiumSbpRequestKey,
                        } = require(
                            "../services/tbankSbpPaymentNotificationService"
                        );

                        await processPremiumSbpRequestKey({
                            notification: body,
                            verifiedPayment: verified,
                        });
                    }

                    const {
                        processPremiumBindingNotification,
                    } = require("../services/tbankPremiumBindingService");

                    await processPremiumBindingNotification(body);

                    return res.status(200).send("OK");
                }
            }

            const result = isDebtPaymentIntent
                ? await settleConfirmedDebtPayment({
                    provider: "tbank",
                    paymentId,
                    userId,
                    amountKopecks,
                    bankOrderId: String(verified.OrderId),
                })
                : await applyConfirmedPayment({
                    provider: "tbank",
                    paymentId,
                    userId,
                    purpose: type,
                    duration:
                        type === "premium"
                            ? duration
                            : null,
                    amountKopecks,
                    commissionAttemptId:
                        type === "debt"
                            ? commissionAttemptId
                            : null,
                });

            /*
             * Выручку передаём только после:
             * 1. проверки подписи уведомления;
             * 2. подтверждения GetState;
             * 3. успешной транзакции учёта платежа.
             *
             * Повторную доставку разрешаем —
             * идемпотентность BusinessCash должна
             * обеспечиваться по provider + paymentId.
             */
            if (
                isDebtPaymentIntent &&
                body.RequestKey != null
            ) {
                const {
                    processDebtSbpRequestKey,
                } = require(
                    "../services/tbankDebtSbpPaymentNotificationService"
                );

                await processDebtSbpRequestKey({
                    notification: body,
                    verifiedPayment: verified,
                });
            }

            if (!isDebtPaymentIntent) {
                void sendBusinessCashPayment({
                    provider: "tbank",
                    paymentId,
                    kind: type,
                    amountKopecks,
                    userId,
                    orderId: null,
                    occurredAt: new Date().toISOString(),
                });
            }


            if (!result.duplicate) {
                await req.logAction?.({
                    req,
                    actorUserId: userId,
                    actorRole: "webhook",
                    actionType:
                        type === "premium"
                            ? "premium_activated"
                            : "debt_paid",
                    entityType:
                        type === "premium"
                            ? "user"
                            : "payment",
                    entityId:
                        type === "premium"
                            ? userId
                            : null,
                    paymentId,
                    severity: "info",
                    meta: {
                        provider: "tbank",
                        duration:
                            type === "premium"
                                ? duration
                                : null,
                        appliedKopecks:
                        result.appliedKopecks,
                        subscriptionExpiresAt:
                        result.subscriptionExpiresAt,
                    },
                });
            }

            if (type === "premium") {
                const {
                    processPremiumBindingNotification,
                } = require("../services/tbankPremiumBindingService");

                // Premium уже активирован через
                // идемпотентный журнал платежей.
                // Ошибка привязки не отменяет оплату.
                // При ошибке банк повторит webhook.
                await processPremiumBindingNotification(body);
            }

            return res.status(200).send("OK");
        }

        // ====== 3) Promotion ======
        if (
            type === "promo" ||
            type === "order_promotion" ||
            type === "promotion"
        ) {
            if (
                !Number.isSafeInteger(orderId) ||
                orderId <= 0 ||
                !paymentId
            ) {
                throw new Error(
                    "Некорректный платёж продвижения Т-Банка"
                );
            }

            const order = await Order.findByPk(orderId);

            if (!order) {
                throw new Error(
                    "Заказ оплаченного продвижения не найден"
                );
            }

            const verified = await requestTBank(
                "GetState",
                {
                    PaymentId: paymentId,
                }
            );

            verifyTBankPromotion(
                verified,
                order,
                paymentId,
                body.OrderId
            );

            const result = await applyVerifiedPromotion({
                provider: "tbank",
                paymentId,
                orderId,
                amountKopecks: Number(verified.Amount),
            });

            if (result.duplicate) {
                return res.status(200).send("OK");
            }

            await publishPaidOrder({
                db,
                io,
                orderId,
            });

            void sendBusinessCashPayment({
                provider: "tbank",
                paymentId,
                kind: "promotion",
                amountKopecks: Number(verified.Amount),
                userId: order.creatorId,
                orderId,
                occurredAt: new Date().toISOString(),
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
                        "TBank promotion push error:",
                        error
                    );
                }
            }

            try {
                await req.logAction?.({
                    req,
                    actorUserId: order.creatorId,
                    actorRole: "webhook",
                    actionType: "promotion_paid",
                    entityType: "order",
                    paymentId,
                    orderId,
                    severity: "info",
                    meta: {
                        provider: "tbank",
                        amountKopecks:
                            Number(verified.Amount),
                    },
                });
            } catch (error) {
                console.error(
                    "Promotion audit error:",
                    error
                );
            }

            return res.status(200).send("OK");
        }

        return res.status(200).send("OK");

    } catch (e) {
        console.error(
            "TBank webhook error:",
            e?.code || e?.name || "Error"
        );

        // Исключаем повторное уведомление
        // от общего HTTP-монитора.
        res.locals.cargoCampErrorReported = true;

        void notifySystemError({
            module: "payments.tbank",
            phase: "webhook",
            severity: "high",
            error: e,
            req,
        });

        // Сохраняем существующие правила
        // ответа Т-Банку при ошибке.
        const paymentType = parseTBankOrderId(
            req.body?.OrderId
        ).type;

        if (
            [
                "premium",
                "debt",
                "promo",
                "promotion",
                "order_promotion",
            ].includes(paymentType)
        ) {
            return res.status(500).send("ERROR");
        }

        if (
            req.body?.NotificationType === "LINKCARD" ||
            (
                (
                    req.body?.Status === "ACTIVE" ||
                    req.body?.Status === "INACTIVE"
                ) &&
                (
                    req.body?.AccountToken != null ||
                    req.body?.RequestKey != null
                )
            ) ||
            ["premium", "debt"].includes(
                parseTBankOrderId(
                    req.body?.OrderId
                ).type
            )
        ) {
            return res.status(500).send("ERROR");
        }

        return res.status(200).send("OK");
    }
});


// Public bank logos from the official NSPK directory.
router.get("/sbp/logo/:bankId", async (req, res) => {
    const bankId = String(req.params.bankId || "");

    if (!/^[0-9]{12}$/.test(bankId)) {
        return res.sendStatus(400);
    }

    try {
        const response = await fetch(
            `https://qr.nspk.ru/proxyapp/logo/bank${bankId}.png`,
            {
                signal: AbortSignal.timeout(8000),
                redirect: "error",
            }
        );

        if (!response.ok) {
            return res.sendStatus(404);
        }

        const contentType =
            response.headers.get("content-type") || "";

        if (!contentType.toLowerCase().startsWith("image/png")) {
            return res.sendStatus(502);
        }

        const limit = 512 * 1024;
        const reader = response.body.getReader();
        const chunks = [];
        let size = 0;

        try {
            while (true) {
                const { done, value } = await reader.read();

                if (done) break;

                size += value.byteLength;

                if (size > limit) {
                    await reader.cancel();
                    return res.sendStatus(502);
                }

                chunks.push(Buffer.from(value));
            }
        } finally {
            reader.releaseLock();
        }

        const image = Buffer.concat(chunks);

        if (
            image.length < 8 ||
            image.subarray(0, 8).toString("hex") !==
                "89504e470d0a1a0a"
        ) {
            return res.sendStatus(502);
        }

        res.setHeader("Content-Type", "image/png");
        res.setHeader("Cache-Control", "public, max-age=86400");
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");

        return res.send(image);
    } catch {
        return res.sendStatus(502);
    }
});

module.exports = router;
