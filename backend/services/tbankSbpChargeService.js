"use strict";

const {
    requestTBank,
} = require("../config/tbankClient");

async function chargeSavedSbpAccount({
    paymentId,
    accountToken,
    nspkBankId,
} = {}) {
    if (
        process.env.TBANK_SBP_BINDING_ENABLED !== "true" ||
        process.env.TBANK_SBP_CHARGE_ENABLED !== "true"
    ) {
        throw Object.assign(
            new Error(
                "Оплата сохранённым счётом недоступна"
            ),
            {
                code: "TBANK_SBP_CHARGE_DISABLED",
            }
        );
    }

    if (
        typeof paymentId !== "string" ||
        !/^[0-9]{1,128}(?![\s\S])/
            .test(paymentId)
    ) {
        throw new Error(
            "Некорректный идентификатор платежа"
        );
    }

    if (
        typeof accountToken !== "string" ||
        !accountToken.trim() ||
        Buffer.byteLength(
            accountToken,
            "utf8"
        ) > 8192
    ) {
        throw new Error(
            "Некорректные данные банковского счёта"
        );
    }

    if (
        typeof nspkBankId !== "string" ||
        !/^[0-9]{12}(?![\s\S])/
            .test(nspkBankId)
    ) {
        throw new Error(
            "Некорректный идентификатор банка"
        );
    }

    // Не повторяем ChargeQr автоматически.
    // После ошибки необходимо проверить GetState.
    const response = await requestTBank(
        "ChargeQr",
        {
            PaymentId: paymentId,
            AccountToken: accountToken,
            PaymentMethod: "SBP",
            BankMemberId: nspkBankId,
        }
    );

    if (
        response?.Success !== true ||
        response.TerminalKey !==
            process.env.TBANK_TERMINAL_KEY ||
        String(response.PaymentId) !== paymentId
    ) {
        throw Object.assign(
            new Error(
                "Не удалось подтвердить ответ Т-Банка"
            ),
            {
                code: "TBANK_SBP_CHARGE_UNVERIFIED",
            }
        );
    }

    // Возвращаем только необходимые сведения.
    // Не активируем Premium внутри адаптера.
    return {
        Success: true,
        TerminalKey: response.TerminalKey,
        PaymentId: String(response.PaymentId),
        OrderId: response.OrderId,
        Amount: response.Amount,
        Status: response.Status,
    };
}

module.exports = {
    chargeSavedSbpAccount,
};
