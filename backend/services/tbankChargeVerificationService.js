"use strict";

const {
    requestTBank,
} = require("../config/tbankClient");

const {
    verifyTbankChargeCandidate,
} = require("./tbankChargeVerificationRules");

async function verifyBeforeTbankCharge({
    paymentId,
    orderId,
    amountKopecks,
} = {}) {
    const payment = await requestTBank(
        "GetState",
        {
            PaymentId: paymentId,
        }
    );

    return verifyTbankChargeCandidate({
        payment,
        paymentId,
        orderId,
        amountKopecks,
        terminalKey:
            process.env.TBANK_TERMINAL_KEY,
    });
}

module.exports = {
    verifyBeforeTbankCharge,
};
