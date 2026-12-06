"use strict";

function getPaymentCapabilities() {
    const sbpBinding =
        process.env.TBANK_SBP_BINDING_ENABLED === "true";

    const savedSbp =
        sbpBinding &&
        process.env.TBANK_SBP_CHARGE_ENABLED === "true";

    const debtSbp =
        process.env.TBANK_DEBT_SBP_ENABLED === "true";

    const promotionSbp =
        process.env.TBANK_PROMOTION_SBP_ENABLED === "true";

    return {
        provider: "tbank",

        methods: {
            card: true,
            savedCard: true,
            sbp: true,
            sbpBinding,
            savedSbp,

            // Показываются на банковской странице,
            // если поддерживаются терминалом.
            hostedBankPayment: true,
        },

        purposes: {
            premium: {
                card: true,
                savedCard: true,
                sbp: true,
                sbpBinding,
                savedSbp,
            },

            debt: {
                card: true,
                savedCard: true,
                sbp: debtSbp,
                sbpBinding: debtSbp && sbpBinding,
                savedSbp: debtSbp && savedSbp,
            },

            promotion: {
                card: true,
                savedCard: false,
                sbp: promotionSbp,
                sbpBinding: false,
                savedSbp: promotionSbp && savedSbp,
            },
        },

        autoCommission: {
            card: true,

            // Не включаем до подключения исполнителя
            // автоматических списаний и проверки банка.
            sbp: false,
        },
    };
}

module.exports = {
    getPaymentCapabilities,
};
