"use strict";

const {
    QueryTypes,
} = require("sequelize");

const {
    sequelize,
} = require("../models");

const {
    sendBusinessCashPayment,
} = require("./businessCashService");

let running = false;

function retryDelaySeconds(attempts) {
    return Math.min(
        3600,
        60 * Math.pow(
            2,
            Math.min(
                6,
                Math.max(
                    0,
                    Number(attempts) || 0
                )
            )
        )
    );
}

/**
 * Восстанавливаем очередь из подтверждённых
 * платёжных намерений и журнала платежей.
 *
 * Отдельный INSERT в момент списания
 * не требуется: источником остаётся MySQL.
 */
async function discoverDebtExports() {
    await sequelize.query(`
        INSERT INTO debt_business_cash_exports (
            intent_id
        )
        SELECT
            d.id
        FROM debt_payment_intents d

        INNER JOIN payment_receipts p
            ON p.provider = d.provider
            AND p.payment_id =
                d.provider_payment_id
            AND p.user_id = d.user_id
            AND p.purpose = 'debt'
            AND p.amount_kopecks =
                d.amount_kopecks

        LEFT JOIN debt_business_cash_exports e
            ON e.intent_id = d.id

        WHERE d.payment_status = 'succeeded'
          AND e.intent_id IS NULL

        ORDER BY d.id ASC

        LIMIT 100

        ON DUPLICATE KEY UPDATE
            intent_id =
                debt_business_cash_exports.intent_id
    `);
}

async function claimExport(intentId) {
    return sequelize.transaction(
        async (transaction) => {
            const rows =
                await sequelize.query(
                    `
                    SELECT
                        intent_id,
                        attempts
                    FROM debt_business_cash_exports
                    WHERE intent_id = :intentId
                      AND exported_at IS NULL
                      AND next_attempt_at <=
                          CURRENT_TIMESTAMP(3)

                    FOR UPDATE
                    `,
                    {
                        replacements: {
                            intentId,
                        },
                        transaction,
                        type: QueryTypes.SELECT,
                    }
                );

            if (!rows.length) {
                return null;
            }

            // Резервируем операцию на 2 минуты.
            //
            // Если backend завершится аварийно,
            // другой запуск сможет продолжить
            // после окончания резервирования.

            await sequelize.query(
                `
                UPDATE debt_business_cash_exports
                SET
                    attempts = attempts + 1,

                    next_attempt_at = DATE_ADD(
                        CURRENT_TIMESTAMP(3),
                        INTERVAL 120 SECOND
                    )

                WHERE intent_id = :intentId
                  AND exported_at IS NULL
                `,
                {
                    replacements: {
                        intentId,
                    },
                    transaction,
                }
            );

            return {
                attempts:
                    Number(rows[0].attempts) + 1,
            };
        }
    );
}

async function markExported({
                                intentId,
                            }) {
    await sequelize.query(
        `
        UPDATE debt_business_cash_exports
        SET
            exported_at =
                CURRENT_TIMESTAMP(3),

            last_error = NULL

        WHERE intent_id = :intentId
          AND exported_at IS NULL
        `,
        {
            replacements: {
                intentId,
            },
        }
    );
}

async function markRetry({
                             intentId,
                             attempts,
                             errorCode,
                         }) {
    const delay =
        retryDelaySeconds(attempts);

    await sequelize.query(
        `
        UPDATE debt_business_cash_exports
        SET
            next_attempt_at = DATE_ADD(
                CURRENT_TIMESTAMP(3),
                INTERVAL ${delay} SECOND
            ),

            last_error = :errorCode

        WHERE intent_id = :intentId
          AND exported_at IS NULL
          AND attempts = :attempts
        `,
        {
            replacements: {
                intentId,
                attempts,

                errorCode: String(
                    errorCode ||
                    "EXPORT_FAILED"
                ).slice(0, 255),
            },
        }
    );
}

async function recoverDebtBusinessCashExports({
                                                  limit = 10,
                                              } = {}) {
    if (running) {
        return {
            skipped: true,
        };
    }

    if (
        !process.env.BUSINESS_CASH_URL ||
        !process.env.BUSINESS_CASH_API_SECRET
    ) {
        return {
            skipped: true,
            reason: "not_configured",
        };
    }

    running = true;

    try {
        await discoverDebtExports();

        const safeLimit = Math.min(
            50,
            Math.max(
                1,
                Math.trunc(Number(limit)) || 10
            )
        );

        const rows =
            await sequelize.query(
                `
                SELECT
                    e.intent_id,

                    d.provider,

                    d.provider_payment_id
                        AS payment_id,

                    d.user_id,

                    d.amount_kopecks,

                    p.processed_at

                FROM debt_business_cash_exports e

                INNER JOIN debt_payment_intents d
                    ON d.id = e.intent_id

                INNER JOIN payment_receipts p
                    ON p.provider = d.provider
                    AND p.payment_id =
                        d.provider_payment_id
                    AND p.user_id = d.user_id
                    AND p.purpose = 'debt'
                    AND p.amount_kopecks =
                        d.amount_kopecks

                WHERE e.exported_at IS NULL
                  AND e.next_attempt_at <=
                      CURRENT_TIMESTAMP(3)
                  AND d.payment_status = 'succeeded'

                ORDER BY
                    e.next_attempt_at ASC,
                    e.intent_id ASC

                LIMIT ${safeLimit}
                `,
                {
                    type: QueryTypes.SELECT,
                }
            );

        let exported = 0;
        let errors = 0;

        for (const row of rows) {
            const intentId =
                Number(row.intent_id);

            const claim =
                await claimExport(intentId);

            if (!claim) {
                continue;
            }

            try {
                const result =
                    await sendBusinessCashPayment({
                        provider:
                        row.provider,

                        paymentId:
                            String(row.payment_id),

                        kind: "debt",

                        amountKopecks:
                            Number(
                                row.amount_kopecks
                            ),

                        userId:
                            Number(row.user_id),

                        // Оплата задолженности —
                        // это выручка по комиссии,
                        // а не оплата нового заказа.

                        orderId: null,

                        occurredAt:
                            new Date(
                                row.processed_at
                            ).toISOString(),
                    });

                if (result?.ok !== true) {
                    await markRetry({
                        intentId,

                        attempts:
                        claim.attempts,

                        errorCode:
                            "BUSINESS_CASH_UNAVAILABLE",
                    });

                    errors++;

                    continue;
                }

                await markExported({
                    intentId,
                });

                exported++;

            } catch (error) {
                errors++;

                await markRetry({
                    intentId,

                    attempts:
                    claim.attempts,

                    errorCode:
                        error?.code ||
                        error?.name ||
                        "EXPORT_FAILED",
                });

                console.error(
                    "[DebtBusinessCash] Export failed:",
                    {
                        intentId,

                        code:
                            error?.code ||
                            error?.name ||
                            "Error",
                    }
                );
            }
        }

        return {
            exported,
            errors,
        };

    } finally {
        running = false;
    }
}

module.exports = {
    recoverDebtBusinessCashExports,
    retryDelaySeconds,
};