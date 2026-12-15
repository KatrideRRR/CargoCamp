const express = require("express");
const router = express.Router();
const { Op } = require("sequelize");
const { authMiddleware, adminMiddleware } = require("../middlewares/adminAuth");
const {
    createSupportMessage,
} = require("../services/supportMessageIdempotency");

const {
    claimResourceTask,
} = require("../services/adminResourceTaskWorkflow");

const {
    notifyUser,
} = require("../services/notificationService");

const {
    sequelize,
    SupportMessage,
    User,
    Notification,
    ActionLog,
} = require("../models");

/**
 * Список чатов поддержки для админки
 * GET /api/admin/support/chats
 */
router.get("/chats", authMiddleware, adminMiddleware, async (req, res) => {
    try {
        const chats = await SupportMessage.findAll({
            attributes: [
                "userId",
                [
                    sequelize.fn("MAX", sequelize.col("SupportMessage.createdAt")),
                    "lastMessageAt",
                ],
                [
                    sequelize.fn(
                        "SUM",
                        sequelize.literal(
                            "CASE WHEN senderRole = 'user' AND isReadByAdmin = false THEN 1 ELSE 0 END"
                        )
                    ),
                    "unreadCount",
                ],
            ],
            include: [
                {
                    model: User,
                    as: "user",
                    attributes: ["id", "username", "phone", "avatar", "role"],                },
            ],
            group: ["SupportMessage.userId", "user.id"],
            order: [[sequelize.literal("lastMessageAt"), "DESC"]],
        });

        res.json(chats);
    } catch (error) {
        console.error("Ошибка получения чатов поддержки:", error);
        res.status(500).json({
            message: "Ошибка получения чатов поддержки",
        });
    }
});

/**
 * Получить сообщения конкретного пользователя
 * GET /api/admin/support/chats/:userId/messages
 */
router.get("/chats/:userId/messages", authMiddleware, adminMiddleware, async (req, res) => {
    try {
        const { userId } = req.params;

        const messages = await SupportMessage.findAll({
            where: { userId },
            order: [["createdAt", "ASC"]],
            include: [
                {
                    model: User,
                    as: "sender",
                    attributes: ["id", "username", "avatar", "role"],
                },
            ],
        });

        res.json(messages);
    } catch (error) {
        console.error("Ошибка получения сообщений поддержки админом:", error);
        res.status(500).json({
            message: "Ошибка получения сообщений поддержки",
        });
    }
});

/**
 * Админ отвечает пользователю
 * POST /api/admin/support/chats/:userId/messages
 */
router.post("/chats/:userId/messages", authMiddleware, adminMiddleware, async (req, res) => {
    try {
        const io = req.app.locals.io;
        const adminId = req.user.id;
        const { userId } = req.params;
        const { text } = req.body;

        if (
            typeof text !== "string" ||
            !text.trim()
        ) {
            return res.status(400).json({
                message: "Сообщение не может быть пустым",
            });
        }

        const user = await User.findByPk(userId);

        if (!user) {
            return res.status(404).json({
                message: "Пользователь не найден",
            });
        }

        const result = await sequelize.transaction(
            async transaction => {
                const lockedUser = await User.findByPk(
                    user.id,
                    {
                        transaction,
                        lock: transaction.LOCK.UPDATE,
                    }
                );

                if (!lockedUser) {
                    throw Object.assign(
                        new Error("Пользователь не найден"),
                        { status: 404 }
                    );
                }

                return createSupportMessage({
                    userId: lockedUser.id,
                    senderId: adminId,
                    senderRole: "admin",
                    text,

                    rawClientMessageId:
                        req.body?.clientMessageId,

                    transaction,

                    beforeCreate: async () => {
                        await claimResourceTask({
                            taskType: "support",
                            resourceType: "support_conversation",
                            resourceId: String(lockedUser.id),
                            title: "Обращение в поддержку",
                            adminId,
                            sessionId: String(req.adminSession.id),
                            transaction,
                        });
                    },
                });
            }
        );

        const message = result.message;
        const fullMessage = result.message;

        if (!result.created) {
            return res.status(200).json(fullMessage);
        }

        try {
            await notifyUser({
                userId: Number(userId),

                type: "support_reply",

                title: "Ответ поддержки",

                body: text.trim().slice(0, 200),

                /*
                 * SupportMessage и Message —
                 * разные таблицы.
                 *
                 * Не записываем ID SupportMessage
                 * в поле messageId, предназначенное
                 * для обычных сообщений.
                 */
                messageId: null,

                data: {
                    support: true,
                    supportMessageId: message.id,
                    url: "/support",
                },
            });
        } catch (error) {
            console.error(
                "Не удалось отправить уведомление поддержки:",
                error
            );
        }

        await ActionLog.create({
            actorUserId: adminId,
            actorRole: "admin",
            actionType: "support_admin_reply_sent",
            entityType: "message",
            entityId: message.id,
            severity: "info",
            success: true,
            meta: {
                supportUserId: Number(userId),
                textLength: text.trim().length,
            },
        }).catch((e) => {
            console.warn("Не удалось записать ActionLog support_admin_reply_sent:", e.message);
        });

        if (io) {
            /*
             * Все пользовательские подключения
             * автоматически входят в user_{id}.
             *
             * Одно сообщение — одна отправка.
             */
            io.to(`user_${userId}`).emit(
                "support:reply",
                {
                    userId,
                    message: fullMessage,
                }
            );

            /*
             * Административные подключения
             * уведомляем отдельно.
             */
            io.to("admins").emit(
                "support:admin_reply",
                {
                    userId,
                    message: fullMessage,
                }
            );
        }

        res.status(201).json(fullMessage);
    } catch (error) {
        const status = [400, 401, 403, 404, 409]
            .includes(error.status)
            ? error.status
            : 500;

        if (status === 500) {
            console.error(
                "Ошибка ответа поддержки:",
                error.code || error.name
            );
        }

        res.status(status).json({
            message: status === 500
                ? "Ошибка ответа поддержки"
                : error.message,
            code: error.code,
        });
    }
});

/**
 * Админ отметил сообщения пользователя прочитанными
 * PATCH /api/admin/support/chats/:userId/read
 */
router.patch(
    "/chats/:userId/read",
    authMiddleware,
    adminMiddleware,
    async (req, res) => {
        try {
            const userId =
                Number(req.params.userId);

            if (
                !Number.isSafeInteger(userId) ||
                userId <= 0
            ) {
                return res.status(400).json({
                    message: "Некорректный пользователь",
                });
            }

            const rawThroughId =
                req.body?.throughId;

            const throughId =
                rawThroughId == null
                    ? null
                    : Number(rawThroughId);

            if (
                throughId !== null &&
                (
                    !Number.isSafeInteger(throughId) ||
                    throughId <= 0
                )
            ) {
                return res.status(400).json({
                    message: "Некорректный throughId",
                });
            }

            const [updated] =
                await SupportMessage.update(
                    {
                        isReadByAdmin: true,
                    },
                    {
                        where: {
                            userId,
                            senderRole: "user",
                            isReadByAdmin: false,

                            ...(throughId
                                ? {
                                    id: {
                                        [Op.lte]: throughId,
                                    },
                                }
                                : {}),
                        },
                    }
                );

            if (updated > 0) {
                req.app.locals.io
                    ?.to(`user_${userId}`)
                    .emit("support:read", {
                        userId,
                        readerRole: "admin",
                        throughId,
                    });
            }

            return res.json({
                success: true,
                updated,
                throughId,
            });
        } catch (error) {
            console.error(
                "Ошибка прочтения поддержки администратором:",
                error
            );

            return res.status(500).json({
                message: "Ошибка обновления прочтения",
            });
        }
    }
);

module.exports = router;