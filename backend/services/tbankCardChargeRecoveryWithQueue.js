"use strict";

const original = require("./tbankCardChargeRecovery");

async function recoverRejectedCardCharge(input) {
    const error = input.error;

    const blockedByBank =
        error?.name === "TBankApiError" &&
        error?.bankHttpStatus == null &&
        String(error.bankErrorCode) === "10";

    const blockedLocally =
        error?.code === "AUTO_PAYMENT_CARD_CHANGED";

    if (blockedByBank || blockedLocally) {
        const queue = require("./tbankRejectedChargeQueue");

        try {
            await queue.rememberRejectedCharge(input);
        } catch {
            console.error(
                "[RejectedChargeRecovery] Queue write failed"
            );
        }

        if (blockedLocally) {
            try {
                await queue.cancelVerifiedNewPayment(input);
            } catch {
                // Проверка продолжится через очередь.
            }

            return "Карта для автосписания отключена или изменена.";
        }
    }

    return original.recoverRejectedCardCharge(input);
}

module.exports = {
    ...original,
    recoverRejectedCardCharge,
};
