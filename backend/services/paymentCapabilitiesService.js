"use strict";

function getPaymentCapabilities() {
    const methods = {
        card: true,
        savedCard: true,
        hostedBankPayment: true,
        sbp: false,
        sbpBinding: false,
        savedSbp: false,
    };

    return {
        provider: "tbank",
        methods,
        purposes: {
            premium: { ...methods },
            debt: { ...methods },
            promotion: { ...methods },
            commission: { ...methods },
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
