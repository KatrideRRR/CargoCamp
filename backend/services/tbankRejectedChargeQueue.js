"use strict";

const { matchesTbankReconciledAmount } = require("./tbankReconciledAmount");



const FAILED = new Set([
    "CANCELED",
    "REJECTED",
    "AUTH_FAIL",
    "DEADLINE_EXPIRED",
]);

function normalize(input) {
    const paymentId = String(input.paymentId || "");
    const orderId = String(input.orderId || "");
    const terminalKey = String(
        input.terminalKey ||
        process.env.TBANK_TERMINAL_KEY ||
        ""
    );

    const amountKopecks = Number(input.amountKopecks);

    if (
        !paymentId ||
        paymentId.length > 128 ||
        !orderId ||
        orderId.length > 128 ||
        !terminalKey ||
        terminalKey.length > 128 ||
        !Number.isSafeInteger(amountKopecks) ||
        amountKopecks <= 0 ||
        amountKopecks > 2147483647
    ) {
        throw new Error("INVALID_RECOVERY_PAYMENT");
    }

    return {
        paymentId,
        orderId,
        terminalKey,
        amountKopecks,
    };
}

async function verifyPayment(requestTBank, input) {
    const payment = await requestTBank(
        "GetState",
        { PaymentId: input.paymentId }
    );

    if (
        payment?.Success !== true ||
        String(payment.PaymentId) !== input.paymentId ||
        String(payment.OrderId) !== input.orderId ||
        String(payment.TerminalKey) !== input.terminalKey ||
        !matchesTbankReconciledAmount(payment, input.amountKopecks)
    ) {
        throw new Error("RECOVERY_PAYMENT_MISMATCH");
    }

    return payment;
}

async function cancelVerifiedNewPayment(input) {
    const payment = normalize(input);
    const request = input.requestTBank;

    let verified = await verifyPayment(
        request,
        payment
    );

    // Не отменяем подтверждённые или авторизованные
    // платежи. Не выполняем возврат денег.
    if (
        verified.Status !== "NEW" &&
        !(
            input.allowFormShowed === true &&
            verified.Status === "FORM_SHOWED"
        )
    ) {
        return verified.Status;
    }

    try {
        await request("Cancel", {
            PaymentId: payment.paymentId,
        });
    } catch {
        // Ответ мог потеряться после отмены.
        // Определяем итог исключительно через GetState.
    }

    verified = await verifyPayment(request, payment);

    return verified.Status;
}

async function rememberRejectedCharge(input) {
    const payment = normalize(input);

    const { sequelize } = require("../models");

    await sequelize.query(`
        INSERT INTO tbank_rejected_charge_recovery (
            payment_id,
            bank_order_id,
            terminal_key,
            amount_kopecks,
            next_attempt_at
        )
        VALUES (
            :paymentId,
            :orderId,
            :terminalKey,
            :amountKopecks,
            DATE_ADD(
                CURRENT_TIMESTAMP(3),
                INTERVAL 60 SECOND
            )
        )
        ON DUPLICATE KEY UPDATE
            payment_id = tbank_rejected_charge_recovery.payment_id
    `, {
        replacements: payment,
    });
}

async function settleCommissionIfRequired(row, status) {
    const match = /^debt_(\d+)_auto(\d+)$/.exec(
        row.bank_order_id
    );

    if (!match) return;

    const { sequelize } = require("../models");
    const { QueryTypes } = require("sequelize");

    const params = {
        userId: Number(match[1]),
        id: Number(match[2]),
        paymentId: row.payment_id,
        amount: Number(row.amount_kopecks),
    };

    const rows = await sequelize.query(`
        SELECT *
        FROM commission_charge_attempts
        WHERE id = :id
          AND user_id = :userId
          AND provider = 'tbank'
          AND provider_payment_id = :paymentId
          AND amount_kopecks = :amount
    `, {
        replacements: params,
        type: QueryTypes.SELECT,
    });

    if (rows.length !== 1) {
        throw new Error("RECOVERY_COMMISSION_MISMATCH");
    }

    if (status === "CONFIRMED") {
        const {
            applyConfirmedPayment,
        } = require("./paymentReceiptService");

        await applyConfirmedPayment({
            provider: "tbank",
            paymentId: params.paymentId,
            userId: params.userId,
            purpose: "debt",
            amountKopecks: params.amount,
            commissionAttemptId: params.id,
        });

    } else if (FAILED.has(status)) {
        await sequelize.query(`
            UPDATE commission_charge_attempts
            SET status = 'failed'
            WHERE id = :id
              AND user_id = :userId
              AND provider = 'tbank'
              AND provider_payment_id = :paymentId
              AND amount_kopecks = :amount
              AND status <> 'succeeded'
        `, {
            replacements: params,
        });
    }
}

let running = false;

async function recoverRejectedCharges() {
    if (running) return;

    running = true;

    try {
        const { sequelize } = require("../models");
        const { QueryTypes } = require("sequelize");

        const {
            requestTBank,
        } = require("../config/tbankClient");

        const rows = await sequelize.query(`
            SELECT *
            FROM tbank_rejected_charge_recovery
            WHERE finished_at IS NULL
              AND next_attempt_at <= CURRENT_TIMESTAMP(3)
            ORDER BY next_attempt_at
            LIMIT 10
        `, {
            type: QueryTypes.SELECT,
        });

        for (const row of rows) {
            // Резервируем проверку, не удерживая
            // транзакцию базы во время обращения в банк.
            const claimed = await sequelize.transaction(
                async transaction => {
                    const current = await sequelize.query(`
                        SELECT payment_id
                        FROM tbank_rejected_charge_recovery
                        WHERE payment_id = :id
                          AND finished_at IS NULL
                          AND next_attempt_at <= CURRENT_TIMESTAMP(3)
                        FOR UPDATE
                    `, {
                        replacements: {
                            id: row.payment_id,
                        },
                        transaction,
                        type: QueryTypes.SELECT,
                    });

                    if (!current.length) return false;

                    await sequelize.query(`
                        UPDATE tbank_rejected_charge_recovery
                        SET attempts = attempts + 1,
                            next_attempt_at = DATE_ADD(
                                CURRENT_TIMESTAMP(3),
                                INTERVAL 5 MINUTE
                            )
                        WHERE payment_id = :id
                    `, {
                        replacements: {
                            id: row.payment_id,
                        },
                        transaction,
                    });

                    return true;
                }
            );

            if (!claimed) continue;

            let status = "UNKNOWN";

            try {
                if (
                    row.terminal_key !==
                    process.env.TBANK_TERMINAL_KEY
                ) {
                    throw new Error("TERMINAL_CHANGED");
                }

                status = await cancelVerifiedNewPayment({
                    requestTBank,
                    paymentId: row.payment_id,
                    orderId: row.bank_order_id,
                    amountKopecks: row.amount_kopecks,
                    terminalKey: row.terminal_key,
                });

                if (
                    FAILED.has(status) ||
                    status === "CONFIRMED"
                ) {
                    await settleCommissionIfRequired(
                        row,
                        status
                    );

                    await sequelize.query(`
                        UPDATE tbank_rejected_charge_recovery
                        SET finished_at = CURRENT_TIMESTAMP(3),
                            last_status = :status
                        WHERE payment_id = :id
                    `, {
                        replacements: {
                            id: row.payment_id,
                            status,
                        },
                    });

                    continue;
                }

            } catch {
                status = "UNKNOWN";
            }

            await sequelize.query(`
                UPDATE tbank_rejected_charge_recovery
                SET last_status = :status
                WHERE payment_id = :id
                  AND finished_at IS NULL
            `, {
                replacements: {
                    id: row.payment_id,
                    status,
                },
            });
        }

    } finally {
        running = false;
    }
}

module.exports = {
    cancelVerifiedNewPayment,
    rememberRejectedCharge,
    recoverRejectedCharges,
};
