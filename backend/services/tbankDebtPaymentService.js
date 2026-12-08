const {
    buildPaymentReturnUrl,
} = require("./paymentReturnUrl");

"use strict";

const { matchesTbankReconciledAmount } = require("./tbankReconciledAmount");



const { User } = require("../models");

const {
    hasTbankAutoPaymentCard,
    chargeCurrentAutoPaymentCard,
} = require("./tbankAutoPaymentCard");

const {
    requestTBank,
} = require("../config/tbankClient");

const {
    customerKey,
} = require("./tbankCardBindingService");

const {
    claimDebtPaymentIntent,
    recordDebtPaymentIntent,
    publicDebtPaymentIntent,
} = require("./debtPaymentIntentService");

const {
    settleConfirmedDebtPayment,
} = require("./debtPaymentSettlementService");

const FAILED_STATUSES = [
    "CANCELED",
    "REJECTED",
    "AUTH_FAIL",
    "DEADLINE_EXPIRED",
];

function fail(message, status = 409) {
    return Object.assign(new Error(message), {
        httpStatus: status,
    });
}

async function createTbankDebtPayment({
                                          userId,
                                          paymentMode,
                                          expectedAmountKopecks,
                                          request = null,
                                          platform = "web",
                                          returnPath,
                                      nspkBankId = null,
    savedPaymentMethodId = null,
    expectedCardSelection = null,
    agreementConfirmed = false,
                                      }) {
    if (
        ["sbp", "sbp_bind", "saved_sbp"].includes(paymentMode) &&
        false
    ) {
        throw fail(
            "Оплата через СБП пока недоступна",
            503
        );
    }

    if (
        paymentMode === "sbp_bind" &&
        (
            agreementConfirmed !== true
        )
    ) {
        throw fail(
            "Сохранение банковского счёта недоступно",
            409
        );
    }

    if (
        paymentMode === "saved_sbp" &&
        (
            false
        )
    ) {
        throw fail(
            "Оплата сохранённым счётом пока недоступна",
            503
        );
    }

    const intent =
        await claimDebtPaymentIntent({
            userId,
            provider: "tbank",
            paymentMode,
            expectedAmountKopecks,
            request,
            nspkBankId,
            savedPaymentMethodId,
            agreementConfirmed,
        });

    if (intent.noDebt) {
        return {
            success: true,
            noDebt: true,
        };
    }

    if (!intent.created) {
        return publicDebtPaymentIntent(intent);
    }

    let paymentId = null;

    try {
        const user = await User.findByPk(userId);

        if (!user) {
            throw fail(
                "Пользователь не найден",
                404
            );
        }

        const useSavedCard =
            paymentMode === "saved_card";

        const useSbp =
            ["sbp", "sbp_bind"].includes(paymentMode);

        const bindSbp =
            paymentMode === "sbp_bind";

        const useSavedSbp =
            paymentMode === "saved_sbp";

        if (
            useSavedCard && !hasTbankAutoPaymentCard(user, expectedCardSelection)
        ) {
            await recordDebtPaymentIntent({
                intentId: intent.id,
                userId,
                provider: "tbank",
                status: "failed",
            });

            throw fail(
                "Сохранённая карта недоступна"
            );
        }

        const frontendUrl = new URL(
            process.env.FRONTEND_URL
        );

        let successUrl = new URL(
            intent.orderId
                ? "/orders"
                : "/profile",
            frontendUrl
        );

        if (
            typeof returnPath === "string" &&
            returnPath.startsWith("/") &&
            !returnPath.startsWith("//")
        ) {
            const candidate = new URL(
                returnPath,
                frontendUrl
            );

            if (
                candidate.origin ===
                frontendUrl.origin
            ) {
                successUrl = candidate;
            }
        }

        successUrl.searchParams.delete(
            "resumeRequest"
        );

        successUrl.searchParams.set(
            "debtReturn",
            "1"
        );

        successUrl.searchParams.set(
            "provider",
            "tbank"
        );

        successUrl.searchParams.set(
            "debtIntentId",
            String(intent.id)
        );

        const failUrl = new URL(
            successUrl.toString()
        );

        failUrl.searchParams.set(
            "debtReturn",
            "0"
        );

        const description =
            "Оплата комиссии CargoCamp";

        const amount =
            intent.amountKopecks;

        if (bindSbp) {
            const {
                registerDebtSbpBinding,
            } = require("./tbankSbpBindingService");

            await registerDebtSbpBinding({
                userId: Number(userId),
                paymentIntentId: Number(intent.id),
                nspkBankId: intent.nspkBankId,
                agreementConfirmed,
            });
        }

        const payment =
            await requestTBank(
                "Init",
                {
                    Amount: amount,

                    OrderId:
                    intent.bankOrderId,

                    Description:
                    description,

                    ...(useSbp
                        ? {
                            Language: "ru",
                            PayType: "O",

                            ...(bindSbp
                                ? { Recurrent: "Y" }
                                : {}),
                        }
                        : {}),

                    ...(useSavedSbp
                        ? {
                            Language: "ru",
                            PayType: "O",
                            Recurrent: "Y",
                        }
                        : {}),

                    ...(useSavedCard
                        ? {
                            CustomerKey:
                                customerKey(
                                    user.id
                                ),


                            PayType: "O",
                        }
                        : {}),

                    SuccessURL:
                        ["ios", "android"].includes(platform)
                            ? buildPaymentReturnUrl({
                                platform,
                                target: successUrl.pathname,
                                params: successUrl.searchParams,
                            })
                            : successUrl.toString(),

                    FailURL:
                        ["ios", "android"].includes(platform)
                            ? buildPaymentReturnUrl({
                                platform,
                                target: failUrl.pathname,
                                params: failUrl.searchParams,
                            })
                            : failUrl.toString(),

                    NotificationURL:
                        `${process.env.BACKEND_URL}` +
                        "/api/tbank-payments/webhook",

                    DATA: {
                        ...(useSavedCard
                            ? { OperationInitiatorType: "2" }
                            : {}),
                        ...(bindSbp
                            ? { QR: true }
                            : useSavedSbp
                                ? { QR: "true" }
                                : {}),
                        type: "debt",
                        userId: String(userId),

                        debtIntentId:
                            String(intent.id),
                    },

                    Receipt: {
                        Taxation: "usn_income",

                        Phone: String(
                            user.phone || ""
                        ).replace(
                            /[^\d+]/g,
                            ""
                        ),

                        Items: [
                            {
                                Name:
                                description,

                                Price: amount,
                                Quantity: 1,
                                Amount: amount,

                                Tax: "none",

                                PaymentMethod:
                                    "full_payment",

                                PaymentObject:
                                    "service",
                            },
                        ],
                    },
                }
            );

        paymentId = String(
            payment?.PaymentId || ""
        );

        if (!paymentId) {
            throw new Error(
                "Т-Банк не вернул PaymentId"
            );
        }

        // Обязательно сохраняем PaymentId
        // до вызова Charge.

        const updated =
            await recordDebtPaymentIntent({
                intentId: intent.id,
                userId,
                provider: "tbank",
                paymentId,

                confirmationUrl:
                    (useSavedCard || useSbp || useSavedSbp)
                        ? null
                        : payment.PaymentURL ||
                        null,

                status: "pending",
            });

        if (bindSbp) {
            const {
                recordDebtSbpBindingIdentifiers,
            } = require("./tbankSbpBindingService");

            await recordDebtSbpBindingIdentifiers({
                userId: Number(userId),
                paymentIntentId: Number(intent.id),
                paymentId,
            });
        }

        if (!useSavedCard && !useSavedSbp) {
            return publicDebtPaymentIntent(
                updated
            );
        }

        if (
            updated.paymentStatus ===
            "succeeded"
        ) {
            return publicDebtPaymentIntent(
                updated
            );
        }

        let cardChargeError = null;

        try {
            if (useSavedSbp) {
                const {
                    chargeDebtSavedSbp,
                } = require("./tbankPremiumSavedSbpService");

                await chargeDebtSavedSbp({
                    userId: Number(userId),
                    paymentIntentId: Number(intent.id),
                    paymentId,
                });
            } else {
                await chargeCurrentAutoPaymentCard({
                    user,
                    paymentId,
                    requestTBank,
                });
            }
        } catch (error) {
            if (useSavedCard) {
                const {
                    recoverRejectedCardCharge,
                } = require("./tbankCardChargeRecoveryWithQueue");

                cardChargeError = await recoverRejectedCardCharge({
                    requestTBank,
                    paymentId,
                    orderId: intent.bankOrderId,
                    amountKopecks: amount,
                    error,
                });
            }

            // Не повторяем Charge.
            // Проверяем результат через GetState.

            console.error(
                "TBank debt Charge result unknown:",
                paymentId
            );
        }

        const verified =
            await requestTBank(
                "GetState",
                {
                    PaymentId: paymentId,
                }
            );

        if (
            String(verified.PaymentId) !==
            paymentId ||

            String(verified.OrderId) !==
            intent.bankOrderId ||

            !matchesTbankReconciledAmount(verified, amount) ||

            String(verified.TerminalKey) !==
            String(
                process.env.TBANK_TERMINAL_KEY
            )
        ) {
            throw new Error(
                "Не удалось подтвердить " +
                "параметры платежа Т-Банка"
            );
        }

        if (
            verified.Status === "CONFIRMED"
        ) {
            const result =
                await settleConfirmedDebtPayment({
                    provider: "tbank",
                    paymentId,
                    userId,

                    amountKopecks: amount,

                    intentId: intent.id,

                    bankOrderId:
                    intent.bankOrderId,
                });

            return {
                ...publicDebtPaymentIntent(
                    updated
                ),

                ...result,

                success: true,
                paid: true,
                paymentProcessing: false,
            };
        }

        const finalIntent =
            await recordDebtPaymentIntent({
                intentId: intent.id,
                userId,
                provider: "tbank",
                paymentId,

                status:
                    FAILED_STATUSES.includes(
                        verified.Status
                    )
                        ? "failed"
                        : "pending",
            });

        return {
            ...publicDebtPaymentIntent(finalIntent),
            ...(FAILED_STATUSES.includes(verified.Status) &&
                cardChargeError
                ? { cardChargeError }
                : {}),
        };

    } catch (error) {
        await recordDebtPaymentIntent({
            intentId: intent.id,
            userId,
            provider: "tbank",

            paymentId: paymentId || null,

            status: "unknown",
        });

        throw error;
    }
}

module.exports = {
    createTbankDebtPayment,
};