import React, {
    useCallback, useEffect, useRef, useState,
} from "react";

import {
    useNavigate, useSearchParams,
} from "react-router-dom";

import {
    FiBell, FiMessageCircle, FiShield,
    FiUserX, FiCreditCard, FiAlertCircle,
    FiChevronRight, FiArrowLeft, FiCheck,
    FiTruck, FiInfo, FiFilter,
} from "react-icons/fi";

import api from "../utils/axiosInstance";
import {
    TASK_STATUS,
    taskActionLabel,
    taskTarget,
    notifyTaskChange,
} from "../utils/adminTaskUi";
import "../styles/AdminNotifications.css";

const TOPICS = {
    support: ["Поддержка", FiMessageCircle, "cyan"],
    ideas: ["Предложения", FiInfo, "blue"],
    disputes: ["Споры", FiAlertCircle, "red"],
    verification: ["Верификация", FiShield, "green"],
    vehicles: ["Автомобили", FiTruck, "blue"],
    payments: ["Платежи", FiCreditCard, "purple"],
    system: ["Системные", FiBell, "orange"],
    account_deletion: ["Удаление аккаунтов", FiUserX, "purple"],
};

function safeTargetPath(path) {
    if (typeof path !== "string") return null;

    const allowed = [
        "/dashboard", "/users", "/orders",
        "/support", "/identity", "/benefits",
        "/account-deletion",
    ];

    if (allowed.includes(path)) return path;

    return /^\/(?:orders|express-orders|user-documents)\/[1-9]\d*$/
        .test(path) ? path : null;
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

function TopicIcon({ topic }) {
    const [, Icon, color] =
        TOPICS[topic] || ["Уведомление", FiBell, "blue"];

    return (
        <span className={`an-topic-icon ${color}`}>
            <Icon aria-hidden="true" />
        </span>
    );
}

export default function AdminNotificationsPage() {
    const navigate = useNavigate();
    const [searchParams, setSearchParams] = useSearchParams();

    const selectedId = searchParams.get("id");

    const [items, setItems] = useState([]);
    const [selected, setSelected] = useState(null);
    const [topic, setTopic] = useState("");
    const [cursor, setCursor] = useState(null);
    const [loading, setLoading] = useState(true);
    const [detailLoading, setDetailLoading] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [detailError, setDetailError] = useState("");
    const [actionError, setActionError] = useState("");

    const requestId = useRef(0);
    const detailRequestId = useRef(0);
    const loadingRef = useRef(false);

    const loadNotifications = useCallback(async (
        before = null,
        background = false
    ) => {
        if (background && loadingRef.current) return;

        const current = ++requestId.current;
        loadingRef.current = true;

        if (!background) setLoading(true);

        try {
            const { data } = await api.get(
                "/admin/notifications",
                {
                    params: {
                        limit: 30,
                        unread: "1",
                        ...(topic ? { topic } : {}),
                        ...(before ? { before } : {}),
                    },
                }
            );

            if (current !== requestId.current) return;

            if (!Array.isArray(data.notifications)) {
                throw new Error("Invalid response");
            }

            setItems(previous => {
                const rows = before
                    ? [...previous, ...data.notifications]
                    : data.notifications;

                const unique = new Map();

                for (const row of rows) {
                    if (row.task_id || !row.read_at) {
                        unique.set(String(row.id), row);
                    }
                }

                return [...unique.values()];
            });

            setCursor(
                data.hasMore ? data.nextCursor : null
            );

            setError("");
        } catch {
            if (current === requestId.current && !background) {
                setError("Не удалось загрузить уведомления");
            }
        } finally {
            if (current === requestId.current) {
                loadingRef.current = false;
                setLoading(false);
            }
        }
    }, [topic]);

    useEffect(() => {
        const requestTracker = requestId;

        setItems([]);
        setCursor(null);
        void loadNotifications();

        return () => {
            ++requestTracker.current;
            loadingRef.current = false;
        };
    }, [loadNotifications]);

    const loadDetail = useCallback(async (background = false) => {
        const current = ++detailRequestId.current;

        if (!selectedId || !/^[1-9]\d{0,19}$/.test(selectedId)) {
            setSelected(null);
            setDetailLoading(false);
            return;
        }

        if (!background) setDetailLoading(true);

        try {
            const { data } = await api.get(
                `/admin/notifications/${selectedId}`
            );

            if (current !== detailRequestId.current) return;

            if (!data.notification) {
                throw new Error("Invalid response");
            }

            setSelected(data.notification);
            setDetailError("");
        } catch {
            if (current === detailRequestId.current && !background) {
                setDetailError("Не удалось открыть уведомление");
            }
        } finally {
            if (current === detailRequestId.current) {
                setDetailLoading(false);
            }
        }
    }, [selectedId]);

    useEffect(() => {
        const detailTracker = detailRequestId;

        setSelected(null);
        setDetailError("");
        setActionError("");
        void loadDetail();

        return () => {
            ++detailTracker.current;
        };
    }, [loadDetail]);

    useEffect(() => {
        function refresh() {
            if (document.visibilityState !== "visible") return;

            void loadNotifications(null, true);
            void loadDetail(true);
        }

        window.addEventListener(
            "admin-notification-received", refresh
        );

        window.addEventListener("focus", refresh);

        document.addEventListener(
            "visibilitychange", refresh
        );

        // Резервная синхронизация при недоступности WebSocket.
        const timer = setInterval(refresh, 30000);

        return () => {
            clearInterval(timer);

            window.removeEventListener(
                "admin-notification-received", refresh
            );

            window.removeEventListener("focus", refresh);

            document.removeEventListener(
                "visibilitychange", refresh
            );
        };
    }, [loadNotifications, loadDetail]);

    async function markRead() {
        if (
            !selected ||
            selected.task_id ||
            selected.read_at ||
            busy
        ) return;

        const id = String(selected.id);

        setBusy(true);
        setDetailError("");
        setActionError("");

        try {
            await api.post(`/admin/notifications/${id}/read`);

            // Invalidate responses started before acknowledgement.
            ++requestId.current;
            ++detailRequestId.current;
            loadingRef.current = false;

            setItems(previous => previous.filter(
                item => String(item.id) !== id
            ));

            setSelected(null);
            setDetailLoading(false);
            setSearchParams({}, { replace: true });

            void loadNotifications();

            window.dispatchEvent(
                new Event("admin-notification-received")
            );
        } catch {
            setActionError(
                "Не удалось отметить уведомление прочитанным"
            );
        } finally {
            setBusy(false);
        }
    }

    async function claimTask() {
        if (
            !selected?.task_id ||
            selected.task_status !== "open" ||
            busy
        ) return;

        const taskId = String(selected.task_id);
        const notice = selected;

        setBusy(true);
        setDetailError("");
        setActionError("");

        try {
            const { data } = await api.post(
                `/admin/tasks/${taskId}/action`,
                {
                    action: "claim",
                    expectedVersion: String(
                        notice.task_version
                    ),
                }
            );

            if (
                !data.success ||
                data.task?.status !== "in_progress"
            ) {
                throw new Error("Invalid task response");
            }

            ++requestId.current;
            ++detailRequestId.current;
            loadingRef.current = false;

            setItems(previous => previous.filter(
                item => String(item.task_id) !== taskId
            ));

            notifyTaskChange();

            const target = taskTarget(
                data.task,
                notice
            );

            navigate(
                target || `/tasks?id=${taskId}`
            );

        } catch (error) {
            setActionError(
                error.response?.data?.message ||
                "Не удалось принять задачу"
            );

            void loadNotifications(null, true);
            void loadDetail(true);

        } finally {
            setBusy(false);
        }
    }

    return (
        <main className="admin-notifications-page">
            <h1 className="an-title">Уведомления</h1>

            <div className={
                `an-layout ${selectedId ? "has-selection" : ""}`
            }>
                <section className="an-history">
                    <div className="an-filter">
                        <FiFilter aria-hidden="true" />
                        <select
                            aria-label="Категория уведомлений"
                            value={topic}
                            onChange={event => {
                                setTopic(event.target.value);
                                setSearchParams({});
                            }}
                        >
                            <option value="">Все категории</option>

                            {Object.entries(TOPICS).map(
                                ([key, [label]]) => (
                                    <option key={key} value={key}>
                                        {label}
                                    </option>
                                )
                            )}
                        </select>
                    </div>

                    {error && (
                        <p className="an-error" role="alert">
                            {error}
                        </p>
                    )}

                    {loading && !items.length && (
                        <p className="an-empty" role="status">
                            Загрузка…
                        </p>
                    )}

                    {!loading && !error && !items.length && (
                        <div className="an-empty an-inbox-empty">
                            <span className="an-empty-icon">
                                <FiCheck aria-hidden="true" />
                            </span>
                            <strong>Всё обработано</strong>
                            <p>Нет новых уведомлений в этой категории</p>
                        </div>
                    )}

                    <div className="an-list">
                        {items.map(item => (
                            <button
                                key={item.id}
                                type="button"
                                className={[
                                    "an-row",
                                    !item.read_at ? "an-unread" : "",
                                    String(item.id) === selectedId
                                        ? "an-active"
                                        : "",
                                ].filter(Boolean).join(" ")}
                                onClick={() =>
                                    setSearchParams({ id: item.id })
                                }
                            >
                                <TopicIcon topic={item.topic} />

                                <span className="an-row-content">
                                    <span className="an-category">
                                        {TOPICS[item.topic]?.[0] ||
                                            "Уведомление"}
                                    </span>
                                    <strong>{item.title}</strong>
                                    <span className="an-preview">
                                        {item.message}
                                    </span>
                                    <time>
                                        {formatDate(item.created_at)}
                                    </time>
                                </span>

                                {!item.read_at && (
                                    <span className="an-dot"
                                        aria-label="Новое" />
                                )}

                                <FiChevronRight
                                    className="an-chevron"
                                    aria-hidden="true"
                                />
                            </button>
                        ))}
                    </div>

                    {cursor && (
                        <button
                            className="an-more"
                            disabled={loading}
                            onClick={() => loadNotifications(cursor)}
                        >
                            {loading ? "Загрузка…" : "Показать ещё"}
                        </button>
                    )}
                </section>

                <section className="an-detail">
                    {!selectedId && (
                        <div className="an-empty an-placeholder">
                            <FiBell />
                            <p>Выберите уведомление</p>
                        </div>
                    )}

                    {selectedId && (
                        <button
                            className="an-back-button"
                            onClick={() => setSearchParams({})}
                        >
                            <FiArrowLeft />
                            К уведомлениям
                        </button>
                    )}

                    {detailLoading && (
                        <p role="status">Загрузка…</p>
                    )}

                    {actionError && (
                        <p className="an-error" role="alert">
                            {actionError}
                        </p>
                    )}

                    {detailError && (
                        <p className="an-error" role="alert">
                            {detailError}
                        </p>
                    )}

                    {selected &&
                        String(selected.id) === selectedId && (
                        <article className="an-detail-card an-selected">
                            <TopicIcon topic={selected.topic} />

                            <div className="an-meta">
                                {TOPICS[selected.topic]?.[0]}
                                <time>
                                    {formatDate(selected.created_at)}
                                </time>
                            </div>

                            <h2>{selected.title}</h2>

                            {selected.severity === "critical" && (
                                <span className="an-critical">
                                    Критическое
                                </span>
                            )}

                            {selected.severity === "warning" && (
                                <span className="an-warning">
                                    Требует внимания
                                </span>
                            )}

                            <p className="an-message">
                                {selected.message}
                            </p>

                            <div className="an-status">
                                Статус уведомления
                                <strong>
                                    {selected.task_id
                                        ? TASK_STATUS[selected.task_status]
                                            || "Задача"
                                        : selected.read_at
                                            ? "Прочитано"
                                            : "Новое"}
                                </strong>
                            </div>

                            {selected.task_id ? (
                                selected.task_status === "open" ? (
                                    <button
                                        className="an-primary"
                                        disabled={busy}
                                        onClick={claimTask}
                                    >
                                        {busy
                                            ? "Назначение…"
                                            : taskActionLabel(
                                                selected.topic === "ideas"
                                                    ? "ideas"
                                                    : selected.task_type
                                            )}
                                        <FiChevronRight />
                                    </button>
                                ) : (
                                    <button
                                        className="an-primary"
                                        onClick={() => navigate(
                                            `/tasks?id=${selected.task_id}`
                                        )}
                                    >
                                        Открыть задачу
                                        <FiChevronRight />
                                    </button>
                                )
                            ) : (
                                <>
                                    <button
                                        className="an-secondary"
                                        disabled={
                                            busy || !!selected.read_at
                                        }
                                        onClick={markRead}
                                    >
                                        <FiCheck />
                                        {selected.read_at
                                            ? "Прочитано"
                                            : "Ознакомился"}
                                    </button>

                                    {safeTargetPath(
                                        selected.target_path
                                    ) && (
                                        <button
                                            className="an-primary"
                                            onClick={() => navigate(
                                                safeTargetPath(
                                                    selected.target_path
                                                )
                                            )}
                                        >
                                            Открыть материалы
                                            <FiChevronRight />
                                        </button>
                                    )}
                                </>
                            )}
                        </article>
                    )}
                </section>
            </div>
        </main>
    );
}
