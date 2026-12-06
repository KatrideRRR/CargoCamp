const express = require("express");
const router = express.Router();

const {
    hasTbankAutoPaymentCard,
} = require("../services/tbankAutoPaymentCard");

const authenticateToken =
    require("../middlewares/userAuth");

const { User, sequelize } =
    require("../models");

const { requestTBank } =
    require("../config/tbankClient");

const {
    createTBankCardBinding,
    reconcileTBankCardBinding,
    customerKey,
} = require("../services/tbankCardBindingService");

// Привязка карты Т-Банка
router.post(
    "/tbank/bind/create",
    authenticateToken,
    async (req, res) => {
        try {
            const result =
                await createTBankCardBinding(
                    req.user.id
                );

            return res.json(result);
        } catch (error) {
            console.error(
                "TBank card binding:",
                error
            );

            return res.status(503).json({
                success: false,
                error: "Не удалось начать привязку карты",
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

// Отвязка карты Т-Банка
router.post(
    "/tbank/unbind",
    authenticateToken,
    async (req, res) => {
        try {
            const user = await User.findByPk(
                req.user.id
            );

            if (!user) {
                return res.sendStatus(404);
            }

            const {
                nextBindingGeneration,
            } = require("../services/tbankBindingGenerationService");

            await nextBindingGeneration(user.id);

            // Немедленно отключаем дальнейшие
            // автоматические списания.
            if (
                user.autoCommissionProvider === "tbank"
            ) {
                await user.update({
                    autoCommissionProvider: "none",
                });
            }

            if (user.tbankCardId) {
                await requestTBank("RemoveCard", {
                    CustomerKey: customerKey(user.id),
                    CardId: user.tbankCardId,
                });
            }

            await sequelize.transaction(
                async (transaction) => {
                    await user.update(
                        {
                            tbankRebillId: null,
                            tbankCardId: null,
                            tbankCardMask: null,
                            tbankCardBoundAt: null,
                        },
                        { transaction }
                    );

                    // Старая незавершённая привязка
                    // не должна восстановить карту.
                    await sequelize.query(
                        `
                        UPDATE tbank_card_bind_attempts
                        SET confirmed = 1
                        WHERE user_id = :userId
                          AND confirmed = 0
                        `,
                        {
                            replacements: {
                                userId: user.id,
                            },
                            transaction,
                        }
                    );
                }
            );

            return res.json({
                success: true,
            });
        } catch (error) {
            console.error(
                "TBank card unbind:",
                error
            );

            return res.status(503).json({
                success: false,
                error:
                    "Автосписание отключено, но отвязку карты " +
                    "не удалось завершить. Повторите попытку.",
            });
        }
    }
);

// Выбор банка для автоматического списания
router.post(
    "/auto-provider",
    authenticateToken,
    async (req, res) => {
        try {
            const provider =
                String(req.body?.provider || "");

            if (
                !["none", "tbank"]
                    .includes(provider)
            ) {
                return res.status(400).json({
                    error: "Недопустимый провайдер",
                });
            }

            const user = await User.findByPk(
                req.user.id
            );

            if (!user) {
                return res.sendStatus(404);
            }


            if (
                provider === "tbank" &&
                (!user.tbankRebillId || !user.tbankCardId)
            ) {
                return res.status(409).json({
                    error: "Сначала привяжите карту Т-Банка",
                });
            }

            await user.update({
                autoCommissionProvider: provider,
            });

            return res.json({
                success: true,
                provider,
            });
        } catch (error) {
            console.error(
                "Auto commission provider:",
                error
            );

            return res.status(500).json({
                error: "Не удалось сохранить выбор банка",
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