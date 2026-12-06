"use strict";

const {
    requestTBank,
} = require("../config/tbankClient");

const {
    getDebtPaymentIntent,
} = require("./debtPaymentIntentService");

const {
    resolveSbpBank,
    getSbpPaymentLink,
} = require("./tbankSbpService");

function fail(message, httpStatus = 409) {
    return Object.assign(
        new Error(message),
        { httpStatus }
    );
}

async function createDebtSbpLink({
    userId,
    intentId,
    platform = "web",
} = {}) {
    if (
        process.env.TBANK_DEBT_SBP_ENABLED !== "true"
    ) {
        throw fail(
            "Оплата задолженности через СБП пока недоступна",
            503
        );
    }

    if (
        !["ios", "android", "web"].includes(platform)
    ) {
        throw fail(
            "Некорректная платформа",
            400
        );
    }

    const intent = await getDebtPaymentIntent({
        userId,
        intentId,
    });

    if (
        intent.provider !== "tbank" ||
        !["sbp", "sbp_bind"].includes(intent.paymentMode) ||
        intent.paymentStatus !== "pending" ||
        !intent.paymentId ||
        typeof intent.nspkBankId !== "string" ||
        !/^[0-9]{12}(?![\s\S])/
            .test(intent.nspkBankId)
    ) {
        throw fail(
            "Платёж недоступен для оплаты через СБП"
        );
    }

    const bindSbp =
        intent.paymentMode === "sbp_bind";

    if (
        bindSbp &&
        (
            process.env.TBANK_SBP_BINDING_ENABLED !== "true" ||
            intent.agreementConfirmed !== true
        )
    ) {
        throw fail(
            "Сохранение банковского счёта недоступно",
            409
        );
    }

    const paymentId = String(intent.paymentId);

    const verified = await requestTBank(
        "GetState",
        {
            PaymentId: paymentId,
        }
    );

    if (
        verified?.Success !== true ||
        !process.env.TBANK_TERMINAL_KEY ||
        verified.TerminalKey !==
            process.env.TBANK_TERMINAL_KEY ||
        String(verified.PaymentId) !== paymentId ||
        String(verified.OrderId) !==
            String(intent.bankOrderId) ||
        Number(verified.Amount) !==
            intent.amountKopecks
    ) {
        throw fail(
            "Не удалось подтвердить параметры платежа"
        );
    }

    if (
        !["NEW", "FORM_SHOWED"]
            .includes(verified.Status)
    ) {
        throw fail(
            "Платёж уже обрабатывается. Проверьте его состояние."
        );
    }

    const bank = await resolveSbpBank({
        platform,
        nspkBankId: intent.nspkBankId,
        binding: bindSbp,
    });

    const result = await getSbpPaymentLink({
        paymentId,
        bankId: bank.bankId,
    });

    let url;

    try {
        url = new URL(result.paymentUrl);
    } catch {
        throw fail(
            "Банк вернул некорректную ссылку",
            502
        );
    }

    if (
        url.protocol !== "https:" ||
        url.username ||
        url.password
    ) {
        throw fail(
            "Банк вернул неподдерживаемую ссылку",
            502
        );
    }

    if (bindSbp) {
        const {
            recordDebtSbpBindingIdentifiers,
        } = require("./tbankSbpBindingService");

        const binding = await recordDebtSbpBindingIdentifiers({
            userId: Number(userId),
            paymentIntentId: Number(intent.id),
            paymentId,
            requestKey: result.requestKey ?? null,
        });

        if (binding.status !== "pending") {
            throw fail(
                "Привязка банковского счёта недоступна"
            );
        }
    }

    return {
        success: true,
        provider: "tbank",
        intentId: intent.id,
        paymentId,
        paymentUrl: result.paymentUrl,
        bankName: bank.name,
        nspkBankId: intent.nspkBankId,
        bindingRequested: bindSbp,
    };
}

module.exports = {
    createDebtSbpLink,
};
