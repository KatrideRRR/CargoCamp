const { safeOperationalError } = require("./utils/safeOperationalError");
const socketIo = require("socket.io");
const {
    notifySystemError,
} = require("./services/adminNotificationService");
const {
    Notification,
} = require("./models");

const allowedOrigins =
    require("./config/allowedOrigins");

const {
    authenticateSocket,
    validateSocketSession,
} = require("./middlewares/socketAuth");

const {
    requireChatOrderAccess,
} = require("./services/chatOrderAccess");

const {
    registerChatTypingEvents,
} = require("./services/chatTypingEvents");

let io;

function getIo() {
    return io;
}

async function sendNotifications(userId) {
    if (!io || !userId) return;

    try {
        const unreadNotifications =
            await Notification.findAll({
                where: {
                    userId,
                    isRead: false,
                },

                attributes: [
                    "id",
                    "type",
                    "title",
                    "body",
                    "orderId",
                    "orderType",
                    "messageId",
                    "data",
                    "createdAt",
                ],

                order: [["id", "DESC"]],
            });

        io.to(
            `notifications_${String(userId)}`
        ).emit(
            "new_notification",
            unreadNotifications
        );
    } catch (error) {

        void notifySystemError({
            module: "socket",
            phase: "load_notifications",
            severity: "high",
            error,
            userId,
        });

        console.error(
            "Ошибка отправки уведомлений:",
            safeOperationalError(error)
        );
    }
}

function sendToUser(userId, event, data) {
    if (!io || !userId) return;

    io.to(
        `user_${String(userId)}`
    ).emit(event, data);
}

function sendOrderRequestToUser(
    userId,
    data = {}
) {
    if (!io || !userId) return;

    io.to(
        `user_${String(userId)}`
    ).emit(
        `orderRequest:${String(userId)}`,
        {
            type: "order_request",
            ...data,
        }
    );
}

function initializeSocket(server) {
    io = socketIo(server, {
        cors: {
            origin: allowedOrigins,
            methods: ["GET", "POST"],
            credentials: true,
        },

        transports: [
            "websocket",
            "polling",
        ],
    });

    // Обязательная авторизация до подключения.
    io.use(authenticateSocket);

    io.on("connection", (socket) => {
        const userId = socket.data.userId;
        const scope = socket.data.scope;

        if (scope === "admin") {
            socket.join("admin_notification_updates");
        }


        /*
 * Каждая новая попытка подключения к чату
 * отменяет результаты предыдущих проверок.
 */
        socket.data.chatJoinGeneration = 0;

        const stopTyping =
            registerChatTypingEvents({
                socket,
                userId,
                scope,
                sendToUser,
            });

        /*
         * Личные комнаты определяются сервером.
         * Клиент не выбирает чужой userId.
         */
        if (scope === "user") {
            socket.join(`user_${userId}`);
            socket.join(`notifications_${userId}`);
        }

        /*
         * Повторно проверяем действительность
         * сессии во время долгого соединения.
         *
         * Это позволяет отключить сокет при
         * отзыве сессии или блокировке аккаунта.
         */
        let checkingSession = false;

        const sessionTimer = setInterval(
            async () => {
                if (checkingSession) return;

                checkingSession = true;

                try {
                    const valid =
                        await validateSocketSession(
                            socket.data
                        );

                    if (!valid) {
                        socket.disconnect(true);
                    }
                } catch (error) {

                    void notifySystemError({
                        module: "socket",
                        phase: "session_validation",
                        severity: "high",
                        error,
                        userId,
                    });

                    console.error(
                        "Socket session validation error:",
                        safeOperationalError(error)
                    );

                    socket.disconnect(true);
                } finally {
                    checkingSession = false;
                }
            },
            60 * 1000
        );

        sessionTimer.unref?.();

        /*
         * Совместимость со старым названием
         * события. Переданный userId игнорируем.
         */
        socket.on("register", () => {
            if (scope !== "user") return;

            socket.join(`user_${userId}`);
            socket.join(`notifications_${userId}`);
        });

        /*
         * Подписка на личные уведомления.
         * Нельзя выбрать чужого пользователя.
         */
        socket.on(
            "subscribeToNotifications",
            () => {
                if (scope !== "user") {
                    return;
                }

                socket.join(
                    `notifications_${userId}`
                );

                /*
                 * При открытии приложения
                 * или восстановлении соединения
                 * отправляем актуальные непрочитанные
                 * уведомления из MySQL.
                 */
                void sendNotifications(userId);
            }
        );

        /*
         * Административная поддержка.
         *
         * Только администратор с действительной
         * административной сессией.
         */
        socket.on(
            "subscribeAdminSupport",
            () => {
                if (scope !== "admin") {
                    return;
                }

                socket.join("admins");
            }
        );

        /*
         * Личный чат поддержки.
         *
         * ID из события не используется.
         */
        socket.on(
            "subscribeSupportChat",
            () => {
                if (scope !== "user") {
                    return;
                }

                socket.join(
                    `support_user_${userId}`
                );
            }
        );

        socket.on(
            "unsubscribeSupportChat",
            () => {
                if (scope !== "user") {
                    return;
                }

                socket.leave(
                    `support_user_${userId}`
                );
            }
        );

        /*
         * Подписка на чат заказа.
         */
        socket.on(
            "joinChat",
            async (payload = {}, acknowledge) => {
                const reply = (result) => {
                    if (
                        typeof acknowledge === "function"
                    ) {
                        acknowledge(result);
                    }
                };

                if (scope !== "user") {
                    reply({
                        ok: false,
                        message: "Доступ запрещён",
                    });
                    return;
                }

                const joinGeneration =
                    ++socket.data.chatJoinGeneration;

                try {
                    const {
                        orderId,
                        orderType = "regular",
                    } = payload || {};

                    const access =
                        await requireChatOrderAccess({
                            orderId,
                            orderType,
                            userId,
                        });

                    /*
 * Пока MySQL проверяла доступ,
 * пользователь мог открыть другой чат
 * или выйти из текущего.
 *
 * Запоздавший результат использовать нельзя.
 */
                    if (
                        !socket.connected ||
                        joinGeneration !==
                        socket.data.chatJoinGeneration
                    ) {
                        reply({
                            ok: false,
                            message: "Запрос подписки устарел",
                        });

                        return;
                    }

                    const nextRoom =
                        `chat_${access.orderType}_${access.orderId}`;

                    const previousRoom =
                        socket.data.activeChatRoom;

                    if (
                        previousRoom &&
                        previousRoom !== nextRoom
                    ) {
                        stopTyping();
                        socket.leave(previousRoom);
                    }

                    socket.join(nextRoom);

                    socket.data.activeChatRoom =
                        nextRoom;

                    reply({
                        ok: true,
                        orderId: access.orderId,
                        orderType: access.orderType,
                    });
                } catch (error) {

                    if (!error?.status || error.status >= 500) {
                        void notifySystemError({
                            module: "socket",
                            phase: "join_chat",
                            severity: "high",
                            error,
                            userId,
                        });
                    }

                    reply({
                        ok: false,
                        message:
                            error.status === 400
                                ? "Некорректный заказ"
                                : "Нет доступа к чату",
                    });
                }
            }
        );

        /*
         * Выход из комнаты открытого чата.
         */
        socket.on("leaveChat", () => {

            socket.data.chatJoinGeneration += 1;

            stopTyping();

            const room =
                socket.data.activeChatRoom;

            if (!room) return;

            socket.leave(room);

            socket.data.activeChatRoom = null;
        });

        /*
         * Пометка уведомлений прочитанными.
         *
         * Используем только ID пользователя,
         * установленный при авторизации.
         */
        socket.on(
            "markAsRead",
            async (payload = {}) => {
                if (scope !== "user") {
                    return;
                }

                try {
                    const {
                        orderId,
                        orderType = "regular",
                    } = payload || {};

                    const access =
                        await requireChatOrderAccess({
                            orderId,
                            orderType,
                            userId,
                        });

                    await Notification.update(
                        {
                            isRead: true,
                        },
                        {
                            where: {
                                userId: access.userId,
                                orderId: access.orderId,
                                orderType: access.orderType,

                                // Отмечаем прочитанными
                                // только уведомления о сообщениях.
                                type: "new_message",

                                isRead: false,
                            },
                        }
                    );

                    await sendNotifications(
                        access.userId
                    );
                } catch (error) {
                    if (error.status && error.status < 500) return;
                    console.error(
                        "Ошибка обновления уведомлений:",
                        safeOperationalError(error)
                    );

                    void notifySystemError({
                        module: "socket",
                        phase: "mark_notifications_read",
                        severity: "normal",
                        error,
                        userId,
                    });

                }
            }
        );

        // Прочтение конкретных событий активного заказа.
        socket.on(
            "markOrderNotificationsRead",
            async (payload = {}, acknowledge) => {
                if (scope !== "user") return;

                const reply = (result) => {
                    if (typeof acknowledge === "function") {
                        acknowledge(result);
                    }
                };

                try {
                    const ids = Array.isArray(payload.ids)
                        ? [...new Set(
                            payload.ids
                                .map(String)
                                .filter(id => /^[1-9][0-9]*$/.test(id))
                        )].slice(0, 100)
                        : [];

                    if (!ids.length) {
                        return reply({ ok: false });
                    }

                    const access = await requireChatOrderAccess({
                        orderId: payload.orderId,
                        orderType: "regular",
                        userId,
                    });

                    const allowedTypes = [
                        "order_change_proposed",
                        "order_change_approve",
                        "order_change_reject",
                        "order_change_cancel",
                        "order_change_agreement_created",
                        "assignment_signing_requested",
                        "order_completion_requested",
                        "order_completion_reminder",
                        "dispute_opened",
                    ];

                    await Notification.update(
                        { isRead: true },
                        {
                            where: {
                                id: ids,
                                userId: access.userId,
                                orderId: access.orderId,
                                orderType: "regular",
                                type: allowedTypes,
                                isRead: false,
                            },
                        }
                    );

                    await sendNotifications(access.userId);

                    reply({ ok: true });

                } catch (error) {
                    console.error(
                        "Order notification read error:",
                        safeOperationalError(error)
                    );

                    reply({ ok: false });
                }
            }
        );

        socket.on("disconnect", () => {
            socket.data.chatJoinGeneration += 1;

            stopTyping();

            clearInterval(sessionTimer);
        });
    });

    return io;
}

module.exports = {
    initializeSocket,
    sendNotifications,
    sendToUser,
    sendOrderRequestToUser,
    getIo,
};