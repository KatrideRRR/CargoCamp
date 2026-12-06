"use strict";

function getPaymentCapabilities() {
    return {
        provider: "tbank",

        methods: {
            card: true,
            savedCard: true,
            sbp: true,
            sbpBinding: true,
            savedSbp: true,
            hostedBankPayment: true,
        },

        purposes: {
            premium: {
                card: true,
                savedCard: true,
                sbp: true,
                sbpBinding: true,
                savedSbp: true,
            },

            debt: {
                card: true,
                savedCard: true,
                sbp: true,
                sbpBinding: true,
                savedSbp: true,
            },

            promotion: {
                card: true,
                savedCard: false,
                sbp: true,
                sbpBinding: false,
                savedSbp: true,
            },
        },

        autoCommission: {
            card: true,
            sbp: false,
        },
    };
}

module.exports = {
    getPaymentCapabilities,
};
