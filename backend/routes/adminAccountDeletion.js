"use strict";

const express = require("express");
const { QueryTypes } = require("sequelize");

const {
    authMiddleware,
    adminMiddleware,
} = require("../middlewares/adminAuth");

const {
    sequelize,
    User,
    ActionLog,
} = require("../models");

const router = express.Router();

router.use(authMiddleware, adminMiddleware);

const STATUSES = new Set([
    "requested",
    "processing",
    "completed",
    "rejected",
]);

function validId(value) {
    return typeof value === "string"
        && /^[1-9]\d{0,19}$/.test(value)
        && BigInt(value) <= 18446744073709551615n;
}

router.get("/", async (req, res) => {
    try {
        const { status } = req.query;

        if (
            status !== undefined &&
            !STATUSES.has(status)
        ) {
            return res.status(400).json({
                message: "Некорректный статус",
            });
        }

        const limit = Number(req.query.limit ?? 50);
        const offset = Number(req.query.offset ?? 0);

        if (
            !Number.isSafeInteger(limit) ||
            limit < 1 ||
            limit > 100 ||
            !Number.isSafeInteger(offset) ||
            offset < 0 ||
            offset > 1000000
        ) {
            return res.status(400).json({
                message: "Некорректная пагинация",
            });
        }

        const where = status
            ? "WHERE r.status = :status"
            : "";

        const replacements = {
            limit,
            offset,
            ...(status ? { status } : {}),
        };

        const requests = await sequelize.query(`
            SELECT
                CAST(r.id AS CHAR) AS id,
                r.user_id,
                r.status,
                r.requested_at,
                r.processed_at,
                u.username
            FROM account_deletion_requests r
            LEFT JOIN users u ON u.id = r.user_id
            ${where}
            ORDER BY r.requested_at DESC, r.id DESC
            LIMIT :limit OFFSET :offset
        `, {
            replacements,
            type: QueryTypes.SELECT,
        });

        const [summary] = await sequelize.query(`
            SELECT
                COUNT(*) AS total,
                COALESCE(SUM(status = 'requested'), 0)
                    AS requested,
                COALESCE(SUM(status = 'processing'), 0)
                    AS processing,
                COALESCE(SUM(status = 'completed'), 0)
                    AS completed,
                COALESCE(SUM(status = 'rejected'), 0)
                    AS rejected
            FROM account_deletion_requests
        `, {
            type: QueryTypes.SELECT,
        });

        return res.json({
            success: true,
            requests,
            summary,
            limit,
            offset,
        });

    } catch (error) {
        console.error(
            "Admin account deletion list:",
            error.name
        );

        return res.status(500).json({
            message: "Не удалось получить заявления",
        });
    }
});

router.post("/:id/process", async (req, res) => {
    const id = req.params.id;

    if (!validId(id)) {
        return res.status(400).json({
            message: "Некорректный ID заявления",
        });
    }

    try {
        const result = await sequelize.transaction(
            async transaction => {
                const [request] = await sequelize.query(`
                    SELECT
                        CAST(id AS CHAR) AS id,
                        user_id,
                        status,
                        processing_admin_id
                    FROM account_deletion_requests
                    WHERE id = :id
                    FOR UPDATE
                `, {
                    replacements: { id },
                    type: QueryTypes.SELECT,
                    transaction,
                });

                if (!request) {
                    return {
                        code: 404,
                        message: "Заявление не найдено",
                    };
                }

                if (!["requested", "processing"].includes(
                    request.status
                )) {
                    return {
                        code: 409,
                        message: "Заявление уже рассмотрено",
                    };
                }

                const user = await User.findByPk(
                    request.user_id,
                    { transaction }
                );

                if (!user || user.role === "admin") {
                    return {
                        code: 409,
                        message: "Обработка недоступна",
                    };
                }

                const {
                    claimResourceTask,
                    completeResourceTask,
                } = require(
                    "../services/adminResourceTaskWorkflow"
                );

                const task = await claimResourceTask({
                    taskType: "account_deletion",
                    resourceType: "account_deletion_request",
                    resourceId: id,
                    title: "Рассмотреть заявление на удаление аккаунта",
                    adminId: req.user.id,
                    sessionId: String(req.adminSession.id),
                    legacyOwnerId:
                        request.processing_admin_id ?? null,
                    transaction,
                });

                if (
                    request.status === "processing" &&
                    request.processing_admin_id != null
                ) {
                    return {
                        code: 200,
                        alreadyProcessing: true,
                    };
                }

                await sequelize.query(`
                    UPDATE account_deletion_requests
                    SET
                    status = 'processing',
                    processing_started_at = CURRENT_TIMESTAMP(3),
                    processing_admin_id = :processingAdminId
                    WHERE id = :id
                `, {
                    replacements: { id, processingAdminId: req.user.id },
                    transaction,
                });

                await ActionLog.create({
                    actorUserId: req.user.id,
                    actorRole: "admin",
                    actionType: "account_deletion_processing",
                    entityType: "user",
                    entityId: request.user_id,
                    severity: "info",
                    success: true,
                    meta: {
                        requestId: id,
                        previousStatus: "requested",
                        nextStatus: "processing",
                    },
                }, {
                    transaction,
                });

                return {
                    code: 200,
                    alreadyProcessing: false,
                };
            }
        );

        if (result.code !== 200) {
            return res.status(result.code).json({
                success: false,
                message: result.message,
            });
        }

        return res.json({
            success: true,
            status: "processing",
            alreadyProcessing: result.alreadyProcessing,
        });

    } catch (error) {
        if ([400, 401, 403, 404, 409].includes(error.status)) {
            return res.status(error.status).json({
                success: false,
                code: error.code,
                message: error.message,
            });
        }

        console.error(
            "Admin account deletion processing:",
            error.name
        );

        return res.status(500).json({
            message: "Не удалось обработать заявление",
        });
    }
});

router.get("/:id/inspection", async (req, res) => {
    try {
        const {
            inspectDeletionRequest,
        } = require("../services/accountDeletionService");

        const inspection =
            await inspectDeletionRequest({
                requestId: req.params.id,
            });

        return res.json({
            success: true,
            inspection,
        });
    } catch (error) {
        const status = [400, 404, 409].includes(
            error.status
        ) ? error.status : 500;

        if (status === 500) {
            console.error(
                "Account deletion inspection failed"
            );
        }

        return res.status(status).json({
            success: false,
            message: status === 500
                ? "Не удалось проверить заявление"
                : error.message,
        });
    }
});


router.post("/:id/execute", async (req, res) => {
    if (!validId(req.params.id)) {
        return res.status(400).json({
            success: false,
            message: "Некорректный ID заявления",
        });
    }

    if (req.body?.confirmed !== true) {
        return res.status(400).json({
            success: false,
            message: "Подтвердите удаление аккаунта",
        });
    }

    try {
        const {
            executeAccountDeletion,
        } = require(
            "../services/accountDeletionExecutionService"
        );

        // Require ownership before irreversible execution.
        await sequelize.transaction(async transaction => {
            const [request] = await sequelize.query(`
                SELECT status, processing_admin_id
                FROM account_deletion_requests
                WHERE id = :id
                FOR UPDATE
            `, {
                replacements: { id: req.params.id },
                type: QueryTypes.SELECT,
                transaction,
            });

            if (!request) {
                throw Object.assign(
                    new Error("Заявление не найдено"),
                    { status: 404 }
                );
            }

            if (request.status === "completed") {
                return;
            }

            if (request.status !== "processing") {
                throw Object.assign(
                    new Error("Сначала возьмите заявление в обработку"),
                    { status: 409 }
                );
            }

            if (
                String(request.processing_admin_id) !==
                String(req.user.id)
            ) {
                throw Object.assign(
                    new Error("Заявление закреплено за другим администратором"),
                    { status: 403 }
                );
            }

            const {
                claimResourceTask,
            } = require(
                "../services/adminResourceTaskWorkflow"
            );

            await claimResourceTask({
                taskType: "account_deletion",
                resourceType: "account_deletion_request",
                resourceId: req.params.id,
                title: "Рассмотреть заявление на удаление аккаунта",
                adminId: req.user.id,
                sessionId: String(req.adminSession.id),
                legacyOwnerId: request.processing_admin_id,
                transaction,
            });
        });

        const result = await executeAccountDeletion({
            requestId: req.params.id,
            adminId: req.user.id,
            io: req.app.locals.io,
        });

        const status = result.completed
            || result.alreadyCompleted
            ? 200
            : result.requiresReview
                || result.executionInProgress
                || result.retryRequired
                ? 409
                : 202;

        return res.status(status).json({
            success: status === 200,
            result: {
                requestId: req.params.id,
                state: result.state,
                completed: Boolean(
                    result.completed ||
                    result.alreadyCompleted
                ),
                stage: result.stage,
                requiresReview:
                    Boolean(result.requiresReview),
                retryRequired:
                    Boolean(result.retryRequired),
                executionInProgress:
                    Boolean(result.executionInProgress),
                issues: result.issues ||
                    result.eligibility?.issues || [],
            },
        });
    } catch (error) {
        const status = [400, 401, 403, 404, 409].includes(
            error.status
        ) ? error.status : 500;

        if (status === 500) {
            console.error(
                "Account deletion execution failed:",
                error.name
            );
        }

        return res.status(status).json({
            success: false,
            message: status === 500
                ? "Не удалось завершить удаление. Проверьте состояние заявления."
                : error.message,
        });
    }
});

router.post("/:id/reject", async (req, res) => {
    const id = req.params.id;

    if (!validId(id)) {
        return res.status(400).json({
            success: false,
            message: "Некорректный ID заявления",
        });
    }

    const reason = typeof req.body?.reason === "string"
        ? req.body.reason.trim()
        : "";

    if (!reason || reason.length > 1000) {
        return res.status(400).json({
            success: false,
            message: "Укажите причину отклонения до 1000 символов",
        });
    }

    try {
        const result = await sequelize.transaction(
            async transaction => {
                const [owner] = await sequelize.query(`
                    SELECT user_id
                    FROM account_deletion_requests
                    WHERE id = :id
                `, {
                    replacements: { id },
                    type: QueryTypes.SELECT,
                    transaction,
                });

                if (!owner) {
                    return { code: 404 };
                }

                const user = await User.findByPk(
                    owner.user_id,
                    {
                        transaction,
                        lock: transaction.LOCK.UPDATE,
                    }
                );

                const [request] = await sequelize.query(`
                    SELECT status, processing_admin_id
                    FROM account_deletion_requests
                    WHERE id = :id
                      AND user_id = :userId
                    FOR UPDATE
                `, {
                    replacements: {
                        id,
                        userId: owner.user_id,
                    },
                    type: QueryTypes.SELECT,
                    transaction,
                });

                if (
                    !user ||
                    user.role === "admin" ||
                    user.accountDeletionState !== "active" ||
                    !request
                ) {
                    return { code: 409 };
                }

                if (request.status === "rejected") {
                    return {
                        code: 200,
                        alreadyRejected: true,
                    };
                }

                if (!["requested", "processing"].includes(
                    request.status
                )) {
                    return { code: 409 };
                }

                const {
                    claimResourceTask,
                    completeResourceTask,
                } = require(
                    "../services/adminResourceTaskWorkflow"
                );

                const task = await claimResourceTask({
                    taskType: "account_deletion",
                    resourceType: "account_deletion_request",
                    resourceId: id,
                    title: "Рассмотреть заявление на удаление аккаунта",
                    adminId: req.user.id,
                    sessionId: String(req.adminSession.id),
                    legacyOwnerId:
                        request.processing_admin_id ?? null,
                    transaction,
                });

                await sequelize.query(`
                    UPDATE account_deletion_requests
                    SET status = 'rejected',
                        review_note = :reason,
                        processed_at = CURRENT_TIMESTAMP(3),
                        processed_by_admin_id = :adminId
                    WHERE id = :id
                      AND user_id = :userId
                `, {
                    replacements: {
                        id,
                        reason,
                        adminId: req.user.id,
                        userId: user.id,
                    },
                    transaction,
                });

                await ActionLog.create({
                    actorUserId: req.user.id,
                    actorRole: "admin",
                    actionType: "account_deletion_rejected",
                    entityType: "user",
                    entityId: user.id,
                    severity: "info",
                    success: true,
                    meta: {
                        requestId: id,
                        previousStatus: request.status,
                        nextStatus: "rejected",
                    },
                }, {
                    transaction,
                });

                await completeResourceTask({
                    task,
                    adminId: req.user.id,
                    sessionId: String(req.adminSession.id),
                    resolution: reason,
                    transaction,
                });

                return {
                    code: 200,
                    alreadyRejected: false,
                };
            }
        );

        if (result.code !== 200) {
            return res.status(result.code).json({
                success: false,
                message: result.code === 404
                    ? "Заявление не найдено"
                    : "Отклонение заявления недоступно",
            });
        }

        return res.json({
            success: true,
            status: "rejected",
            alreadyRejected: result.alreadyRejected,
        });
    } catch (error) {
        if ([400, 401, 403, 404, 409].includes(error.status)) {
            return res.status(error.status).json({
                success: false,
                code: error.code,
                message: error.message,
            });
        }

        console.error(
            "Account deletion rejection failed:",
            error.name
        );

        return res.status(500).json({
            success: false,
            message: "Не удалось отклонить заявление",
        });
    }
});

module.exports = router;
