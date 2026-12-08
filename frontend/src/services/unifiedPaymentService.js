import axiosInstance from "../utils/axiosInstance";
import { Capacitor } from "@capacitor/core";

export function createUnifiedPaymentService(api) {
    const base = "/tbank-payments";
    const methods = "/payment-cards";

    function unwrap(response) {
        return response?.data ?? response;
    }

    return {
        async getCapabilities() {
            return unwrap(
                await api.get(`${methods}/capabilities`)
            );
        },

        async getSavedAccounts() {
            return unwrap(
                await api.get(`${methods}/sbp/accounts`)
            );
        },

        async removeSavedAccount(paymentMethodId) {
            return unwrap(
                await api.delete(
                    `${methods}/sbp/accounts/` +
                    encodeURIComponent(paymentMethodId)
                )
            );
        },

        async getBanks({
            platform = "web",
            binding = false,
        } = {}) {
            return unwrap(
                await api.get(
                    `${base}/sbp/banks?platform=` +
                    encodeURIComponent(platform) +
                    `&binding=${binding ? "1" : "0"}`
                )
            );
        },

        async preparePromotionRetry(orderId) {
            return unwrap(
                await api.post(
                    "/payments/order/promotion/retry/prepare",
                    { orderId }
                )
            );
        },

        async createPayment({
            purpose,
            ...payload
        }) {
            const routes = {
                premium: "/premium/create",
                debt: "/debt/intent/create",
                promotion: "/order/promotion/create",
            };

            if (!Object.hasOwn(routes, purpose)) {
                throw new Error(
                    "Неизвестный тип платежа"
                );
            }

            return unwrap(
                await api.post(
                    base + routes[purpose],
                    payload
                )
            );
        },

        async cancelPremiumPayment(intentId) {
            return unwrap(
                await api.post(
                    "/payments/premium/intent/" +
                    encodeURIComponent(intentId) +
                    "/cancel",
                    {}
                )
            );
        },

        async getSbpLink({
            purpose,
            ...payload
        }) {
            const routes = {
                premium: "/premium/sbp-link",
                debt: "/debt/sbp-link",
                promotion:
                    "/order/promotion/sbp-link",
            };

            if (!Object.hasOwn(routes, purpose)) {
                throw new Error(
                    "Неизвестный тип платежа"
                );
            }

            return unwrap(
                await api.post(
                    base + routes[purpose],
                    payload
                )
            );
        },

        async getAutoCommission() {
            return unwrap(
                await api.get(
                    `${methods}/sbp/auto-commission`
                )
            );
        },

        async setAutoCommission({
            enabled,
            paymentMethodId = null,
            agreementConfirmed = false,
        }) {
            return unwrap(
                await api.post(
                    `${methods}/sbp/auto-commission`,
                    {
                        enabled,
                        paymentMethodId,
                        agreementConfirmed,
                    }
                )
            );
        },
    };
}


export async function prepareUnifiedPayment({
    paymentService,
    purpose,
    selection,
    payload = {},
    prepareFallbackPayload,
}) {
    const {
        platform = Capacitor.getPlatform(),
        provider,
        confirmFallback,
        ...paymentSelection
    } = selection;

    if (provider && provider !== "tbank") {
        throw new Error(
            "Недоступный платёжный провайдер"
        );
    }

    let result =
        await paymentService.createPayment({
            purpose,
            ...payload,
            platform,
            ...paymentSelection,
        });

    const terminalFailure = [
        "REJECTED",
        "CANCELED",
        "AUTH_FAIL",
        "DEADLINE_EXPIRED",
    ].includes(result?.status);

    const savedCardFailed =
        paymentSelection.paymentMode === "saved_card" &&
        result?.provider === "tbank" &&
        result?.paidBySavedCard === true &&
        result?.paid !== true &&
        result?.paymentProcessing === false &&
        Boolean(result?.paymentId) &&
        (
            purpose === "debt"
                ? result.paymentStatus === "failed"
                : terminalFailure
        );

    if (savedCardFailed) {
        // Не создаём новый банковский платёж, пока
        // пользователь не выбрал альтернативную оплату.
        const accepted =
            typeof confirmFallback === "function" &&
            await confirmFallback(result);

        if (!accepted) {
            return result;
        }

        let fallbackPayload = { ...payload };
        let fallbackReady = true;

        if (purpose === "promotion") {
            const previousPaymentId = result.paymentId;

            const retry =
                await paymentService.preparePromotionRetry(
                    payload.orderId
                );

            fallbackReady =
                retry?.success === true &&
                retry?.ready === true &&
                retry?.restarted === true &&
                String(retry.previousPaymentId) ===
                    String(previousPaymentId);
        }

        if (purpose === "premium") {
            fallbackReady =
                typeof prepareFallbackPayload === "function" &&
                result.requestKey === payload.requestKey;

            if (fallbackReady) {
                fallbackPayload =
                    await prepareFallbackPayload(result);
            }
        }

        if (fallbackReady) {
            result = await paymentService.createPayment({
                purpose,
                ...fallbackPayload,
                platform,
                paymentMode: "redirect",
                agreementConfirmed: false,
                nspkBankId: null,
                savedPaymentMethodId: null,
            });
        }
    }

    if (
        result?.success === false &&
        result?.paymentProcessing === false &&
        result?.paymentId
    ) {
        return result;
    }

    if (result?.success === false) {
        const error = new Error(
            result.error ||
            "Не удалось создать платёж"
        );

        error.paymentRejected = true;

        throw error;
    }

    if (!result.requiresSbpLink) {
        return result;
    }

    if (result.paid === true) {
        return result;
    }

    const identifiers =
        purpose === "promotion"
            ? {
                orderId:
                    result.promotionOrderId ||
                    payload.orderId,
            }
            : {
                intentId:
                    result.intentId ||
                    result.id,
            };

    const link =
        await paymentService.getSbpLink({
            purpose,
            platform,
            ...identifiers,
        });

    if (
        link?.success === false ||
        !link?.paymentUrl
    ) {
        throw new Error(
            link?.error ||
            "Не удалось получить банковскую ссылку"
        );
    }

    return {
        ...result,
        confirmationUrl: link.paymentUrl,
        paymentUrl: link.paymentUrl,
        bankName: link.bankName,
    };
}


export const unifiedPaymentService =
    createUnifiedPaymentService(axiosInstance);
