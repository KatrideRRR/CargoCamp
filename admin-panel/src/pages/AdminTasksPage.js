import React, {
    useCallback,
    useEffect,
    useRef,
    useState,
} from "react";

import {
    useNavigate,
    useSearchParams,
} from "react-router-dom";

import {
    FiBriefcase,
    FiArrowLeft,
    FiRefreshCw,
    FiChevronRight,
    FiCheckCircle,
} from "react-icons/fi";

import api from "../utils/axiosInstance";

import {
    TASK_LABELS,
    getCurrentAdminId,
    TASK_STATUS,
    taskActionLabel,
    taskTarget,
    notifyTaskChange,
} from "../utils/adminTaskUi";

import "../styles/AdminTasks.css";

const SCOPES = [
    ["mine", "Мои задачи"],
    ["available", "Свободные"],
    ["participating", "Участвую"],
    ["assigned", "Все в работе"],
    ["completed", "Завершённые"],
];

const EVENTS = {
    created: "Задача создана",
    claimed: "Принята в работу",
    released: "Возвращена в очередь",
    transferred: "Передана администратору",
    participant_added: "Добавлен участник",
    participant_removed: "Удалён участник",
    activity_received: "Получены новые сведения",
    completed: "Задача завершена",
    cancelled: "Задача отменена",
};

function date(value) {
    return value
        ? new Date(value).toLocaleString("ru-RU")
        : "—";
}

export default function AdminTasksPage() {
    const navigate = useNavigate();
    const [params, setParams] = useSearchParams();

    const id = params.get("id");

    const scope = SCOPES.some(
        item => item[0] === params.get("scope")
    ) ? params.get("scope") : "mine";

    const [rows, setRows] = useState([]);
    const [summary, setSummary] = useState({});
    const [detail, setDetail] = useState(null);
    const [administrators, setAdministrators] = useState([]);
    const [cursor, setCursor] = useState(null);
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [targetAdmin, setTargetAdmin] = useState("");
    const [resolution, setResolution] = useState("");

    const listEpoch = useRef(0);
    const detailEpoch = useRef(0);

    const refresh = useCallback(async (before = null) => {
        const epoch = ++listEpoch.current;

        try {
            const [list, counts] = await Promise.all([
                api.get("/admin/tasks", {
                    params: {
                        scope,
                        limit: 30,
                        ...(before ? { before } : {}),
                    },
                }),
                api.get("/admin/tasks/summary"),
            ]);

            if (epoch !== listEpoch.current) return;

            if (!Array.isArray(list.data.tasks)) {
                throw new Error("Invalid task list");
            }

            setRows(previous => {
                const combined = before
                    ? [...previous, ...list.data.tasks]
                    : list.data.tasks;

                return [...new Map(
                    combined.map(row => [
                        String(row.id), row,
                    ])
                ).values()];
            });

            setSummary(counts.data.summary || {});
            setCursor(
                list.data.hasMore
                    ? list.data.nextCursor
                    : null
            );

        } catch {
            if (epoch === listEpoch.current) {
                setError("Не удалось загрузить задачи");
            }

        } finally {
            if (epoch === listEpoch.current) {
                setLoading(false);
            }
        }
    }, [scope]);

    const refreshDetail = useCallback(async () => {
        const epoch = ++detailEpoch.current;

        if (!id || !/^[1-9]\d{0,19}$/.test(id)) {
            setDetail(null);
            return;
        }

        try {
            const { data } = await api.get(
                `/admin/tasks/${id}`
            );

            if (epoch === detailEpoch.current) {
                setDetail(data);
            }

        } catch {
            if (epoch === detailEpoch.current) {
                setError("Не удалось открыть задачу");
            }
        }
    }, [id]);

    useEffect(() => {
        setRows([]);
        setCursor(null);
        setLoading(true);
        setError("");

        void refresh();

        const tracker = listEpoch;

        return () => {
            ++tracker.current;
        };
    }, [refresh]);

    useEffect(() => {
        setDetail(null);
        setResolution("");
        setTargetAdmin("");
        setError("");

        void refreshDetail();

        const tracker = detailEpoch;

        return () => {
            ++tracker.current;
        };
    }, [refreshDetail]);

    useEffect(() => {
        let active = true;

        api.get("/admin/tasks/administrators")
            .then(({ data }) => {
                if (active) {
                    setAdministrators(
                        data.administrators || []
                    );
                }
            })
            .catch(() => {});

        return () => {
            active = false;
        };
    }, []);

    useEffect(() => {
        function update() {
            if (
                document.visibilityState !== "visible" ||
                busy
            ) return;

            void refresh();
            void refreshDetail();
        }

        window.addEventListener(
            "admin-notification-received", update
        );

        window.addEventListener("focus", update);

        const timer = setInterval(update, 30000);

        return () => {
            clearInterval(timer);

            window.removeEventListener(
                "admin-notification-received", update
            );

            window.removeEventListener("focus", update);
        };
    }, [refresh, refreshDetail, busy]);

    async function perform(action, extra = {}) {
        if (!detail?.task || busy) return;

        const task = detail.task;

        setBusy(true);
        setError("");

        try {
            await api.post(
                `/admin/tasks/${task.id}/action`,
                {
                    action,
                    expectedVersion: String(task.version),
                    ...extra,
                }
            );

            setTargetAdmin("");
            setResolution("");

            await Promise.all([
                refresh(),
                refreshDetail(),
            ]);

            notifyTaskChange();

        } catch (failure) {
            setError(
                failure.response?.data?.message ||
                "Не удалось выполнить действие"
            );

            void refreshDetail();

        } finally {
            setBusy(false);
        }
    }

    const task = detail?.task;

    const target = task
        ? taskTarget(task, detail.notification)
        : null;

    const active = task?.status === "in_progress";

    const currentAdminId = getCurrentAdminId();

    const canManage = active &&
        currentAdminId !== null &&
        String(task.owner_admin_id) === currentAdminId;

    return (
        <main className="at-page">
            <header className="at-header">
                <div>
                    <h1>Рабочее пространство</h1>
                    <p>Задачи администраторов CargoCamp</p>
                </div>

                <button
                    className="at-button at-neutral"
                    disabled={busy}
                    aria-label="Обновить задачи"
                    onClick={() => {
                        setError("");
                        void refresh();
                        void refreshDetail();
                    }}
                >
                    <FiRefreshCw />
                </button>
            </header>

            <nav className="at-tabs" aria-label="Категории задач">
                {SCOPES.map(([key, label]) => (
                    <button
                        key={key}
                        className={
                            scope === key ? "at-tab active" : "at-tab"
                        }
                        onClick={() => setParams({
                            scope: key,
                        })}
                    >
                        {label}
                        <span>{summary[key] ?? "—"}</span>
                    </button>
                ))}
            </nav>

            {error && (
                <p className="at-error" role="alert">
                    {error}
                </p>
            )}

            <div className={
                `at-layout ${id ? "has-selection" : ""}`
            }>
                <section className="at-list">
                    {loading && !rows.length && (
                        <p role="status">Загрузка…</p>
                    )}

                    {!loading && !rows.length && (
                        <div className="at-empty">
                            <FiCheckCircle />
                            <strong>Нет задач</strong>
                            <span>
                                В этой категории пока ничего нет
                            </span>
                        </div>
                    )}

                    {rows.map(row => (
                        <button
                            key={row.id}
                            className={
                                "at-row" +
                                (String(row.id) === id
                                    ? " selected" : "")
                            }
                            onClick={() => setParams({
                                scope,
                                id: String(row.id),
                            })}
                        >
                            <FiBriefcase />

                            <span>
                                <small>
                                    {TASK_LABELS[row.task_type]
                                        || "Задача"}
                                </small>

                                <strong>{row.title}</strong>

                                <small>
                                    {row.owner_name ||
                                        TASK_STATUS[row.status]}
                                </small>
                            </span>

                            <FiChevronRight />
                        </button>
                    ))}

                    {cursor && (
                        <button
                            className="at-button at-neutral"
                            onClick={() => refresh(cursor)}
                        >
                            Показать ещё
                        </button>
                    )}
                </section>

                <section className="at-detail">
                    {!id && (
                        <div className="at-empty">
                            <FiBriefcase />
                            <span>Выберите задачу</span>
                        </div>
                    )}

                    {id && (
                        <button
                            className="at-back"
                            onClick={() => setParams({ scope })}
                        >
                            <FiArrowLeft />
                            К списку задач
                        </button>
                    )}

                    {task && String(task.id) === id && (
                        <>
                            <div className="at-card">
                                <small>
                                    Задача №{task.id}
                                </small>

                                <h2>{task.title}</h2>

                                <span className="at-status">
                                    {TASK_STATUS[task.status]}
                                </span>

                                <dl className="at-data">
                                    <dt>Ответственный</dt>
                                    <dd>
                                        {task.owner_name || "Не назначен"}
                                    </dd>
                                    <dt>Объект</dt>
                                    <dd>№{task.resource_id}</dd>
                                    <dt>Создана</dt>
                                    <dd>{date(task.created_at)}</dd>
                                    <dt>Обновлена</dt>
                                    <dd>{date(task.updated_at)}</dd>
                                </dl>

                                {task.status === "open" && (
                                    <button
                                        className="at-button at-primary"
                                        disabled={busy}
                                        onClick={() => perform("claim")}
                                    >
                                        {taskActionLabel(task.task_type)}
                                    </button>
                                )}

                                {target && (
                                    <button
                                        className="at-button at-primary"
                                        onClick={() => navigate(target)}
                                    >
                                        Открыть материалы
                                        <FiChevronRight />
                                    </button>
                                )}

                                {task.resolution && (
                                    <p className="at-resolution">
                                        {task.resolution}
                                    </p>
                                )}
                            </div>

                            {canManage && (
                                <div className="at-card">
                                    <h3>Управление задачей</h3>

                                    <label>
                                        Администратор

                                        <select
                                            aria-label="Администратор"
                                            value={targetAdmin}
                                            onChange={event =>
                                                setTargetAdmin(
                                                    event.target.value
                                                )
                                            }
                                        >
                                            <option value="">
                                                Выберите администратора
                                            </option>

                                            {administrators
                                                .filter(admin =>
                                                    String(admin.id) !==
                                                    String(task.owner_admin_id)
                                                )
                                                .map(admin => (
                                                    <option
                                                        key={admin.id}
                                                        value={admin.id}
                                                    >
                                                        {admin.username}
                                                    </option>
                                                ))}
                                        </select>
                                    </label>

                                    <div className="at-actions">
                                        {task.task_type !==
                                            "account_deletion" && (
                                            <button
                                                className="at-button at-neutral"
                                                disabled={busy || !targetAdmin}
                                                onClick={() => perform(
                                                    "transfer",
                                                    {
                                                        targetAdminId:
                                                            Number(targetAdmin),
                                                    }
                                                )}
                                            >
                                                Передать
                                            </button>
                                        )}

                                        <button
                                            className="at-button at-neutral"
                                            disabled={busy || !targetAdmin}
                                            onClick={() => perform(
                                                "add_participant",
                                                {
                                                    targetAdminId:
                                                        Number(targetAdmin),
                                                }
                                            )}
                                        >
                                            Добавить участника
                                        </button>
                                    </div>

                                    {task.task_type !==
                                        "account_deletion" && (
                                        <button
                                            className="at-button at-neutral"
                                            disabled={busy}
                                            onClick={() => perform("release")}
                                        >
                                            Вернуть в общую очередь
                                        </button>
                                    )}

                                    {["support", "payment", "system"]
                                        .includes(task.task_type) && (
                                        <>
                                            <label>
                                                Результат работы

                                                <textarea
                                                    rows={3}
                                                    maxLength={1000}
                                                    value={resolution}
                                                    onChange={event =>
                                                        setResolution(
                                                            event.target.value
                                                        )
                                                    }
                                                    placeholder="Что было сделано?"
                                                />
                                            </label>

                                            <button
                                                className="at-button at-primary"
                                                disabled={
                                                    busy || !resolution.trim()
                                                }
                                                onClick={() => perform(
                                                    "complete",
                                                    { resolution }
                                                )}
                                            >
                                                Завершить задачу
                                            </button>
                                        </>
                                    )}
                                </div>
                            )}

                            <div className="at-card">
                                <h3>Участники</h3>

                                {!detail.participants?.length && (
                                    <p>Дополнительных участников нет</p>
                                )}

                                {detail.participants?.map(person => (
                                    <div
                                        className="at-person"
                                        key={person.admin_id}
                                    >
                                        <span>{person.username}</span>

                                        {canManage && (
                                            <button
                                                className="at-button at-neutral"
                                                disabled={busy}
                                                onClick={() => perform(
                                                    "remove_participant",
                                                    {
                                                        targetAdminId:
                                                            person.admin_id,
                                                    }
                                                )}
                                            >
                                                Удалить
                                            </button>
                                        )}
                                    </div>
                                ))}
                            </div>

                            <div className="at-card">
                                <h3>История задачи</h3>

                                {detail.events?.map(event => (
                                    <div
                                        className="at-event"
                                        key={event.id}
                                    >
                                        <strong>
                                            {EVENTS[event.event_type]
                                                || event.event_type}
                                        </strong>
                                        <span>
                                            {event.actor_name || "Система"}
                                        </span>
                                        <small>{date(event.created_at)}</small>
                                    </div>
                                ))}
                            </div>
                        </>
                    )}
                </section>
            </div>
        </main>
    );
}
