import {
    useCallback,
    useEffect,
    useRef,
    useState,
} from "react";

import axiosInstance from "../utils/axiosInstance";
import { socket } from "../socketClient";
import {
    filterChatMessages,
} from "../utils/chatDisplayData";

import {
    readChatOffline,
    saveChatOffline,
} from "../utils/chatOfflineCache";

const PAGE_SIZE = 100;

/**
 * Объединение сообщений по серверному ID.
 *
 * Socket.IO и HTTP могут доставить одно и то же
 * сообщение, но на экране оно останется одним.
 */
function mergeMessages(previous, incoming) {
    previous = filterChatMessages(previous);
    incoming = filterChatMessages(incoming);

    if (!incoming.length) {
        return previous;
    }

    const byId = new Map();

    for (const message of previous) {
        if (message?.id != null) {
            byId.set(
                String(message.id),
                message
            );
        }
    }

    for (const message of incoming) {
        if (message?.id == null) {
            continue;
        }

        const key = String(message.id);

        const previousMessage = byId.get(key);

        const mergedMessage = {
            ...(previousMessage || {}),
            ...message,
        };

        /*
         * Старый HTTP-ответ не должен
         * удалять уже полученное подтверждение.
         */
        if (
            previousMessage?.readAt &&
            !message.readAt
        ) {
            mergedMessage.readAt =
                previousMessage.readAt;
        }

        byId.set(key, mergedMessage);
    }

    return Array.from(byId.values()).sort((a, b) => {
        const firstTime =
            Date.parse(a.createdAt || a.created_at) || 0;

        const secondTime =
            Date.parse(b.createdAt || b.created_at) || 0;

        if (firstTime !== secondTime) {
            return firstTime - secondTime;
        }

        return Number(a.id) - Number(b.id);
    });
}

export default function useOrderChatSync({
                                             userId,
                                             orderId,
                                             orderType = "regular",
                                         }) {
    const scopeKey =
        `${userId || "none"}:${orderType}:${orderId}`;

    const [state, setState] = useState({
        key: scopeKey,
        messages: [],
        loading: true,
        error: "",
        cursor: 0,
        cacheReady: false,
    });

    const syncRef = useRef(null);

    useEffect(() => {
        if (
            state.key !== scopeKey ||
            !state.cacheReady
        ) {
            return;
        }

        saveChatOffline(scopeKey, {
            messages: state.messages,
            cursor: state.cursor,
        }).catch((error) => {
            console.warn(
                "Не удалось сохранить историю чата:",
                error
            );
        });
    }, [
        scopeKey,
        state.key,
        state.cacheReady,
        state.cursor,
        state.messages,
    ]);

    const messages =
        state.key === scopeKey
            ? state.messages
            : [];

    const loadingMessages =
        state.key !== scopeKey ||
        state.loading;

    const syncError =
        state.key === scopeKey
            ? state.error
            : "";

    /*
     * Добавление сообщения, подтверждённого
     * сервером через POST или Socket.IO.
     */
    const addMessage = useCallback(
        (message) => {
            if (!message?.id) return;

            setState((previous) => {
                if (previous.key !== scopeKey) {
                    return previous;
                }

                return {
                    ...previous,
                    messages: mergeMessages(
                        previous.messages,
                        [message]
                    ),
                };
            });
        },
        [scopeKey]
    );

    /*
     * Ручное обновление чата.
     * Используется при pull-to-refresh
     * и кнопке повторной синхронизации.
     */
    const refreshMessages = useCallback(
        () => {
            return (
                syncRef.current?.() ||
                Promise.resolve()
            );
        },
        []
    );

    useEffect(() => {
        if (!userId || !orderId) {
            return;
        }

        let disposed = false;

        /*
         * cursor обновляется только после
         * успешного HTTP-запроса.
         *
         * Не меняем его из Socket.IO:
         * иначе можно пропустить сообщения,
         * пришедшие раньше по времени.
         */
        let cursor = 0;
        let cacheInitialized = false;

        let inFlight = null;
        let rerunRequested = false;

        setState({
            key: scopeKey,
            messages: [],
            loading: true,
            error: "",
            cursor: 0,
            cacheReady: false,
        });

        const updateState = (updater) => {
            if (disposed) return;

            setState((previous) => {
                if (previous.key !== scopeKey) {
                    return previous;
                }

                return updater(previous);
            });
        };

        const applyReadReceipt = (receipt) => {
            if (!receipt) return;

            if (
                String(receipt.orderId) !==
                String(orderId) ||
                String(receipt.orderType) !==
                String(orderType)
            ) {
                return;
            }

            const throughId = Number(
                receipt.lastReadMessageId
            );

            if (
                !Number.isSafeInteger(throughId) ||
                throughId <= 0 ||
                !receipt.readerId ||
                !receipt.readAt
            ) {
                return;
            }

            updateState((previous) => {
                let changed = false;

                const updatedMessages =
                    previous.messages.map((message) => {
                        const belongsToReceipt =
                            String(message.senderId) ===
                            String(userId) &&
                            String(message.receiverId) ===
                            String(receipt.readerId) &&
                            Number(message.id) <= throughId;

                        if (
                            !belongsToReceipt ||
                            message.readAt
                        ) {
                            return message;
                        }

                        changed = true;

                        return {
                            ...message,
                            readAt: receipt.readAt,
                        };
                    });

                if (!changed) {
                    return previous;
                }

                return {
                    ...previous,
                    messages: updatedMessages,
                };
            });
        };

        /*
         * Загрузка пропущенных сообщений
         * порциями по 100.
         */
        const loadMissingMessages = async () => {
            let hasMore = true;

            while (hasMore && !disposed) {
                const response =
                    await axiosInstance.get(
                        `/messages/sync/${orderType}/${orderId}`,
                        {
                            params: {
                                afterId: cursor,
                            },
                        }
                    );

                if (disposed) return;

                const payload = response.data;

                if (
                    !payload ||
                    !Array.isArray(payload.messages)
                ) {
                    throw new Error(
                        "Некорректный ответ синхронизации"
                    );
                }

                const batch = payload.messages;

                if (batch.length > PAGE_SIZE) {
                    throw new Error(
                        "Сервер вернул слишком много сообщений"
                    );
                }

                const nextCursor =
                    Number(payload.nextCursor);

                if (
                    !Number.isSafeInteger(nextCursor) ||
                    nextCursor < cursor ||
                    (
                        batch.length > 0 &&
                        nextCursor === cursor
                    )
                ) {
                    throw new Error(
                        "Некорректный курсор сообщений"
                    );
                }

                updateState((previous) => ({
                    ...previous,

                    messages: mergeMessages(
                        previous.messages,
                        batch
                    ),

                    cursor: nextCursor,
                }));

                cursor = nextCursor;

                hasMore = Boolean(payload.hasMore);

                if (hasMore && batch.length === 0) {
                    throw new Error(
                        "Пустая страница синхронизации"
                    );
                }
            }
        };

        /*
         * Не запускаем несколько параллельных
         * синхронизаций.
         *
         * Если во время загрузки пришёл сигнал
         * о восстановлении сети — повторяем
         * проверку после текущего запроса.
         */
        const synchronize = () => {
            if (disposed) {
                return Promise.resolve();
            }

            if (!cacheInitialized) {
                rerunRequested = true;

                return Promise.resolve();
            }

            if (inFlight) {
                rerunRequested = true;
                return inFlight;
            }

            const task = (async () => {
                do {
                    rerunRequested = false;

                    try {
                        await loadMissingMessages();

                        /*
 * Подтверждение прочтения могло прийти,
 * пока отправитель был без интернета.
 *
 * Сверяем состояние с сервером.
 */
                        try {
                            const { data: readState } =
                                await axiosInstance.get(
                                    `/messages/read-state/${orderType}/${orderId}`
                                );

                            if (!disposed) {
                                applyReadReceipt(readState);
                            }
                        } catch (receiptError) {
                            /*
                             * Неудачная загрузка галочек
                             * не должна скрывать переписку.
                             */
                            console.warn(
                                "Не удалось обновить статусы прочтения:",
                                receiptError
                            );
                        }

                        updateState((previous) => ({
                            ...previous,
                            error: "",
                        }));

                    } catch (error) {
                        if (disposed) return;

                        console.error(
                            "Ошибка синхронизации чата:",
                            error
                        );

                        updateState((previous) => ({
                            ...previous,
                            error:
                                "Не удалось обновить переписку. Проверьте интернет.",
                        }));
                    }
                } while (
                    rerunRequested &&
                    !disposed
                    );
            })();

            inFlight = task.finally(() => {
                inFlight = null;

                updateState((previous) => ({
                    ...previous,
                    loading: false,
                }));
            });

            return inFlight;
        };

        syncRef.current = synchronize;

        /*
         * Подписываемся на конкретный заказ
         * после подключения или переподключения.
         */
        const joinCurrentChat = () => {
            socket.emit(
                "joinChat",
                {
                    orderId,
                    orderType,
                },
                (result) => {
                    if (
                        result?.ok === false &&
                        !disposed
                    ) {
                        console.warn(
                            "Подписка на чат отклонена:",
                            result.message
                        );
                    }
                }
            );
        };

        /*
         * Новые сообщения сразу отображаются.
         * Но HTTP-курсор НЕ меняем.
         */
        const handleReceiveMessage = (message) => {
            if (!message?.id) return;

            if (
                String(message.orderId) !==
                String(orderId)
            ) {
                return;
            }

            if (
                String(message.orderType) !==
                String(orderType)
            ) {
                return;
            }

            const isParticipant =
                String(message.senderId) ===
                String(userId) ||
                String(message.receiverId) ===
                String(userId);

            if (!isParticipant) return;

            updateState((previous) => ({
                ...previous,

                messages: mergeMessages(
                    previous.messages,
                    [message]
                ),
            }));

        };

        const handleConnect = () => {
            joinCurrentChat();

            // Получаем всё, что пропустили офлайн.
            synchronize();
        };

        const handleOnline = () => {
            synchronize();
        };

        const handleFocus = () => {
            synchronize();
        };

        const handleVisibility = () => {
            if (!document.hidden) {
                synchronize();
            }
        };

        /*
         * Подписки на события.
         */
        socket.on(
            "receiveMessage",
            handleReceiveMessage
        );

        socket.on(
            "chat:read",
            applyReadReceipt
        );

        socket.on(
            "connect",
            handleConnect
        );

        window.addEventListener(
            "online",
            handleOnline
        );

        window.addEventListener(
            "focus",
            handleFocus
        );

        document.addEventListener(
            "visibilitychange",
            handleVisibility
        );

        /*
         * Первая синхронизация выполняется
         * даже при отключённом Socket.IO,
         * если HTTP уже работает.
         */
        const initializeChat = async () => {
            let cached = null;

            try {
                cached = await readChatOffline(
                    scopeKey
                );
            } catch (error) {
                console.warn(
                    "Не удалось загрузить локальную историю:",
                    error
                );
            }

            if (disposed) return;

            cursor = cached?.cursor || 0;

            updateState((previous) => ({
                ...previous,

                messages: mergeMessages(
                    cached?.messages || [],
                    previous.messages
                ),

                cursor,

                cacheReady: true,

                loading: !cached?.messages?.length,
            }));

            cacheInitialized = true;

            synchronize();
        };

        initializeChat();

        if (socket.connected) {
            joinCurrentChat();
        }

        return () => {
            disposed = true;

            if (syncRef.current === synchronize) {
                syncRef.current = null;
            }

            socket.off(
                "receiveMessage",
                handleReceiveMessage
            );

            socket.off(
                "chat:read",
                applyReadReceipt
            );

            socket.off(
                "connect",
                handleConnect
            );

            window.removeEventListener(
                "online",
                handleOnline
            );

            window.removeEventListener(
                "focus",
                handleFocus
            );

            document.removeEventListener(
                "visibilitychange",
                handleVisibility
            );

            if (socket.connected) {
                socket.emit("leaveChat");
            }
        };
    }, [
        scopeKey,
        userId,
        orderId,
        orderType,
    ]);

    return {
        messages,
        addMessage,
        refreshMessages,
        loadingMessages,
        syncError,
    };
}