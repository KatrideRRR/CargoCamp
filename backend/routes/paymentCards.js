const express = require("express");
const router = express.Router();

const {
    hasTbankAutoPaymentCard,
    getAutoPaymentCardSelectionKey,
} = require("../services/tbankAutoPaymentCard");

const authenticateToken =
    require("../middlewares/userAuth");

const { User } = require("../models");

const {
    listSavedCards,
    selectAutoPaymentCard,
    removeSavedCard,
} = require("../services/tbankSavedCardService");

function validPaymentMethodId(value) {
    return (
        typeof value === "string" ||
        (
            typeof value === "number" &&
            Number.isSafeInteger(value)
        )
    ) &&
        /^[1-9]\d{0,19}$/.test(String(value)) &&
        BigInt(value) <= 18446744073709551615n;
}

const {
    createTBankCardBinding,
    reconcileTBankCardBinding,
    getPaymentNotificationEmail,
    savePaymentNotificationEmail,
} = require("../services/tbankCardBindingService");

// Привязка карты Т-Банка
router.post(
    "/tbank/bind/create",
    authenticateToken,
    async (req, res) => {
        try {
            const result =
                await createTBankCardBinding(
                    req.user.id,
                    req.body
                );

            return res.json(result);
        } catch (error) {
            console.error(
                "TBank card binding:",
                error?.name || "Error"
            );

            return res.status(error.httpStatus || 503).json({
                success: false,
                error: error.httpStatus
                    ? error.message
                    : "Не удалось начать привязку карты",
            });
        }
    }
);


// Проверка результата последней привязки Т-Банка
router.post(
    "/tbank/bind/reconcile",
    authenticateToken,
    async (req, res) => {
        try {
            const result =
                await reconcileTBankCardBinding(
                    req.user.id
                );

            return res.json(result);
        } catch (error) {
            console.warn(
                "TBank binding reconciliation:",
                {
                    name: error.name,
                }
            );

            return res.status(503).json({
                success: false,
                error:
                    "Не удалось проверить результат привязки",
            });
        }
    }
);

// Email для уведомлений без повторной привязки карты.
router.post(
    "/tbank/notification-email",
    authenticateToken,
    async (req, res) => {
        res.setHeader("Cache-Control", "no-store");

        try {
            return res.json(
                await savePaymentNotificationEmail(
                    req.user.id,
                    req.body || {}
                )
            );
        } catch (error) {
            return res.status(error.httpStatus || 503).json({
                success: false,
                error: error.httpStatus
                    ? error.message
                    : "Не удалось сохранить email",
            });
        }
    }
);

// Управление сохранёнными картами Т-Банка.

router.get(
    "/tbank/cards",
    authenticateToken,
    async (req, res) => {
        res.setHeader("Cache-Control", "no-store");

        try {
            const cards = await listSavedCards(
                req.user.id
            );

            const notificationEmail =
                await getPaymentNotificationEmail(req.user.id);

            return res.json({
                success: true,
                cards,
                notificationEmail,
            });
        } catch (error) {
            return res.status(
                error.httpStatus || 503
            ).json({
                success: false,
                error: "Не удалось загрузить сохранённые карты",
            });
        }
    }
);

router.post(
    "/tbank/unbind",
    authenticateToken,
    async (req, res) => {
        res.setHeader("Cache-Control", "no-store");

        try {
            const paymentMethodId =
                req.body?.paymentMethodId;

            if (
                paymentMethodId !== undefined &&
                !validPaymentMethodId(paymentMethodId)
            ) {
                return res.status(400).json({
                    success: false,
                    error: "Некорректная карта",
                });
            }

            const result = await removeSavedCard({
                userId: req.user.id,
                paymentMethodId,
            });

            if (!result.success) {
                return res.status(503).json(result);
            }

            return res.json(result);
        } catch (error) {
            return res.status(
                error.httpStatus || 503
            ).json({
                success: false,
                error: error.httpStatus
                    ? error.message
                    : "Не удалось удалить карту",
            });
        }
    }
);

router.post(
    "/auto-provider",
    authenticateToken,
    async (req, res) => {
        res.setHeader("Cache-Control", "no-store");

        try {
            const provider = req.body?.provider;
            const methodId = req.body?.paymentMethodId;

            if (
                !["none", "tbank"].includes(provider) ||
                (
                    provider === "tbank" &&
                    methodId !== undefined &&
                    !validPaymentMethodId(methodId)
                )
            ) {
                return res.status(400).json({
                    success: false,
                    error: "Некорректная настройка автосписания",
                });
            }

            const cards = await selectAutoPaymentCard({
                userId: req.user.id,

                paymentMethodId:
                    provider === "none"
                        ? null
                        : methodId,
            });

            return res.json({
                success: true,
                provider,
                cards,
            });
        } catch (error) {
            return res.status(
                error.httpStatus || 503
            ).json({
                success: false,
                error: error.httpStatus
                    ? error.message
                    : "Не удалось сохранить выбор карты",
            });
        }
    }
);

router.get(
    "/sbp/accounts",
    authenticateToken,
    async (req, res) => {
        res.setHeader("Cache-Control", "no-store");

        try {
            const {
                listSavedSbpAccounts,
            } = require(
                "../services/tbankSbpAccountManagementService"
            );

            const accounts =
                await listSavedSbpAccounts({ userId: req.user.id });

            return res.json({
                success: true,
                accounts,
            });

        } catch {
            return res.status(503).json({
                success: false,
                error: "Не удалось получить банковские счета",
            });
        }
    }
);

router.delete(
    "/sbp/accounts/:paymentMethodId",
    authenticateToken,
    async (req, res) => {
        res.setHeader("Cache-Control", "no-store");

        try {
            const {
                revokeSavedSbpAccount,
            } = require(
                "../services/tbankSbpAccountManagementService"
            );

            const result = await revokeSavedSbpAccount({
                userId: req.user.id,
                paymentMethodId: req.params.paymentMethodId,
            });

            return res.json({
                success: true,
                ...result,
            });

        } catch (error) {
            return res.status(
                error.httpStatus || 503
            ).json({
                success: false,
                error: "Не удалось удалить банковский счёт",
            });
        }
    }
);


router.get(
    "/sbp/auto-commission",
    authenticateToken,
    async (req, res) => {
        res.setHeader("Cache-Control", "no-store");

        try {
            const {
                getSbpCommissionConsent,
            } = require(
                "../services/tbankSbpCommissionConsentService"
            );

            const result =
                await getSbpCommissionConsent(req.user.id);

            return res.json({
                success: true,
                ...result,
            });
        } catch {
            return res.status(503).json({
                success: false,
                error: "Не удалось получить настройки автосписания",
            });
        }
    }
);

router.post(
    "/sbp/auto-commission",
    authenticateToken,
    async (req, res) => {
        res.setHeader("Cache-Control", "no-store");

        try {
            const {
                setSbpCommissionConsent,
            } = require(
                "../services/tbankSbpCommissionConsentService"
            );

            const result =
                await setSbpCommissionConsent({
                    userId: req.user.id,
                    paymentMethodId:
                        req.body?.paymentMethodId,
                    enabled: req.body?.enabled,
                    agreementConfirmed:
                        req.body?.agreementConfirmed,
                });

            return res.json({
                success: true,
                ...result,
            });

        } catch (error) {
            return res.status(
                error.httpStatus || 503
            ).json({
                success: false,
                error: error.httpStatus
                    ? error.message
                    : "Не удалось сохранить настройки",
            });
        }
    }
);


router.get(
    "/capabilities",
    authenticateToken,
    async (req, res) => {
        res.setHeader("Cache-Control", "no-store");

        try {
            const user = await User.findByPk(req.user.id);

            if (!user) {
                return res.sendStatus(404);
            }

            const {
                getPaymentCapabilities,
            } = require("../services/paymentCapabilitiesService");

            return res.json({
                success: true,
                ...getPaymentCapabilities(),

                autoPaymentCard: hasTbankAutoPaymentCard(user)
                    ? {
                        mask: user.tbankCardMask || null,
                        selectionKey:
                            getAutoPaymentCardSelectionKey(user),
                    }
                    : null,
            });
        } catch (error) {
            return res.status(503).json({
                success: false,
                error: "Не удалось получить настройки оплаты",
            });
        }
    }
);

module.exports = router;