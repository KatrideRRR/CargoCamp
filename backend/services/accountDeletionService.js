"use strict";

const { QueryTypes } = require("sequelize");

const {
    sequelize,
    User,
    ActionLog,
    AuthSession,
    PushToken,
    PepEnrollment,
} = require("../models");

const {
    inspectAccountDeletion,
} = require("./accountDeletionEligibilityService");

const {
    inspectAccountDocumentRetention,
} = require("./accountDeletionRetentionService");

const {
    terminateAccountAccess,
} = require("./accountDeletionAccessService");

const {
    revokeAccountSignature,
} = require("./accountDeletionSignatureService");

const {
    revokeAccountPaymentMethods,
} = require("./accountDeletionPaymentService");

const {
    enqueueAccountProfileFiles,
    processAccountFileCleanup,
} = require("./accountDeletionFileService");

const {
    anonymizeAccountProfile,
} = require("./accountDeletionProfileService");

const {
    disconnectAccountSockets,
} = require("./accountDeletionAccessService");

function fail(message, status = 409) {
    return Object.assign(
        new Error(message),
        { status }
    );
}

function validateRequestId(value) {
    const id = String(value ?? "");

    if (
        !/^[1-9]\d{0,19}$/.test(id) ||
        BigInt(id) > 18446744073709551615n
    ) {
        throw fail(
            "Некорректный ID заявления",
            400
        );
    }

    return id;
}

async function inspectDeletionRequest({
    requestId,
}) {
    const id = validateRequestId(requestId);

    return sequelize.transaction(
        async transaction => {
            const requests = await sequelize.query(`
                SELECT
                    CAST(id AS CHAR) AS id,
                    user_id,
                    status,
                    requested_at,
                    processing_started_at,
                    processing_admin_id,
                    processed_at,
                    processed_by_admin_id
                FROM account_deletion_requests
                WHERE id = :requestId
                LIMIT 1
            `, {
                replacements: { requestId: id },
                type: QueryTypes.SELECT,
                transaction,
            });

            const request = requests[0];

            if (!request) {
                throw fail(
                    "Заявление не найдено",
                    404
                );
            }

            const user = await User.findByPk(
                request.user_id,
                {
                    transaction,
                    attributes: [
                        "id",
                        "role",
                        "accountDeletionState",
                        "accountDeletedAt",
                    ],
                }
            );

            if (!user || user.role === "admin") {
                throw fail(
                    "Удаление аккаунта недоступно"
                );
            }

            const eligibility =
                await inspectAccountDeletion({
                    userId: user.id,
                    transaction,
                });

            const retention =
                await inspectAccountDocumentRetention({
                    userId: user.id,
                    transaction,
                });

            const terminalRequest = [
                "completed",
                "rejected",
            ].includes(request.status);

            return {
                request: {
                    id: request.id,
                    userId: request.user_id,
                    status: request.status,
                    requestedAt: request.requested_at,
                    processingStartedAt:
                        request.processing_started_at,
                    processingAdminId:
                        request.processing_admin_id,
                    processedAt:
                        request.processed_at,
                    processedByAdminId:
                        request.processed_by_admin_id,
                },

                account: {
                    id: user.id,
                    state: user.accountDeletionState,
                    deletedAt: user.accountDeletedAt,
                },

                eligibility,
                retention,

                terminalRequest,

                requiresReview:
                    eligibility.requiresReview ||
                    retention.requiresReview,

                executionAvailable:
                    request.status === "processing" &&
                    (
                        user.accountDeletionState === "deleting" ||
                        (
                            user.accountDeletionState === "active" &&
                            !eligibility.requiresReview &&
                            !retention.requiresReview
                        )
                    ),
            };
        }
    );
}

async function beginAccountDeletion({
    requestId,
    adminId,
}) {
    const id = validateRequestId(requestId);

    if (
        !Number.isSafeInteger(Number(adminId)) ||
        Number(adminId) <= 0
    ) {
        throw fail(
            "Некорректный ID администратора",
            400
        );
    }

    return sequelize.transaction(
        async transaction => {
            const owners = await sequelize.query(`
                SELECT user_id
                FROM account_deletion_requests
                WHERE id = :requestId
            `, {
                replacements: { requestId: id },
                type: QueryTypes.SELECT,
                transaction,
            });

            if (owners.length !== 1) {
                throw fail(
                    "Заявление не найдено",
                    404
                );
            }

            const userId = owners[0].user_id;

            // Сначала блокируем пользователя,
            // затем заявление.
            const user = await User.findByPk(
                userId,
                {
                    transaction,
                    lock: transaction.LOCK.UPDATE,
                }
            );

            if (!user || user.role === "admin") {
                throw fail(
                    "Удаление аккаунта недоступно"
                );
            }

            const requests = await sequelize.query(`
                SELECT
                    CAST(id AS CHAR) AS id,
                    user_id,
                    status
                FROM account_deletion_requests
                WHERE id = :requestId
                  AND user_id = :userId
                FOR UPDATE
            `, {
                replacements: {
                    requestId: id,
                    userId,
                },
                type: QueryTypes.SELECT,
                transaction,
            });

            const request = requests[0];

            if (!request) {
                throw fail(
                    "Заявление не найдено",
                    404
                );
            }

            if (
                request.status === "completed" &&
                user.accountDeletionState === "deleted"
            ) {
                return {
                    requestId: id,
                    userId,
                    state: "deleted",
                    completed: true,
                    alreadyCompleted: true,
                };
            }

            if (request.status !== "processing") {
                throw fail(
                    "Заявление не принято в обработку"
                );
            }

            if (
                user.accountDeletionState === "deleting"
            ) {
                return {
                    requestId: id,
                    userId,
                    state: "deleting",
                    alreadyStarted: true,
                };
            }

            if (user.accountDeletionState !== "active") {
                throw fail(
                    "Некорректное состояние аккаунта"
                );
            }

            const eligibility =
                await inspectAccountDeletion({
                    userId,
                    transaction,
                });

            const retention =
                await inspectAccountDocumentRetention({
                    userId,
                    transaction,
                });

            if (
                eligibility.requiresReview ||
                retention.requiresReview
            ) {
                return {
                    requestId: id,
                    userId,
                    state: "active",
                    started: false,
                    requiresReview: true,
                    eligibility,
                    retention,
                };
            }

            await terminateAccountAccess({
                userId,
                adminId: Number(adminId),
                requestId: id,
                transaction,
            });

            await revokeAccountSignature({
                userId,
                adminId: Number(adminId),
                requestId: id,
                transaction,
            });

            return {
                requestId: id,
                userId,
                state: "deleting",
                started: true,
                alreadyStarted: false,
            };
        }
    );
}

async function continueAccountDeletion({
    requestId,
    adminId,
    io,
}) {
    const started = await beginAccountDeletion({
        requestId,
        adminId,
    });

    if (started.alreadyCompleted) {
        return started;
    }

    if (started.state !== "deleting") {
        return started;
    }

    const id = started.requestId;
    const userId = started.userId;

    // Выполняется после commit транзакции.
    disconnectAccountSockets(io, userId);

    const paymentCleanup =
        await revokeAccountPaymentMethods({
            userId,
        });

    if (!paymentCleanup.completed) {
        return {
            requestId: id,
            userId,
            state: "deleting",
            completed: false,
            stage: "payment_cleanup",
            retryRequired: true,
            paymentCleanup,
        };
    }

    const profileCleanup =
        await sequelize.transaction(
            async transaction => {
                const user = await User.findByPk(
                    userId,
                    {
                        transaction,
                        lock: transaction.LOCK.UPDATE,
                    }
                );

                if (
                    !user ||
                    user.role === "admin" ||
                    user.accountDeletionState !== "deleting"
                ) {
                    throw fail(
                        "Некорректное состояние аккаунта"
                    );
                }

                const requests = await sequelize.query(`
                    SELECT status
                    FROM account_deletion_requests
                    WHERE id = :requestId
                      AND user_id = :userId
                    FOR UPDATE
                `, {
                    replacements: {
                        requestId: id,
                        userId,
                    },
                    type: QueryTypes.SELECT,
                    transaction,
                });

                if (
                    requests.length !== 1 ||
                    requests[0].status !== "processing"
                ) {
                    throw fail(
                        "Заявление не находится в обработке"
                    );
                }

                await sequelize.query(`
                    UPDATE account_deletion_requests
                    SET payment_cleanup_at = COALESCE(
                        payment_cleanup_at,
                        CURRENT_TIMESTAMP(3)
                    )
                    WHERE id = :requestId
                      AND user_id = :userId
                      AND status = 'processing'
                `, {
                    replacements: {
                        requestId: id,
                        userId,
                    },
                    transaction,
                });

                // Сначала сохраняем сведения о файлах.
                const files =
                    await enqueueAccountProfileFiles({
                        userId,
                        requestId: id,
                        transaction,
                    });

                // Затем очищаем профиль.
                const profile =
                    await anonymizeAccountProfile({
                        userId,
                        transaction,
                    });

                await sequelize.query(`
                    UPDATE account_deletion_requests
                    SET profile_cleanup_at = COALESCE(
                        profile_cleanup_at,
                        CURRENT_TIMESTAMP(3)
                    )
                    WHERE id = :requestId
                      AND user_id = :userId
                      AND status = 'processing'
                `, {
                    replacements: {
                        requestId: id,
                        userId,
                    },
                    transaction,
                });

                return {
                    files,
                    profile,
                };
            }
        );

    // Файловая система обрабатывается
    // только после успешной транзакции.
    const fileCleanup =
        await processAccountFileCleanup({
            userId,
            requestId: id,
        });

    if (fileCleanup.completed) {
        await sequelize.query(`
            UPDATE account_deletion_requests
            SET file_cleanup_at = COALESCE(
                file_cleanup_at,
                CURRENT_TIMESTAMP(3)
            )
            WHERE id = :requestId
              AND user_id = :userId
              AND status = 'processing'
              AND profile_cleanup_at IS NOT NULL
              AND payment_cleanup_at IS NOT NULL
        `, {
            replacements: {
                requestId: id,
                userId,
            },
        });
    }

    return {
        requestId: id,
        userId,
        state: "deleting",
        completed: false,

        stage: fileCleanup.completed
            ? "final_verification"
            : "file_cleanup",

        retryRequired: !fileCleanup.completed,

        paymentCleanup,
        profileCleanup,
        fileCleanup,
    };
}

async function finalizeAccountDeletion({
    requestId,
    adminId,
}) {
    const id = validateRequestId(requestId);

    if (
        !Number.isSafeInteger(Number(adminId)) ||
        Number(adminId) <= 0
    ) {
        throw fail(
            "Некорректный ID администратора",
            400
        );
    }

    return sequelize.transaction(
        async transaction => {
            const owners = await sequelize.query(`
                SELECT user_id
                FROM account_deletion_requests
                WHERE id = :requestId
            `, {
                replacements: { requestId: id },
                type: QueryTypes.SELECT,
                transaction,
            });

            if (owners.length !== 1) {
                throw fail(
                    "Заявление не найдено",
                    404
                );
            }

            const userId = owners[0].user_id;

            const user = await User.findByPk(
                userId,
                {
                    transaction,
                    lock: transaction.LOCK.UPDATE,
                }
            );

            if (!user || user.role === "admin") {
                throw fail(
                    "Удаление аккаунта недоступно"
                );
            }

            const requests = await sequelize.query(`
                SELECT status
                FROM account_deletion_requests
                WHERE id = :requestId
                  AND user_id = :userId
                FOR UPDATE
            `, {
                replacements: {
                    requestId: id,
                    userId,
                },
                type: QueryTypes.SELECT,
                transaction,
            });

            const request = requests[0];

            if (!request) {
                throw fail(
                    "Заявление не найдено",
                    404
                );
            }

            if (
                request.status === "completed" &&
                user.accountDeletionState === "deleted"
            ) {
                return {
                    requestId: id,
                    userId,
                    state: "deleted",
                    completed: true,
                    alreadyCompleted: true,
                };
            }

            if (
                request.status !== "processing" ||
                user.accountDeletionState !== "deleting"
            ) {
                throw fail(
                    "Некорректное состояние удаления"
                );
            }

            const issues = [];

            const [milestones] = await sequelize.query(`
                SELECT
                    payment_cleanup_at,
                    profile_cleanup_at,
                    file_cleanup_at
                FROM account_deletion_requests
                WHERE id = :requestId
                  AND user_id = :userId
                FOR UPDATE
            `, {
                replacements: {
                    requestId: id,
                    userId,
                },
                type: QueryTypes.SELECT,
                transaction,
            });

            if (!milestones?.payment_cleanup_at) {
                issues.push(
                    "PAYMENT_CLEANUP_NOT_CONFIRMED"
                );
            }

            if (!milestones?.profile_cleanup_at) {
                issues.push(
                    "PROFILE_CLEANUP_NOT_CONFIRMED"
                );
            }

            if (!milestones?.file_cleanup_at) {
                issues.push(
                    "FILE_CLEANUP_NOT_CONFIRMED"
                );
            }

            const eligibility =
                await inspectAccountDeletion({
                    userId,
                    transaction,
                });

            const retention =
                await inspectAccountDocumentRetention({
                    userId,
                    transaction,
                });

            if (eligibility.requiresReview) {
                issues.push("UNRESOLVED_OBLIGATIONS");
            }

            if (retention.requiresReview) {
                issues.push("DOCUMENT_RETENTION_REVIEW");
            }

            if (
                user.phone !== null ||
                user.username !== "Удалённый пользователь" ||
                user.role !== "banned" ||
                user.avatar ||
                user.vehiclePhoto ||
                user.locationAddress ||
                user.locationLat !== null ||
                user.locationLng !== null ||
                user.tbankCardId ||
                user.tbankRebillId ||
                user.yookassa_payment_method_id ||
                user.autoCommissionProvider !== "none" ||
                user.subscription_type !== "standard"
            ) {
                issues.push("PROFILE_NOT_CLEANED");
            }

            const activeSessions =
                await AuthSession.count({
                    where: {
                        userId,
                        revokedAt: null,
                    },
                    transaction,
                });

            if (activeSessions > 0) {
                issues.push("ACTIVE_SESSIONS");
            }

            const pushTokens =
                await PushToken.count({
                    where: { userId },
                    transaction,
                });

            if (pushTokens > 0) {
                issues.push("PUSH_TOKENS_REMAIN");
            }

            const enrollment =
                await PepEnrollment.findOne({
                    where: { userId },
                    transaction,
                });

            if (
                enrollment &&
                !enrollment.revokedAt
            ) {
                issues.push("PEP_NOT_REVOKED");
            }

            const checks = [
                {
                    code: "FILES_NOT_CLEANED",
                    sql: `
                        SELECT COUNT(*) AS count
                        FROM account_deletion_file_cleanup
                        WHERE user_id = :userId
                          AND request_id = :requestId
                          AND status <> 'completed'
                    `,
                },
                {
                    code: "PAYMENT_METHODS_REMAIN",
                    sql: `
                        SELECT COUNT(*) AS count
                        FROM user_payment_methods
                        WHERE user_id = :userId
                          AND (
                              status <> 'revoked'
                              OR provider_rebill_id_encrypted
                                  IS NOT NULL
                              OR account_token_encrypted
                                  IS NOT NULL
                          )
                    `,
                },
                {
                    code: "SAVED_ADDRESSES_REMAIN",
                    sql: `
                        SELECT COUNT(*) AS count
                        FROM express_saved_addresses
                        WHERE user_id = :userId
                    `,
                },
                {
                    code: "PAYMENT_EMAIL_REMAINS",
                    sql: `
                        SELECT COUNT(*) AS count
                        FROM payment_notification_preferences
                        WHERE user_id = :userId
                    `,
                },
                {
                    code: "SBP_CONSENT_ACTIVE",
                    sql: `
                        SELECT COUNT(*) AS count
                        FROM user_sbp_commission_consents
                        WHERE user_id = :userId
                          AND enabled = 1
                    `,
                },
            ];

            for (const check of checks) {
                const [row] = await sequelize.query(
                    check.sql,
                    {
                        replacements: {
                            userId,
                            requestId: id,
                        },
                        type: QueryTypes.SELECT,
                        transaction,
                    }
                );

                const count = Number(row?.count);

                if (
                    !Number.isSafeInteger(count) ||
                    count < 0
                ) {
                    throw new Error(
                        "Invalid final verification result"
                    );
                }

                if (count > 0) {
                    issues.push(check.code);
                }
            }

            if (issues.length > 0) {
                return {
                    requestId: id,
                    userId,
                    state: "deleting",
                    completed: false,
                    stage: "final_verification",
                    requiresReview: true,
                    issues,
                };
            }

            const now = new Date();

            await user.update({
                accountDeletionState: "deleted",
                accountDeletedAt: now,
            }, {
                transaction,
            });

            await sequelize.query(`
                UPDATE account_deletion_requests
                SET
                    status = 'completed',
                    processed_at = :processedAt,
                    processed_by_admin_id = :adminId
                WHERE id = :requestId
                  AND user_id = :userId
                  AND status = 'processing'
            `, {
                replacements: {
                    requestId: id,
                    userId,
                    adminId: Number(adminId),
                    processedAt: now,
                },
                transaction,
            });

            await ActionLog.create({
                actorUserId: Number(adminId),
                actorRole: "admin",
                actionType: "account_deletion_completed",
                entityType: "user",
                entityId: userId,
                severity: "security",
                success: true,
                meta: {
                    requestId: id,
                    nextState: "deleted",
                },
            }, {
                transaction,
            });

            const [task] = await sequelize.query(`
                SELECT
                    CAST(id AS CHAR) AS id,
                    CAST(version AS CHAR) AS version
                FROM admin_tasks
                WHERE active_resource_key = :activeKey
                FOR UPDATE
            `, {
                replacements: {
                    activeKey:
                        `account_deletion:account_deletion_request:${id}`,
                },
                type: QueryTypes.SELECT,
                transaction,
            });

            if (task) {
                const {
                    mutateAdminTask,
                } = require("./adminTaskService");

                await mutateAdminTask({
                    taskId: task.id,
                    expectedVersion: task.version,
                    adminId: Number(adminId),
                    action: "complete",
                    resolution: "Аккаунт успешно удалён",
                    transaction,
                });
            }

            return {
                requestId: id,
                userId,
                state: "deleted",
                completed: true,
                alreadyCompleted: false,
                deletedAt: now,
            };
        }
    );
}

module.exports = {
    finalizeAccountDeletion,
    continueAccountDeletion,
    beginAccountDeletion,
    inspectDeletionRequest,
    validateRequestId,
};
