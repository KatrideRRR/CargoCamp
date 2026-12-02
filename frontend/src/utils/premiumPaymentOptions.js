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

    // Временно сохраняем ограничение,
    // пока не реализована серверная привязка
    // карты Т-Банка при покупке Premium.
    if (
        provider === "tbank" &&
        paymentMode === "redirect_bind"
    ) {
        return "Этот способ оплаты пока недоступен";
    }

    if (
        paymentMode === "redirect_bind" &&
        agreementConfirmed !== true
    ) {
        return "Подтвердите согласие с условиями";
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
