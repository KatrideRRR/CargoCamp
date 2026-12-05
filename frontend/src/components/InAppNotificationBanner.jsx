import {
    getActiveNotificationSection,
} from "../utils/activeOrderNotifications";

import React, {
    useCallback,
    useEffect,
    useRef,
    useState,
} from "react";

import {
    createPortal,
} from "react-dom";

import {
    AnimatePresence,
    motion,
    useReducedMotion,
} from "framer-motion";
import {
    normalizeInAppNotification,
    getInAppNotificationTarget,
    shouldSuppressInAppNotification,
    getNotificationSessionUserId,
} from "../utils/inAppNotifications";
import {
    Bell,
    MessageCircle,
    ClipboardList,
    CheckCircle2,
    AlertCircle,
    Star,
    Car,
    X,
    ChevronRight,
} from "lucide-react";

import {
    useLocation,
    useNavigate,
} from "react-router-dom";

import {
    socket,
} from "../socketClient";

import "../styles/inAppNotificationBanner.css";

const DISPLAY_TIME = 6500;

const MAX_QUEUE_SIZE = 20;

const MAX_SEEN_SIZE = 500;

function NotificationIcon({
                              type,
                          }) {
    switch (type) {
        case "new_message":
            return (
                <MessageCircle size={23} />
            );

        case "order_request":
        case "order_push":
            return (
                <ClipboardList size={23} />
            );

        case "debt_order_request_sent":
            return (
                <CheckCircle2 size={23} />
            );

        case "debt_order_request_failed":
            return (
                <AlertCircle size={23} />
            );

        case "review_received":
            return (
                <Star size={23} />
            );

        case "vehicle_verification":
        case "express_available_nearby":
            return (
                <Car size={23} />
            );

        default:
            return (
                <Bell size={23} />
            );
    }
}

const InAppNotificationBanner = ({
                                     userId,
                                 }) => {
    const navigate =
        useNavigate();

    const location =
        useLocation();

    const reducedMotion =
        useReducedMotion();

    const [queue, setQueue] =
        useState([]);

    const [paused, setPaused] =
        useState(false);

    const seenRef =
        useRef(new Set());

    const suppressClickRef =
        useRef(false);

    const ownerRef =
        useRef(null);

    const current =
        queue[0] || null;

    const dismiss = useCallback(
        (key) => {
            setQueue((previous) => {
                if (
                    previous[0]?.key !==
                    key
                ) {
                    return previous;
                }

                return previous.slice(1);
            });

            setPaused(false);
        },
        []
    );

    useEffect(() => {
        // При смене пользователя не сохраняем
        // уведомления предыдущего аккаунта.

        ownerRef.current =
            userId
                ? String(userId)
                : null;

        seenRef.current =
            new Set();

        suppressClickRef.current =
            false;

        setQueue([]);
        setPaused(false);

    }, [userId]);

    useEffect(() => {
        if (!userId) {
            return undefined;
        }

        const owner =
            String(userId);

        const handleNotification =
            (payload) => {
                if (
                    ownerRef.current !==
                    owner
                ) {
                    return;
                }

                if (
                    getNotificationSessionUserId() !==
                    owner
                ) {
                    return;
                }

                if (
                    document.visibilityState ===
                    "hidden"
                ) {
                    return;
                }

                const items =
                    Array.isArray(payload)
                        ? payload
                        : [payload];

                const accepted = [];

                for (const raw of items) {
                    const notification =
                        normalizeInAppNotification(
                            raw,
                            userId
                        );

                    if (!notification) {
                        continue;
                    }

                    if (
                        seenRef.current.has(
                            notification.key
                        )
                    ) {
                        continue;
                    }

                    seenRef.current.add(
                        notification.key
                    );

                    if (
                        seenRef.current.size >
                        MAX_SEEN_SIZE
                    ) {
                        const oldest =
                            seenRef.current
                                .values()
                                .next()
                                .value;

                        seenRef.current.delete(
                            oldest
                        );
                    }

                    if (
                        shouldSuppressInAppNotification(
                            notification,
                            location.pathname
                        )
                    ) {
                        continue;
                    }

                    accepted.push(
                        notification
                    );
                }

                if (!accepted.length) {
                    return;
                }

                setQueue((previous) =>
                    [
                        ...previous,
                        ...accepted,
                    ].slice(
                        0,
                        MAX_QUEUE_SIZE
                    )
                );
            };

        const handleForegroundNotification = (
            event
        ) => {
            handleNotification(
                event.detail
            );
        };

        socket.on(
            "new_notification",
            handleNotification
        );

        window.addEventListener(
            "cargocamp:foreground-notification",
            handleForegroundNotification
        );

        return () => {
            socket.off(
                "new_notification",
                handleNotification
            );

            window.removeEventListener(
                "cargocamp:foreground-notification",
                handleForegroundNotification
            );
        };

    }, [
        userId,
        location.pathname,
    ]);

    useEffect(() => {
        const handleAuthChanged = () => {
            const sessionUserId =
                getNotificationSessionUserId();

            if (
                sessionUserId !==
                ownerRef.current
            ) {
                ownerRef.current =
                    null;

                seenRef.current.clear();

                setQueue([]);
                setPaused(false);

                suppressClickRef.current =
                    false;
            }

            if (
                sessionUserId &&
                sessionUserId ===
                String(userId)
            ) {
                ownerRef.current =
                    sessionUserId;
            }
        };

        window.addEventListener(
            "cargocamp:auth-changed",
            handleAuthChanged
        );

        window.addEventListener(
            "storage",
            handleAuthChanged
        );

        return () => {
            window.removeEventListener(
                "cargocamp:auth-changed",
                handleAuthChanged
            );

            window.removeEventListener(
                "storage",
                handleAuthChanged
            );
        };

    }, [userId]);

    useEffect(() => {
        if (
            !current ||
            paused
        ) {
            return undefined;
        }

        const timer = setTimeout(
            () => {
                dismiss(current.key);
            },
            DISPLAY_TIME
        );

        return () =>
            clearTimeout(timer);

    }, [
        current,
        paused,
        dismiss,
    ]);

    useEffect(() => {
        suppressClickRef.current =
            false;

        setPaused(false);

    }, [current?.key]);

    useEffect(() => {
        if (
            current &&
            shouldSuppressInAppNotification(
                current,
                location.pathname
            )
        ) {
            dismiss(current.key);
        }

    }, [
        current,
        location.pathname,
        dismiss,
    ]);

    const openNotification = () => {
        if (
            !current ||
            suppressClickRef.current ||
            current.userId !==
            String(userId) ||
            getNotificationSessionUserId() !==
            String(userId)
        ) {
            return;
        }

        let target =
            getInAppNotificationTarget(
                current,
                userId
            );

        let data = current.data || {};

        if (typeof data === "string") {
            try {
                data = JSON.parse(data);
            } catch {
                data = {};
            }
        }

        const notification = {
            ...data,
            ...current,
            type: current.type || data.type,
            orderId: current.orderId || data.orderId,
            orderType: current.orderType || data.orderType,
        };

        const section =
            getActiveNotificationSection(notification);

        if (
            notification.orderId &&
            (notification.orderType || "regular") === "regular" &&
            ["changes", "documents"].includes(section)
        ) {
            const params = new URLSearchParams({
                orderId: String(notification.orderId),
                orderType: "regular",
                sheet: section,
                reason: notification.type,
            });

            if (data.executorId != null) {
                params.set(
                    "view",
                    Number(data.executorId) === Number(userId)
                        ? "performing"
                        : "created"
                );
            }

            target = `/active-orders?${params.toString()}`;
        }

        dismiss(current.key);

        if (target) {
            navigate(target);
        }
    };

    const handleDragEnd = (
        event,
        info
    ) => {
        setPaused(false);

        suppressClickRef.current =
            Math.abs(info.offset.y) > 10;

        const passedDistance =
            info.offset.y < -45;

        const passedVelocity =
            info.offset.y < -15 &&
            info.velocity.y < -450;

        if (
            current &&
            (
                passedDistance ||
                passedVelocity
            )
        ) {
            dismiss(current.key);
        }
    };

    if (
        !userId ||
        typeof document ===
        "undefined"
    ) {
        return null;
    }

    return createPortal(
        <div className="cc-inapp-notification-host">

            <AnimatePresence
                initial={false}
                mode="wait"
            >
                {current &&
                    current.userId ===
                    String(userId) && (

                        <motion.div
                            key={current.key}

                            className="cc-inapp-notification"

                            initial={{
                                y: reducedMotion
                                    ? 0
                                    : -110,

                                opacity: 0,

                                scale: reducedMotion
                                    ? 1
                                    : 0.96,
                            }}

                            animate={{
                                y: 0,
                                opacity: 1,
                                scale: 1,
                            }}

                            exit={{
                                y: reducedMotion
                                    ? 0
                                    : -110,

                                opacity: 0,

                                scale: reducedMotion
                                    ? 1
                                    : 0.97,
                            }}

                            transition={
                                reducedMotion
                                    ? {
                                        duration: 0,
                                    }
                                    : {
                                        type: "spring",

                                        stiffness:
                                            360,

                                        damping:
                                            32,

                                        mass: 0.8,
                                    }
                            }

                            drag={
                                reducedMotion
                                    ? false
                                    : "y"
                            }

                            dragConstraints={{
                                top: 0,
                                bottom: 0,
                            }}

                            dragElastic={{
                                top: 0.8,
                                bottom: 0.05,
                            }}

                            dragMomentum={false}

                            onDragStart={() => {
                                setPaused(true);

                                suppressClickRef.current =
                                    true;
                            }}

                            onDragEnd={
                                handleDragEnd
                            }

                            onMouseEnter={() =>
                                setPaused(true)
                            }

                            onMouseLeave={() =>
                                setPaused(false)
                            }

                            onFocus={() =>
                                setPaused(true)
                            }

                            onBlur={(event) => {
                                if (
                                    !event.currentTarget.contains(
                                        event.relatedTarget
                                    )
                                ) {
                                    setPaused(false);
                                }
                            }}
                        >
                            <div
                                className="cc-inapp-notification__header"
                                aria-hidden="true"
                            >
                            <span className="cc-inapp-notification__brand">
                                CargoCamp
                            </span>

                                <span className="cc-inapp-notification__time">
                                сейчас
                            </span>

                                {queue.length > 1 && (
                                    <span className="cc-inapp-notification__counter">
                                    +{queue.length - 1}
                                </span>
                                )}
                            </div>

                            <div className="cc-inapp-notification__row">

                                <button
                                    type="button"

                                    className="cc-inapp-notification__content"

                                    onPointerDown={() => {
                                        suppressClickRef.current =
                                            false;
                                    }}

                                    onClick={
                                        openNotification
                                    }
                                >
                                <span
                                    className={
                                        "cc-inapp-notification__icon " +
                                        `cc-inapp-notification__icon--${current.type}`
                                    }

                                    aria-hidden="true"
                                >
                                    <NotificationIcon
                                        type={
                                            current.type
                                        }
                                    />
                                </span>

                                    <span
                                        className="cc-inapp-notification__text"

                                        role="status"

                                        aria-live="polite"
                                    >
                                    <strong className="cc-inapp-notification__title">
                                        {current.title}
                                    </strong>

                                    <span className="cc-inapp-notification__body">
                                        {current.body}
                                    </span>
                                </span>

                                    <ChevronRight
                                        size={17}

                                        className="cc-inapp-notification__arrow"

                                        aria-hidden="true"
                                    />
                                </button>

                                <button
                                    type="button"

                                    className="cc-inapp-notification__close"

                                    aria-label="Скрыть уведомление"

                                    onClick={() =>
                                        dismiss(
                                            current.key
                                        )
                                    }
                                >
                                    <X
                                        size={17}
                                        aria-hidden="true"
                                    />
                                </button>

                            </div>

                            <span
                                className="cc-inapp-notification__handle"
                                aria-hidden="true"
                            />

                        </motion.div>
                    )}
            </AnimatePresence>

        </div>,

        document.body
    );
};

export default InAppNotificationBanner;