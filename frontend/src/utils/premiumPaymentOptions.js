const PROVIDERS = new Set([
    "yookassa",
    "tbank",
]);

const DURATIONS = new Set([
    "7d",
    "30d",
]);

const PAYMENT_MODES = new Set([
    "saved_card",
    "redirect",
    "redirect_bind",
    "sbp",
    "sbp_bind",
    "saved_sbp",
]);

export function validatePremiumPayment({
    duration,
    provider,
    paymentMode,
    agreementConfirmed,
} = {}) {
    if (!DURATIONS.has(duration)) {
        return "Неверная длительность Premium";
    }

    if (
        !PROVIDERS.has(provider) ||
        !PAYMENT_MODES.has(paymentMode)
    ) {
        return "Неверный способ оплаты";
    }

    if (
        ["redirect_bind", "sbp_bind"].includes(paymentMode) &&
        agreementConfirmed !== true
    ) {
        return "Подтвердите согласие с условиями";
    }

    if (
        ["sbp", "sbp_bind", "saved_sbp"]
            .includes(paymentMode) &&
        provider !== "tbank"
    ) {
        return "Недоступный способ оплаты";
    }

    return null;
}

export function getPremiumAvailableCards(cards) {
    if (!Array.isArray(cards)) {
        return [];
    }

    return cards.filter(
        card => PROVIDERS.has(card?.id)
    );
}

export function getPremiumPaymentEndpoint(provider) {
    if (provider === "tbank") {
        return "/api/tbank-payments/premium/create";
    }

    if (provider === "yookassa") {
        return "/api/payments/premium/create";
    }

    throw new Error("Неизвестный платёжный провайдер");
}
