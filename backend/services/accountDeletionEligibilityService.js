"use strict";

const { Op, QueryTypes } = require("sequelize");

const {
    User,
    Order,
    ExpressOrder,
    Dispute,
    sequelize,
} = require("../models");

const REGULAR_TERMINAL_STATUSES = [
    "completed",
    "expired",
];

const EXPRESS_TERMINAL_STATUSES = [
    "completed",
    "cancelled",
];

async function inspectAccountDeletion({
    userId,
    transaction,
}) {
    const user = await User.findByPk(userId, {
        transaction,
    });

    if (!user || user.role === "admin") {
        throw new Error("Account deletion unavailable");
    }

    const regularOrders = await Order.count({
        where: {
            [Op.or]: [
                { userId },
                { creatorId: userId },
                { executorId: userId },
            ],
            [Op.and]: [
                {
                    [Op.or]: [
                        {
                            status: {
                                [Op.notIn]:
                                    REGULAR_TERMINAL_STATUSES,
                            },
                        },
                        {
                            dealStatus: {
                                [Op.in]: [
                                    "waiting_payment",
                                    "funds_held",
                                ],
                            },
                        },
                        { status: null },
                    ],
                },
            ],
        },
        transaction,
    });

    const expressOrders = await ExpressOrder.count({
        where: {
            [Op.or]: [
                { creatorId: userId },
                { executorId: userId },
            ],
            [Op.and]: [
                {
                    [Op.or]: [
                        {
                            status: {
                                [Op.notIn]:
                                    EXPRESS_TERMINAL_STATUSES,
                            },
                        },
                        { dealStatus: "funds_held" },
                    ],
                },
            ],
        },
        transaction,
    });

    const debt = Number(user.debt || 0);

    const issues = [];

    if (regularOrders > 0) {
        issues.push({
            code: "REGULAR_ORDERS",
            count: regularOrders,
            message:
                "Есть незавершённые обычные заказы или расчёты",
        });
    }

    if (expressOrders > 0) {
        issues.push({
            code: "EXPRESS_ORDERS",
            count: expressOrders,
            message:
                "Есть незавершённые экспресс-заказы или расчёты",
        });
    }

    if (debt > 0) {
        issues.push({
            code: "OUTSTANDING_DEBT",
            amount: debt,
            message:
                "Имеется задолженность пользователя",
        });
    }

    const disputes = await Dispute.count({
        where: {
            [Op.or]: [
                { openedById: userId },
                { creatorId: userId },
                { executorId: userId },
            ],
            status: {
                [Op.notIn]: ["resolved", "closed"],
            },
        },
        transaction,
    });

    if (disputes > 0) {
        issues.push({
            code: "OPEN_DISPUTES",
            count: disputes,
            message: "Имеются незавершённые споры",
        });
    }

    const checks = [
        {
            code: "PREMIUM_PAYMENTS",
            message: "Незавершённые платежи Premium",
            sql: `
                SELECT COUNT(*) AS count
                FROM premium_payment_intents
                WHERE user_id = :userId
                  AND payment_status NOT IN (
                      'succeeded', 'failed'
                  )
            `,
        },
        {
            code: "DEBT_PAYMENTS",
            message: "Платежи задолженности требуют сверки",
            sql: `
                SELECT COUNT(*) AS count
                FROM debt_payment_intents
                WHERE user_id = :userId
                  AND payment_status NOT IN (
                      'succeeded', 'failed'
                  )
            `,
        },
        {
            code: "COMMISSION_CHARGES",
            message: "Незавершённые списания комиссии",
            sql: `
                SELECT COUNT(*) AS count
                FROM commission_charge_attempts
                WHERE user_id = :userId
                  AND status IN (
                      'prepared',
                      'initiated',
                      'pending',
                      'unknown'
                  )
            `,
        },
        {
            code: "PROMOTION_PAYMENTS",
            message: "Платежи продвижения требуют сверки",
            sql: `
                SELECT COUNT(*) AS count
                FROM promotion_payment_intents
                WHERE user_id = :userId
                  AND (
                      state = 'creating'
                      OR (
                          payment_id IS NOT NULL
                          AND (
                              payment_status IS NULL
                              OR payment_status NOT IN (
                                  'CONFIRMED',
                                  'CANCELED',
                                  'REJECTED',
                                  'DEADLINE_EXPIRED',
                                  'REFUNDED'
                              )
                          )
                      )
                  )
            `,
        },
        {
            code: "GUARANTEE_PAYOUTS",
            message: "Незавершённые гарантийные выплаты",
            sql: `
                SELECT COUNT(*) AS count
                FROM guarantee_payouts p
                JOIN guarantee_financial_snapshots s
                  ON s.id = p.snapshot_id
                WHERE (
                    p.executor_id = :userId
                    OR s.creator_id = :userId
                )
                  AND p.status NOT IN (
                      'paid', 'cancelled'
                  )
            `,
        },
        {
            code: "CARD_BINDINGS",
            message: "Незавершённые привязки карт",
            sql: `
                SELECT COUNT(*) AS count
                FROM tbank_card_bind_attempts
                WHERE user_id = :userId
                  AND confirmed = 0
            `,
        },
        {
            code: "SBP_BINDINGS",
            message: "Незавершённые привязки СБП",
            sql: `
                SELECT COUNT(*) AS count
                FROM tbank_sbp_binding_intents
                WHERE user_id = :userId
                  AND status IN ('creating', 'pending')
            `,
        },
    ];

    const financialChecks = {};

    for (const check of checks) {
        const [row] = await sequelize.query(
            check.sql,
            {
                replacements: { userId },
                type: QueryTypes.SELECT,
                transaction,
            }
        );

        const count = Number(row?.count);

        if (!Number.isSafeInteger(count) || count < 0) {
            throw new Error(
                "Invalid financial inspection result"
            );
        }

        financialChecks[check.code] = count;

        if (count > 0) {
            issues.push({
                code: check.code,
                count,
                message: check.message,
            });
        }
    }

    return {
        userId: user.id,
        disputes,
        financialChecks,
        accountState: user.accountDeletionState,
        regularOrders,
        expressOrders,
        debt,
        issues,
        requiresReview: issues.length > 0,
    };
}

module.exports = {
    inspectAccountDeletion,
};
