import {
    useCallback,
    useEffect,
    useRef,
    useState,
} from "react";

import { socket } from "../socketClient";

import {
    getActiveNotificationSection,
    getActiveNotificationId,
    isNotificationRead,
    isActiveOrderNotification,
} from "../utils/activeOrderNotifications";

export default function useActiveOrderNotifications(userId) {
    const [notifications, setNotifications] = useState({});
    const pendingReadIds = useRef(new Set());

    useEffect(() => {
        setNotifications({});
        pendingReadIds.current.clear();

        if (!userId) return;

        const receive = (payload) => {
            setNotifications(previous => {
                const next = Array.isArray(payload)
                    ? {}
                    : { ...previous };

                const items = Array.isArray(payload)
                    ? payload
                    : [payload];

                for (const item of items) {
                    const id = getActiveNotificationId(item);

                    if (!id) continue;

                    if (isNotificationRead(item)) {
                        delete next[id];
                        continue;
                    }

                    if (isActiveOrderNotification(item)) {
                        next[id] = item;
                    }
                }

                return next;
            });
        };

        const subscribe = () => {
            socket.emit("subscribeToNotifications", userId);
        };

        const refreshOnFocus = () => {
            if (!document.hidden) subscribe();
        };

        socket.on("new_notification", receive);
        socket.on("connect", subscribe);

        window.addEventListener("focus", refreshOnFocus);

        document.addEventListener(
            "visibilitychange",
            refreshOnFocus
        );

        subscribe();

        return () => {
            socket.off("new_notification", receive);
            socket.off("connect", subscribe);

            window.removeEventListener(
                "focus",
                refreshOnFocus
            );

            document.removeEventListener(
                "visibilitychange",
                refreshOnFocus
            );
        };

    }, [userId]);

    const getSectionItems = useCallback(
        (orderId, section) =>
            Object.values(notifications).filter(item =>
                Number(item.orderId) === Number(orderId) &&
                (item.orderType || "regular") === "regular" &&
                getActiveNotificationSection(item) === section
            ),
        [notifications]
    );

    const count = useCallback(
        (orderId, section) =>
            getSectionItems(orderId, section).length,
        [getSectionItems]
    );

    const markRead = useCallback(
        (orderId, section, specificIds = null) => {
            if (!userId || !socket.connected) return;

            const ids = getSectionItems(orderId, section)
                .map(getActiveNotificationId)
                .filter(Boolean)
                .filter(id =>
                    specificIds === null ||
                    specificIds.map(String).includes(id)
                );

            const unreadIds = ids.filter(
                id => !pendingReadIds.current.has(id)
            ).slice(0, 100);

            if (!unreadIds.length) return;

            for (const id of unreadIds) {
                pendingReadIds.current.add(id);
            }

            socket.timeout(8000).emit(
                "markOrderNotificationsRead",
                {
                    orderId,
                    ids: unreadIds,
                },
                (error, response) => {
                    for (const id of unreadIds) {
                        pendingReadIds.current.delete(id);
                    }

                    if (error || !response?.ok) return;

                    setNotifications(previous => {
                        const next = { ...previous };

                        for (const id of unreadIds) {
                            delete next[id];
                        }

                        return next;
                    });
                }
            );
        },
        [userId, getSectionItems]
    );

    return {
        count,
        markRead,
        getSectionItems,
    };
}
