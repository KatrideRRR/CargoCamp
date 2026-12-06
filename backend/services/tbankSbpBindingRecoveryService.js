"use strict";

const { QueryTypes } = require("sequelize");

const { sequelize } = require("../models");

const {
    fetchPremiumSbpBindingState,
    fetchDebtSbpBindingState,
} = require("./tbankSbpAccountReconciliationService");

const {
    recoverPremiumSbpRequestKey,
} = require("./tbankSbpRequestKeyRecoveryService");

let recoveryInProgress = false;

async function recoverPendingSbpBindings({
    limit = 20,
} = {}) {
    if (
        process.env.TBANK_SBP_BINDING_ENABLED !== "true"
    ) {
        return {
            skipped: true,
            reason: "disabled",
        };
    }

    if (recoveryInProgress) {
        return {
            skipped: true,
            reason: "already_running",
        };
    }

    if (
        !Number.isSafeInteger(limit) ||
        limit < 1 ||
        limit > 100
    ) {
        throw new Error(
            "Invalid SBP recovery batch size"
        );
    }

    recoveryInProgress = true;

    try {
        const rows = await sequelize.query(
            `
            SELECT
                queue.id,
                queue.purpose,
                queue.user_id,
                queue.payment_intent_id,
                queue.binding_status,
                queue.provider_request_key
            FROM (
                SELECT
                    b.id,
                    b.purpose,
                    b.user_id,
                    b.payment_intent_id,
                    b.status AS binding_status,
                    b.provider_request_key,
                    b.updated_at
                FROM tbank_sbp_binding_intents b
                INNER JOIN premium_payment_intents p
                    ON p.id = b.payment_intent_id
                    AND p.user_id = b.user_id
                    AND p.provider_order_id =
                        b.provider_order_id
                    AND (
                        b.provider_payment_id IS NULL
                        OR p.provider_payment_id =
                            b.provider_payment_id
                    )
                    AND p.amount_kopecks =
                        b.expected_amount_kopecks
                    AND p.nspk_bank_id =
                        b.nspk_bank_id
                WHERE b.purpose = 'premium'
                  AND b.status IN ('creating', 'pending')
                  AND p.provider_payment_id IS NOT NULL
                  AND p.provider = 'tbank'
                  AND p.payment_mode = 'sbp_bind'
                  AND p.agreement_confirmed = 1
                  AND p.payment_status = 'succeeded'
                  AND p.provider_status = 'CONFIRMED'
                  AND b.updated_at <=
                      CURRENT_TIMESTAMP(3)
                      - INTERVAL 60 SECOND

                UNION ALL

                SELECT
                    b.id,
                    b.purpose,
                    b.user_id,
                    b.payment_intent_id,
                    b.status AS binding_status,
                    b.provider_request_key,
                    b.updated_at
                FROM tbank_sbp_binding_intents b
                INNER JOIN debt_payment_intents p
                    ON p.id = b.payment_intent_id
                    AND p.user_id = b.user_id
                    AND p.provider_order_id =
                        b.provider_order_id
                    AND p.provider_payment_id =
                        b.provider_payment_id
                    AND p.amount_kopecks =
                        b.expected_amount_kopecks
                    AND p.nspk_bank_id =
                        b.nspk_bank_id
                WHERE b.purpose = 'debt'
                  AND b.status = 'pending'
                  AND b.provider_request_key IS NOT NULL
                  AND b.provider_request_key <> ''
                  AND p.provider = 'tbank'
                  AND p.payment_mode = 'sbp_bind'
                  AND p.agreement_confirmed = 1
                  AND p.payment_status = 'succeeded'
                  AND b.updated_at <=
                      CURRENT_TIMESTAMP(3)
                      - INTERVAL 60 SECOND
            ) queue
            ORDER BY queue.updated_at ASC, queue.id ASC
            LIMIT :limit
            `,
            {
                replacements: { limit },
                type: QueryTypes.SELECT,
            }
        );

        const summary = {
            skipped: false,
            selected: rows.length,
            checked: 0,
            saved: 0,
            waiting: 0,
            failed: 0,
        };

        for (const row of rows) {
            if (
                process.env.TBANK_SBP_BINDING_ENABLED !== "true"
            ) {
                break;
            }

            try {
                if (
                    row.binding_status === "creating" ||
                    row.provider_request_key == null ||
                    row.provider_request_key === ""
                ) {
                    const keyResult =
                        await recoverPremiumSbpRequestKey({
                            userId: Number(row.user_id),
                            paymentIntentId:
                                Number(row.payment_intent_id),
                        });

                    if (!keyResult.recovered) {
                        summary.waiting++;
                        continue;
                    }
                }

                const result =
                    await (
                        row.purpose === "debt"
                            ? fetchDebtSbpBindingState
                            : fetchPremiumSbpBindingState
                    )({
                        userId: Number(row.user_id),
                        paymentIntentId:
                            Number(row.payment_intent_id),
                    });

                if (result.checked) {
                    summary.checked++;
                }

                if (result.saved) {
                    summary.saved++;
                } else {
                    summary.waiting++;
                }

            } catch {
                summary.failed++;
            } finally {

            // Перемещаем проверенную привязку
            // в конец очереди.
            // Не меняем её статус и согласие.
            await sequelize.query(
                `
                UPDATE tbank_sbp_binding_intents
                SET updated_at = CURRENT_TIMESTAMP(3)
                WHERE id = :bindingId
                  AND user_id = :userId
                  AND status IN ('creating', 'pending')
                `,
                {
                    replacements: {
                        bindingId: row.id,
                        userId: row.user_id,
                    },
                }
            );
            }
        }

        return summary;

    } finally {
        recoveryInProgress = false;
    }
}

module.exports = {
    recoverPendingSbpBindings,
};
