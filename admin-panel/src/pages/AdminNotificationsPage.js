import React, {
    useCallback,
    useEffect,
    useRef,
    useState,
} from "react";

import {
    Link,
    useNavigate,
    useSearchParams,
} from "react-router-dom";

import api from "../utils/axiosInstance";
import "../styles/AdminNotifications.css";

const TOPICS = {
    support: "Поддержка",
    ideas: "Предложения",
    disputes: "Споры",
    verification: "Верификация",
    vehicles: "Автомобили",
    payments: "Платежи",
    system: "Системные",
    account_deletion: "Удаление аккаунтов",
};

const SEVERITIES = {
    info: "Информация",
    warning: "Внимание",
    critical: "Критическое",
};

function safeTargetPath(path) {
    if (typeof path !== "string") return null;

    const allowed = [
        "/dashboard",
        "/users",
        "/orders",
        "/support",
        "/identity",
        "/benefits",
        "/account-deletion",
    ];

    if (allowed.includes(path)) return path;

    if (
        /^\/(?:orders|express-orders|user-documents)\/[1-9]\d*$/
            .test(path)
    ) {
        return path;
    }

    return null;
}

function formatDate(value) {
    const date = new Date(value);

    if (Number.isNaN(date.getTime())) return "—";

    return date.toLocaleString("ru-RU", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
    });
}

export default function AdminNotificationsPage() {
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();

    const selectedId = searchParams.get("id");

    const [items, setItems] = useState([]);
    const [topic, setTopic] = useState("");
    const [unreadOnly, setUnreadOnly] = useState(false);
    const [unreadCount, setUnreadCount] = useState(null);
    const [cursor, setCursor] = useState(null);
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");

    const requestId = useRef(0);

    const refreshCount = useCallback(async () => {
        try {
            const { data } = await api.get(
                "/admin/notifications/unread-count"
            );

            setUnreadCount(Number(data.unreadCount));
        } catch {
            setUnreadCount(null);
        }
    }, []);

    const loadNotifications = useCallback(
        async (before = null) => {
            const current = ++requestId.current;

            setLoading(true);
            setError("");

            try {
                const { data } = await api.get(
                    "/admin/notifications",
                    {
                        params: {
                            limit: 30,
                            ...(topic ? { topic } : {}),
                            ...(before ? { before } : {}),
                            unread: unreadOnly ? "1" : "0",
                        },
                    }
                );

                if (current !== requestId.current) return;

                if (!Array.isArray(data.notifications)) {
                    throw new Error("Invalid response");
                }

                setItems(previous => {
                    if (!before) return data.notifications;

                    const merged = new Map(
                        previous.map(item => [
                            String(item.id),
                            item,
                        ])
                    );

                    for (const item of data.notifications) {
                        merged.set(String(item.id), item);
                    }

                    return [...merged.values()];
                });

                setCursor(
                    data.hasMore ? data.nextCursor : null
                );
            } catch {
                if (current === requestId.current) {
                    setError(
                        "Не удалось загрузить уведомления"
                    );
                }
            } finally {
                if (current === requestId.current) {
                    setLoading(false);
                }
            }
        },
        [topic, unreadOnly]
    );

    useEffect(() => {
        const requestTracker = requestId;

        setItems([]);
        setCursor(null);

        void loadNotifications();
        void refreshCount();

        return () => {
            ++requestTracker.current;
        };
    }, [loadNotifications, refreshCount]);

    useEffect(() => {
        const refresh = () => {
            if (document.visibilityState === "visible") {
                void refreshCount();
            }
        };

        const timer = setInterval(refresh, 15000);

        document.addEventListener(
            "visibilitychange",
            refresh
        );

        return () => {
            clearInterval(timer);

            document.removeEventListener(
                "visibilitychange",
                refresh
            );
        };
    }, [refreshCount]);

    useEffect(() => {
        if (
            loading ||
            !selectedId ||
            !/^[1-9]\\d{0,19}$/.test(selectedId)
        ) {
            return;
        }

        let active = true;

        api.get(
            `/admin/notifications/${selectedId}`
        ).then(({ data }) => {
            if (!active || !data.notification) return;

            setItems(previous => [
                data.notification,
                ...previous.filter(
                    item =>
                        String(item.id) !== selectedId
                ),
            ]);
        }).catch(() => {
            if (active) {
                setError(
                    "Не удалось открыть выбранное уведомление"
                );
            }
        });

        return () => {
            active = false;
        };
    }, [selectedId, loading]);

    useEffect(() => {
        function refreshHistory() {
            if (
                document.visibilityState === "visible"
            ) {
                void loadNotifications();
                void refreshCount();
            }
        }

        document.addEventListener(
            "visibilitychange",
            refreshHistory
        );

        window.addEventListener(
            "admin-notification-received",
            refreshHistory
        );

        return () => {
            document.removeEventListener(
                "visibilitychange",
                refreshHistory
            );

            window.removeEventListener(
                "admin-notification-received",
                refreshHistory
            );
        };
    }, [loadNotifications, refreshCount]);

    async function markRead(item) {
        if (item.read_at) return true;
        if (busy) return false;

        setBusy(true);
        setError("");

        try {
            await api.post(
                `/admin/notifications/${item.id}/read`
            );

            setItems(previous =>
                unreadOnly
                    ? previous.filter(
                        row => row.id !== item.id
                    )
                    : previous.map(row =>
                        row.id === item.id
                            ? {
                                ...row,
                                read_at:
                                    new Date().toISOString(),
                            }
                            : row
                    )
            );

            await refreshCount();
            return true;
        } catch {
            setError(
                "Не удалось отметить уведомление прочитанным"
            );
            return false;
        } finally {
            setBusy(false);
        }
    }

    async function markAllRead() {
        if (busy) return;

        setBusy(true);
        setError("");

        try {
            await api.post(
                "/admin/notifications/read-all"
            );

            await loadNotifications();
            await refreshCount();
        } catch {
            setError(
                "Не удалось отметить уведомления прочитанными"
            );
        } finally {
            setBusy(false);
        }
    }

    async function openEvent(item) {
        const target = safeTargetPath(
            item.target_path
        );

        if (!target || busy) return;

        if (await markRead(item)) {
            navigate(target);
        }
    }

    return (
        <main className="admin-notifications-page">

            <header className="an-header">
                <Link
                    className="an-back"
                    to="/dashboard"
                >
                    ← Главная
                </Link>

                <h1>Уведомления</h1>

                <p className="an-subtitle">
                    {unreadCount === null
                        ? "Центр уведомлений"
                        : `Непрочитанных: ${unreadCount}`}
                </p>
            </header>

            <div className="an-controls">

                <div className="an-tabs">
                    <button
                        type="button"
                        aria-pressed={!unreadOnly}
                        onClick={() =>
                            setUnreadOnly(false)
                        }
                    >
                        Все
                    </button>

                    <button
                        type="button"
                        aria-pressed={unreadOnly}
                        onClick={() =>
                            setUnreadOnly(true)
                        }
                    >
                        Непрочитанные
                    </button>
                </div>

                <select
                    aria-label="Категория уведомлений"
                    value={topic}
                    onChange={event =>
                        setTopic(event.target.value)
                    }
                >
                    <option value="">
                        Все категории
                    </option>

                    {Object.entries(TOPICS).map(
                        ([key, label]) => (
                            <option
                                key={key}
                                value={key}
                            >
                                {label}
                            </option>
                        )
                    )}
                </select>

                <div className="an-actions">
                    <button
                        type="button"
                        disabled={loading || busy}
                        onClick={() => {
                            void loadNotifications();
                            void refreshCount();
                        }}
                    >
                        Обновить
                    </button>

                    <button
                        type="button"
                        disabled={
                            busy ||
                            loading ||
                            unreadCount === 0
                        }
                        onClick={markAllRead}
                    >
                        Прочитать все
                    </button>
                </div>
            </div>

            {error && (
                <div role="alert" className="an-error">
                    {error}
                </div>
            )}

            {loading && !items.length && (
                <p role="status">Загрузка…</p>
            )}

            {!loading && !error && !items.length && (
                <div className="an-empty">
                    <strong>Нет уведомлений</strong>
                    <p>
                        {unreadOnly
                            ? "Все уведомления прочитаны"
                            : "Новые события появятся здесь"}
                    </p>
                </div>
            )}

            <section
                className="an-list"
                aria-label="История уведомлений"
            >
                {items.map(item => (
                    <article
                        key={item.id}
                        className={[
                            "an-card",
                            !item.read_at
                                ? "an-unread"
                                : "",
                            String(item.id) === selectedId
                                ? "an-selected"
                                : "",
                        ].filter(Boolean).join(" ")}
                    >
                        <div className="an-meta">
                            <span>
                                {TOPICS[item.topic] ||
                                    "Уведомление"}
                            </span>

                            <time>
                                {formatDate(item.created_at)}
                            </time>
                        </div>

                        <h2>{item.title}</h2>

                        {item.severity !== "info" && (
                            <span
                                className={
                                    `an-severity an-${item.severity}`
                                }
                            >
                                {SEVERITIES[item.severity]}
                            </span>
                        )}

                        <p className="an-message">
                            {item.message}
                        </p>

                        <div className="an-actions">
                            {!item.read_at && (
                                <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() =>
                                        markRead(item)
                                    }
                                >
                                    Прочитано
                                </button>
                            )}

                            {safeTargetPath(
                                item.target_path
                            ) && (
                                <button
                                    type="button"
                                    disabled={busy}
                                    className="an-primary"
                                    onClick={() =>
                                        openEvent(item)
                                    }
                                >
                                    Открыть
                                </button>
                            )}
                        </div>
                    </article>
                ))}
            </section>

            {cursor && (
                <button
                    className="an-more"
                    type="button"
                    disabled={loading || busy}
                    onClick={() =>
                        loadNotifications(cursor)
                    }
                >
                    {loading
                        ? "Загрузка…"
                        : "Показать ещё"}
                </button>
            )}
        </main>
    );
}
