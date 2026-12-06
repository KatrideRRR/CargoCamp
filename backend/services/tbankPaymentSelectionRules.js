"use strict";

const SBP_MODES = Object.freeze([
    "sbp",
    "sbp_bind",
    "saved_sbp",
]);

function fail(message, httpStatus = 400) {
    return Object.assign(
        new Error(message),
        { httpStatus }
    );
}

function normalizeTbankPaymentSelection({
    provider,
    paymentMode,
    nspkBankId = null,
    savedPaymentMethodId = null,
    agreementConfirmed = false,
} = {}) {
    const isSbp =
        SBP_MODES.includes(paymentMode);

    if (isSbp && provider !== "tbank") {
        throw fail(
            "Этот способ оплаты недоступен"
        );
    }

    if (
        ["sbp", "sbp_bind"].includes(paymentMode)
    ) {
        if (
            typeof nspkBankId !== "string" ||
            !/^[0-9]{12}(?![\s\S])/
                .test(nspkBankId)
        ) {
            throw fail(
                "Выберите банк для оплаты"
            );
        }
    } else if (nspkBankId != null) {
        throw fail(
            "Некорректный выбор банка"
        );
    }

    if (paymentMode === "saved_sbp") {
        if (
            !["string", "number"]
                .includes(
                    typeof savedPaymentMethodId
                ) ||
            !/^[1-9][0-9]{0,15}(?![\s\S])/
                .test(
                    String(savedPaymentMethodId)
                ) ||
            !Number.isSafeInteger(
                Number(savedPaymentMethodId)
            )
        ) {
            throw fail(
                "Выберите сохранённый счёт"
            );
        }
    } else if (savedPaymentMethodId != null) {
        throw fail(
            "Некорректный способ оплаты"
        );
    }

    if (
        ["sbp_bind", "redirect_bind"].includes(paymentMode)
    ) {
        if (provider !== "tbank") {
            throw fail("Сохранение карты недоступно");
        }

        if (agreementConfirmed !== true) {
            throw fail(
                "Подтвердите согласие на сохранение платёжного средства"
            );
        }
    } else if (agreementConfirmed !== false) {
        throw fail(
            "Некорректное согласие на сохранение счёта"
        );
    }

    return {
        paymentMode,

        nspkBankId:
            nspkBankId ?? null,

        savedPaymentMethodId:
            savedPaymentMethodId == null
                ? null
                : Number(savedPaymentMethodId),

        agreementConfirmed:
            agreementConfirmed === true,
    };
}

function assertTbankPaymentSelectionEnabled({
    paymentMode,
} = {}) {
    if (
        ["sbp_bind", "saved_sbp"]
            .includes(paymentMode) &&
        false
    ) {
        throw fail(
            "Сохранённые банковские счета пока недоступны",
            503
        );
    }

    if (
        paymentMode === "saved_sbp" &&
        false
    ) {
        throw fail(
            "Оплата сохранённым счётом пока недоступна",
            503
        );
    }
}

module.exports = {
    SBP_MODES,
    normalizeTbankPaymentSelection,
    assertTbankPaymentSelectionEnabled,
};
