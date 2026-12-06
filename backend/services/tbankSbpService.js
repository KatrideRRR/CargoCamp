"use strict";

const {
    requestTBank,
} = require("../config/tbankClient");

async function getSbpBanks({
    platform = "web",
    binding = false,
} = {}) {
    const devices = {
        ios: {
            Type: "mobile",
            Os: "iOS",
        },
        android: {
            Type: "mobile",
            Os: "Android",
        },
        web: {
            Type: "desktop",
        },
    };

    const device = devices[platform];

    if (!device) {
        throw new Error(
            "Неизвестная платформа"
        );
    }

    const result = await requestTBank(
        "GetQrBankList",
        {
            ScenarioType: binding ? "sub" : "qr",
            Device: device,
            PaymentMethod: "SBP",
        }
    );

    if (!Array.isArray(result.BankList)) {
        throw new Error(
            "Не получен список банков СБП"
        );
    }

    return result.BankList
        .filter(bank =>
            bank.BankId && bank.BankName
        )
        .map(bank => ({
            bankId: String(bank.BankId),
            nspkBankId: bank.NspkBankId
                ? String(bank.NspkBankId)
                : null,
            name: String(bank.BankName),
            logo: bank.BankLogo || null,
            order: Number(bank.BankOrder) || 0,
        }));
}

async function resolveSbpBank({
    platform = "web",
    nspkBankId,
    binding = false,
} = {}) {
    const id = String(nspkBankId || "").trim();

    if (!/^\d{12}$/.test(id)) {
        throw new Error(
            "Некорректный идентификатор банка"
        );
    }

    const banks = await getSbpBanks({
        platform,
        binding,
    });

    const bank = banks.find(
        item => item.nspkBankId === id
    );

    if (!bank) {
        throw new Error(
            "Выбранный банк недоступен. Выберите другой банк."
        );
    }

    return bank;
}

async function getSbpPaymentLink({
    paymentId,
    bankId,
} = {}) {
    const id = String(paymentId || "").trim();

    if (!/^\d+$/.test(id)) {
        throw new Error(
            "Некорректный идентификатор платежа"
        );
    }

    const payload = {
        PaymentId: id,
        DataType: "PAYLOAD",
        PaymentMethod: "SBP",
    };

    if (bankId) {
        payload.BankId = String(bankId);
    }

    const result = await requestTBank(
        "GetQr",
        payload
    );

    if (
        String(result.PaymentId) !== id ||
        typeof result.Data !== "string" ||
        !result.Data.trim()
    ) {
        throw new Error(
            "Некорректный ответ банка"
        );
    }

    const rawRequestKey = result.RequestKey;

    if (
        typeof rawRequestKey === "number" &&
        !Number.isSafeInteger(rawRequestKey)
    ) {
        throw new Error(
            "Некорректный RequestKey банка"
        );
    }

    const requestKey =
        rawRequestKey == null
            ? null
            : String(rawRequestKey);

    if (
        requestKey !== null &&
        !/^[0-9]{1,255}(?![\s\S])/.test(requestKey)
    ) {
        throw new Error(
            "Некорректный RequestKey банка"
        );
    }

    return {
        paymentId: id,
        paymentUrl: result.Data,
        bankId: bankId || null,
        requestKey: requestKey || null,
    };
}

async function getSbpBindingState({
    requestKey,
} = {}) {
    if (
        typeof requestKey !== "string" ||
        !/^[0-9]{1,255}(?![\s\S])/.test(requestKey)
    ) {
        throw new Error(
            "Некорректный RequestKey"
        );
    }

    return requestTBank(
        "GetAddAccountQrState",
        {
            RequestKey: requestKey,
        }
    );
}

module.exports = {
    getSbpBanks,
    resolveSbpBank,
    getSbpPaymentLink,
    getSbpBindingState,
};
