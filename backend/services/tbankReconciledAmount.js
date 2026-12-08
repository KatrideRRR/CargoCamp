"use strict";

function matchesTbankReconciledAmount(payment, expectedAmount) {
    const expected = Number(expectedAmount);
    const raw = payment?.Amount;

    if (
        !Number.isSafeInteger(expected) ||
        expected <= 0 ||
        (
            typeof raw !== "number" &&
            (
                typeof raw !== "string" ||
                !/^[0-9]+$/.test(raw)
            )
        )
    ) {
        return false;
    }

    const actual = Number(raw);

    if (!Number.isSafeInteger(actual) || actual < 0) {
        return false;
    }

    if (actual === expected) {
        return true;
    }

    // GetState после полной отмены может вернуть Amount = 0.
    // Это не подтверждение оплаты.
    return (
        payment.Success === true &&
        payment.Status === "CANCELED" &&
        actual === 0
    );
}

module.exports = {
    matchesTbankReconciledAmount,
};
