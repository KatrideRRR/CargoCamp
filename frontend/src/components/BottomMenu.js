import {
    isActiveOrderNotification,
} from "../utils/activeOrderNotifications";

import React, {
    useContext,
    useEffect,
    useMemo,
    useRef,
    useState,
} from "react";
import "../styles/BottomMenu.css";
import { AuthContext } from "../utils/authContext";
import { ListTodo, Home, ClipboardList, PackagePlus, UserRound } from "lucide-react";
import { useNavigate, useLocation } from "react-router-dom";
import { socket } from "../socketClient";
import { Capacitor } from "@capacitor/core";
import axiosInstance from "../utils/axiosInstance";

const BottomMenu = () => {
    const navigate = useNavigate();
    const location = useLocation();
    const { user } = useContext(AuthContext);
    const [debtCount, setDebtCount] = useState(0);

    const [requestCount, setRequestCount] = useState(0);
    const [activeNotificationCount, setActiveNotificationCount] = useState(0);

    /*
 * Храним ID непрочитанных сообщений.
 * Это защищает счётчик от повторной
 * доставки одного уведомления.
 */
    const unreadActiveIdsRef = useRef(new Set());
    const unreadRequestIdsRef = useRef(new Set());

    const platform = useMemo(() => {
        const params = new URLSearchParams(window.location.search);
        const forcedPlatform = params.get("platform");

        if (forcedPlatform === "ios") return "ios";
        if (forcedPlatform === "android") return "android";
        if (forcedPlatform === "web") return "web";

        const currentPlatform = Capacitor.getPlatform();

        if (currentPlatform === "ios") return "ios";
        if (currentPlatform === "android") return "android";

        return "web";
    }, []);

    const shouldHide =
        location.pathname.startsWith("/chat") ||
        location.pathname.startsWith("/messages");

    useEffect(() => {
        unreadActiveIdsRef.current = new Set();
        unreadRequestIdsRef.current = new Set();

        setActiveNotificationCount(0);
        setRequestCount(0);
        setDebtCount(0);

        if (!user?.id) return;

        const fetchDebt = async () => {
            try {
                const token = localStorage.getItem("authToken");
                if (!token) return;

                const res = await fetch(`${process.env.REACT_APP_API_URL}/api/orders/me/status`, {
                    headers: {
                        Authorization: `Bearer ${token}`,
                    },
                });

                if (!res.ok) {
                    throw new Error(
                        `Debt request failed: ${res.status}`
                    );
                }

                const data = await res.json();
                const rawDebt = data?.debt;
                const debt = Number(rawDebt);

                if (
                    rawDebt == null ||
                    rawDebt === "" ||
                    !Number.isSafeInteger(debt) ||
                    debt < 0
                ) {
                    throw new Error(
                        "Некорректная сумма задолженности"
                    );
                }

                setDebtCount(debt > 0 ? 1 : 0);
            } catch (e) {
                console.error("Ошибка проверки долга:", e);
            }
        };

        fetchDebt();

        const handleDebtRefresh = () => {
            void fetchDebt();
        };

        const handleVisibility = () => {
            if (!document.hidden) {
                void fetchDebt();
            }
        };

        window.addEventListener(
            "focus",
            handleDebtRefresh
        );

        window.addEventListener(
            "cargocamp:debt-updated",
            handleDebtRefresh
        );

        document.addEventListener(
            "visibilitychange",
            handleVisibility
        );

        socket.on(
            "activeOrdersUpdated",
            handleDebtRefresh
        );

        let disposed = false;
        let activeRegularOrderIds = null;
        let refreshSequence = 0;

        const notificationItems = new Map();

        const refreshActiveCount = () => {
            unreadActiveIdsRef.current = new Set();

            for (const [id, item] of notificationItems) {
                const regular =
                    (item.orderType || "regular") === "regular";

                if (
                    regular &&
                    (
                        activeRegularOrderIds === null ||
                        !activeRegularOrderIds.has(String(item.orderId))
                    )
                ) {
                    continue;
                }

                unreadActiveIdsRef.current.add(id);
            }

            if (!disposed) {
                setActiveNotificationCount(
                    unreadActiveIdsRef.current.size
                );
            }
        };

        const refreshActiveOrders = async () => {
            const sequence = ++refreshSequence;

            try {
                const response = await axiosInstance.get(
                    "/orders/active-orders"
                );

                if (
                    disposed ||
                    sequence !== refreshSequence ||
                    !Array.isArray(response.data?.orders)
                ) {
                    return;
                }

                activeRegularOrderIds = new Set(
                    response.data.orders
                        .filter(order => order.status === "active")
                        .map(order => String(order.id))
                );

                refreshActiveCount();

            } catch (error) {
                if (!disposed) {
                    console.error(
                        "Ошибка обновления счётчика заказов:",
                        error.message
                    );
                }
            }
        };

        const subscribe = () => {
            if (disposed || !socket.connected) return;

            socket.emit("register", user.id);
            socket.emit("subscribeToNotifications", user.id);

            void refreshActiveOrders();
        };

        const refreshNotifications = () => {
            if (!document.hidden) subscribe();
        };

        const handleActiveOrdersUpdated = () => {
            void refreshActiveOrders();

            if (socket.connected) {
                socket.emit(
                    "subscribeToNotifications",
                    user.id
                );
            }
        };

        const getNotificationId = (item) => {
            const id =
                item?.id ??
                item?.notificationId ??
                item?.data?.notificationId;

            return id == null ? null : String(id);
        };

        const applyNotification = (item) => {
            const id = getNotificationId(item);

            if (!id) return;

            const isRead =
                item.isRead === true ||
                item.isRead === 1 ||
                item.isRead === "1";

            if (isActiveOrderNotification(item)) {
                if (isRead) {
                    notificationItems.delete(id);
                } else {
                    notificationItems.set(id, item);
                }
            }

            if (
                item.type === "order_request" &&
                item.title !== "Бронирование отменено"
            ) {
                if (isRead) {
                    unreadRequestIdsRef.current.delete(id);
                } else {
                    unreadRequestIdsRef.current.add(id);
                }
            }
        };

        const handleNewNotification = (payload) => {
            if (Array.isArray(payload)) {
                notificationItems.clear();

                unreadActiveIdsRef.current = new Set();
                unreadRequestIdsRef.current = new Set();

                payload.forEach(applyNotification);
            } else if (payload) {
                applyNotification(payload);
            }

            refreshActiveCount();

            setRequestCount(
                unreadRequestIdsRef.current.size
            );
        };

        socket.on(
            "new_notification",
            handleNewNotification
        );

        socket.on("connect", subscribe);

        socket.on(
            "activeOrdersUpdated",
            handleActiveOrdersUpdated
        );

        window.addEventListener(
            "focus",
            refreshNotifications
        );

        document.addEventListener(
            "visibilitychange",
            refreshNotifications
        );

        subscribe();

        void refreshActiveOrders();

        return () => {
            disposed = true;

            socket.off(
                "activeOrdersUpdated",
                handleActiveOrdersUpdated
            );

            window.removeEventListener(
                "focus",
                refreshNotifications
            );

            document.removeEventListener(
                "visibilitychange",
                refreshNotifications
            );
            window.removeEventListener(
                "focus",
                handleDebtRefresh
            );

            window.removeEventListener(
                "cargocamp:debt-updated",
                handleDebtRefresh
            );

            document.removeEventListener(
                "visibilitychange",
                handleVisibility
            );

            socket.off(
                "activeOrdersUpdated",
                handleDebtRefresh
            );

            socket.off(
                "connect",
                subscribe
            );

            socket.off(
                "new_notification",
                handleNewNotification
            );
        };
    }, [user?.id]);

    useEffect(() => {
        if (!user?.id) return;

        const myOrdersPath =
            `/my-orders/${user.id}`;

        if (
            location.pathname !== myOrdersPath &&
            !location.pathname.startsWith(
                `${myOrdersPath}/`
            )
        ) {
            return;
        }

        if (requestCount === 0) return;

        const markRequestsAsRead = async () => {
            try {
                await axiosInstance.post(
                    "/orders/notifications/read-requests"
                );
            } catch (error) {
                console.error(
                    "Ошибка прочтения откликов:",
                    error.response?.status ||
                    error.message
                );
            }
        };

        void markRequestsAsRead();
    }, [
        user?.id,
        location.pathname,
        requestCount,
    ]);

    const isActive = (path) => {
        const currentPath = location.pathname;

        if (path === "/") {
            return currentPath === "/";
        }

        return (
            currentPath === path ||
            currentPath.startsWith(`${path}/`)
        );
    };

    const handleMyOrdersClick = () => {
        if (!user?.id) return;

        navigate(`/my-orders/${user.id}`);
    };

    const handleOpenActive = () => {
        if (!user?.id) return;

        navigate("/active-orders");
    };

    const formatCount = (count) => {
        if (count > 9) return "9+";
        return count;
    };

    if (shouldHide) {
        return null;
    }

    return (
        <nav className={`bottom-menu bottom-menu--${platform}`} aria-label="Нижнее меню">
            <div className="bottom-menu__shell">
                <button
                    className={`bottom-menu__item ${isActive("/") ? "is-active" : ""}`}
                    onClick={() => navigate("/")}
                    type="button"
                    aria-label="Старт"
                    aria-current={isActive("/") ? "page" : undefined}
                >
                    <Home size={22} className="bottom-menu__icon" />
                    <span className="bottom-menu__label">Старт</span>
                </button>

                <button
                    className={`bottom-menu__item ${isActive("/orders") ? "is-active" : ""}`}
                    onClick={() => navigate("/orders")}
                    type="button"
                    aria-label="Заказы"
                    aria-current={
                        isActive("/orders") ? "page" : undefined
                    }
                >
                    <ListTodo size={22} className="bottom-menu__icon" />
                    <span className="bottom-menu__label">Заказы</span>
                </button>

                <div className="bottom-menu__spacer" aria-hidden="true" />

                <button
                    className={`bottom-menu__item ${isActive("/active-orders") ? "is-active" : ""}`}
                    onClick={handleOpenActive}
                    type="button"
                    aria-label="В работе"
                    aria-current={
                        isActive("/active-orders") ? "page" : undefined
                    }
                >
                <span className="bottom-menu__icon-wrap">
                    <ClipboardList size={22} className="bottom-menu__icon" />
                    {activeNotificationCount > 0 && (
                        <span
                            className="bottom-menu__badge"
                            title={`Непрочитанные события: ${activeNotificationCount}`}
                            aria-label={`Непрочитанные события: ${activeNotificationCount}`}
                        >
                            {formatCount(activeNotificationCount)}
                        </span>
                    )}
                </span>
                    <span className="bottom-menu__label">В работе</span>
                </button>

                <button
                    className={`bottom-menu__item ${isActive("/profile") ? "is-active" : ""}`}
                    onClick={() =>
                        navigate(
                            debtCount > 0
                                ? "/profile?section=debt"
                                : "/profile"
                        )
                    }
                    type="button"
                    aria-label="Профиль"
                    aria-current={
                        isActive("/profile") ? "page" : undefined
                    }
                >
                    <span className="bottom-menu__icon-wrap">
    <UserRound size={22} className="bottom-menu__icon" />
                        {debtCount > 0 && (
                            <span className="bottom-menu__badge">!</span>
                        )}
</span>
                    <span className="bottom-menu__label">Профиль</span>
                </button>
            </div>

            <button
                className={`bottom-menu__center ${isActive("/my-orders") ? "is-active" : ""} ${
                    requestCount > 0 ? "has-notification" : ""
                }`}
                onClick={handleMyOrdersClick}
                type="button"
                aria-label="Мои заказы"
                aria-current={
                    isActive("/my-orders") ? "page" : undefined
                }
            >
                <span className="bottom-menu__icon-wrap">
<PackagePlus size={30} className="bottom-menu__center-icon" />
                    {requestCount > 0 && (
                        <span className="bottom-menu__badge">{formatCount(requestCount)}</span>
                    )}
            </span>
            </button>
        </nav>
    );
};

export default BottomMenu;