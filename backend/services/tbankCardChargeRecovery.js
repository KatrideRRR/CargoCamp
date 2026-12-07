"use strict";

const DEFINITIVE_DECLINES = new Set([
    "10",
    "103",
    "116",
    "1008",
    "1012",
    "1013",
    "1014",
    "1019",
    "1033",
    "1051",
    "1054",
    "1057",
    "1058",
    "1061",
    "1062",
    "1065",
    "1078",
    "1088",
    "1092",
]);

function getCardChargeFailureMessage(error) {
    const code = String(error?.bankErrorCode || "");

    if (["103", "116", "1051"].includes(code)) {
        return "Недостаточно средств на выбранной карте";
    }

    if (["1033", "1054"].includes(code)) {
        return "Истёк срок действия выбранной карты";
    }

    if (["1013", "1019", "1061", "1065"].includes(code)) {
        return "Превышен лимит оплаты по карте";
    }

    if (["1014", "1057", "1058", "1078"].includes(code)) {
        return "Оплата с выбранной карты недоступна";
    }

    return "Не удалось списать оплату с выбранной карты";
}

async function recoverRejectedCardCharge({
    requestTBank,
    paymentId,
    orderId,
    amountKopecks,
    error,
    terminalKey = process.env.TBANK_TERMINAL_KEY,
}) {
    const message = getCardChargeFailureMessage(error);

    // При неопределённом результате Charge
    // не отменяем операцию автоматически.
    if (
        error?.name !== "TBankApiError" ||
        error.bankHttpStatus != null ||
        !DEFINITIVE_DECLINES.has(
            String(error.bankErrorCode)
        )
    ) {
        return message;
    }

    if (
        !terminalKey ||
        !paymentId ||
        !orderId ||
        !Number.isSafeInteger(amountKopecks) ||
        amountKopecks <= 0
    ) {
        return message;
    }

    try {
        const state = await requestTBank(
            "GetState",
            { PaymentId: String(paymentId) }
        );

        if (
            state?.Success !== true ||
            String(state.PaymentId) !== String(paymentId) ||
            String(state.OrderId) !== String(orderId) ||
            String(state.TerminalKey) !== String(terminalKey) ||
            Number(state.Amount) !== amountKopecks ||
            state.Status !== "NEW"
        ) {
            return message;
        }

        // Charge однозначно отклонён.
        // Банк подтвердил, что платёж ещё в NEW.
        await requestTBank("Cancel", {
            PaymentId: String(paymentId),
        });

        // Итоговый статус обязательно проверяется
        // существующей банковской сверкой вызывающего сервиса.
        // Сам ответ Cancel не разрешает повторное списание.

    } catch (recoveryError) {
        console.warn(
            "Card charge recovery requires reconciliation:",
            recoveryError?.code ||
            recoveryError?.name ||
            "Error"
        );
    }

    return message;
}

module.exports = {
    getCardChargeFailureMessage,
    recoverRejectedCardCharge,
};
