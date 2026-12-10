export async function recoverPreviousPremiumPayment({
    payment,
    confirmReplacement,
    cancelPayment,
}) {
    // Только незавершённая ручная оплата Т-Банка.
    // Автосписания и авторизованные платежи не трогаем.
    if (
        !payment ||
        payment.provider !== "tbank" ||
        payment.paymentMode !== "redirect" ||
        payment.paid !== false ||
        payment.paymentProcessing !== true ||
        !["NEW", "FORM_SHOWED"].includes(payment.status) ||
        !payment.intentId ||
        !payment.requestKey
    ) {
        return null;
    }

    // Само сворачивание приложения не является отменой.
    if (!(await confirmReplacement())) {
        return null;
    }

    const result = await cancelPayment(payment.intentId);

    if (
        !result ||
        result.requestKey !== payment.requestKey ||
        String(result.intentId) !== String(payment.intentId)
    ) {
        throw new Error(
            "Не удалось подтвердить состояние предыдущей покупки"
        );
    }

    return result;
}
