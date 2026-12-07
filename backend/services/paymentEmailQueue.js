"use strict";

const MIGRATION =
    "049_payment_email_notifications.sql";

function createPaymentEmailStore({
    sequelize,
    QueryTypes,
}) {
    async function discover() {
        // Premium, задолженность и автоматическая комиссия.
        await sequelize.query(`
            INSERT INTO payment_email_notifications (
                provider,
                payment_id,
                user_id,
                purpose,
                amount_kopecks,
                paid_at
            )
            SELECT
                p.provider,
                p.payment_id,
                p.user_id,

                CASE
                    WHEN c.id IS NOT NULL THEN 'commission'
                    ELSE p.purpose
                END,

                p.amount_kopecks,
                p.processed_at

            FROM payment_receipts p

            INNER JOIN schema_migrations m
                ON m.migration = :migration

            LEFT JOIN premium_payment_intents premium
                ON premium.provider = CONVERT(p.provider USING utf8mb4) COLLATE utf8mb4_unicode_ci
                AND premium.provider_payment_id = CONVERT(p.payment_id USING utf8mb4) COLLATE utf8mb4_unicode_ci
                AND premium.user_id = p.user_id
                AND premium.amount_kopecks = p.amount_kopecks
                AND premium.payment_mode = 'saved_card'
                AND premium.payment_status = 'succeeded'
                AND premium.created_at >= m.applied_at
                AND p.purpose = 'premium'

            LEFT JOIN debt_payment_intents d
                ON d.provider = CONVERT(p.provider USING utf8mb4) COLLATE utf8mb4_unicode_ci
                AND d.provider_payment_id = CONVERT(p.payment_id USING utf8mb4) COLLATE utf8mb4_unicode_ci
                AND d.user_id = p.user_id
                AND d.amount_kopecks = p.amount_kopecks
                AND d.payment_mode = 'saved_card'
                AND d.payment_status = 'succeeded'
                AND d.created_at >= m.applied_at
                AND p.purpose = 'debt'

            LEFT JOIN commission_charge_attempts c
                ON c.provider = CONVERT(p.provider USING utf8mb4) COLLATE utf8mb4_unicode_ci
                AND c.provider_payment_id = CONVERT(p.payment_id USING utf8mb4) COLLATE utf8mb4_unicode_ci
                AND c.user_id = p.user_id
                AND c.amount_kopecks = p.amount_kopecks
                AND c.status = 'succeeded'
                AND c.created_at >= m.applied_at
                AND p.purpose = 'debt'

            LEFT JOIN payment_email_notifications e
                ON e.provider = CONVERT(p.provider USING utf8mb4) COLLATE utf8mb4_unicode_ci
                AND e.payment_id = CONVERT(p.payment_id USING utf8mb4) COLLATE utf8mb4_unicode_ci

            WHERE p.provider = 'tbank'
              AND p.processed_at >= m.applied_at
              AND p.amount_kopecks > 0
              AND e.id IS NULL
              AND (
                  premium.id IS NOT NULL
                  OR d.id IS NOT NULL
                  OR c.id IS NOT NULL
              )

            ORDER BY p.id ASC
            LIMIT 100

            ON DUPLICATE KEY UPDATE
                payment_id = payment_email_notifications.payment_id
        `, {
            replacements: {
                migration: MIGRATION,
            },
        });

        // Продвижение: только после фактического
        // подтверждения оплаты и её учёта в заказе.
        await sequelize.query(`
            INSERT INTO payment_email_notifications (
                provider,
                payment_id,
                user_id,
                purpose,
                amount_kopecks,
                paid_at
            )
            SELECT
                p.provider,
                p.payment_id,
                p.user_id,
                'promotion',
                p.amount_kopecks,
                o.promotionPaidAt

            FROM promotion_payment_intents p

            INNER JOIN schema_migrations m
                ON m.migration = :migration

            INNER JOIN orders o
                ON o.id = p.order_id
                AND o.creatorId = p.user_id
                AND o.promotionPaymentId = CONVERT(p.payment_id USING utf8mb4) COLLATE utf8mb4_unicode_ci
                AND o.promotionPaymentProvider = CONVERT(p.provider USING utf8mb4) COLLATE utf8mb4_unicode_ci

            LEFT JOIN payment_email_notifications e
                ON e.provider = CONVERT(p.provider USING utf8mb4) COLLATE utf8mb4_unicode_ci
                AND e.payment_id = CONVERT(p.payment_id USING utf8mb4) COLLATE utf8mb4_unicode_ci

            WHERE p.provider = 'tbank'
              AND p.payment_mode = 'saved'
              AND p.created_at >= m.applied_at
              AND p.amount_kopecks > 0
              AND o.promotionPaidAt >= m.applied_at
              AND e.id IS NULL

            ORDER BY p.order_id ASC
            LIMIT 100

            ON DUPLICATE KEY UPDATE
                payment_id = payment_email_notifications.payment_id
        `, {
            replacements: {
                migration: MIGRATION,
            },
        });
    }

    async function markStale() {
        // При аварийном завершении процесса неизвестно,
        // успел ли SMTP принять письмо.
        // Повторно автоматически его не отправляем.
        await sequelize.query(`
            UPDATE payment_email_notifications
            SET
                status = 'unknown',
                last_error = 'SMTP_RESULT_UNKNOWN'
            WHERE status = 'sending'
              AND claimed_at < DATE_SUB(
                  CURRENT_TIMESTAMP(3),
                  INTERVAL 5 MINUTE
              )
        `);
    }

    async function listPending() {
        return sequelize.query(`
            SELECT id
            FROM payment_email_notifications
            WHERE status = 'pending'
              AND next_attempt_at <= CURRENT_TIMESTAMP(3)
            ORDER BY next_attempt_at ASC, id ASC
            LIMIT 20
        `, {
            type: QueryTypes.SELECT,
        });
    }

    async function claim(id) {
        return sequelize.transaction(async transaction => {
            const rows = await sequelize.query(`
                SELECT *
                FROM payment_email_notifications
                WHERE id = :id
                  AND status = 'pending'
                  AND next_attempt_at <= CURRENT_TIMESTAMP(3)
                FOR UPDATE
            `, {
                replacements: { id },
                transaction,
                type: QueryTypes.SELECT,
            });

            if (rows.length !== 1) {
                return null;
            }

            await sequelize.query(`
                UPDATE payment_email_notifications
                SET
                    status = 'sending',
                    attempts = attempts + 1,
                    claimed_at = CURRENT_TIMESTAMP(3)
                WHERE id = :id
            `, {
                replacements: { id },
                transaction,
            });

            return {
                ...rows[0],
                attempts: Number(rows[0].attempts) + 1,
            };
        });
    }

    async function finish(row, {
        status,
        error = null,
        delay = 0,
    }) {
        const retryDelay = Math.min(
            3600,
            Math.max(0, Math.trunc(Number(delay)) || 0)
        );

        await sequelize.query(`
            UPDATE payment_email_notifications
            SET
                status = :status,

                last_error = :error,

                sent_at = CASE
                    WHEN :status = 'sent'
                    THEN CURRENT_TIMESTAMP(3)
                    ELSE sent_at
                END,

                next_attempt_at = DATE_ADD(
                    CURRENT_TIMESTAMP(3),
                    INTERVAL ${retryDelay} SECOND
                )

            WHERE id = :id
              AND status = 'sending'
              AND attempts = :attempts
        `, {
            replacements: {
                id: row.id,
                attempts: row.attempts,
                status,
                error,
            },
        });
    }

    return {
        discover,
        markStale,
        listPending,
        claim,
        finish,
    };
}

module.exports = {
    createPaymentEmailStore,
};
