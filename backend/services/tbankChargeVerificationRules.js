"use strict";

function verifyTbankChargeCandidate({
    payment,
    paymentId,
    orderId,
    amountKopecks,
    terminalKey,
} = {}) {
    if (
        !terminalKey ||
        typeof paymentId !== "string" ||
        !/^[0-9]{1,128}(?![\s\S])/.test(paymentId) ||
        typeof orderId !== "string" ||
        !orderId ||
        !Number.isSafeInteger(amountKopecks) ||
        amountKopecks <= 0 ||
        payment?.Success !== true ||
        payment.TerminalKey !== terminalKey ||
        String(payment.PaymentId) !== paymentId ||
        payment.OrderId !== orderId ||
        Number(payment.Amount) !== amountKopecks ||
        payment.Status !== "NEW"
    ) {
        throw Object.assign(
            new Error(
                "Банковская операция не подтверждена для списания"
            ),
            {
                code: "TBANK_CHARGE_VERIFICATION_FAILED",
            }
        );
    }

    return true;
}

module.exports = {
    verifyTbankChargeCandidate,
};
