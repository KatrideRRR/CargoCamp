import React, {
    useCallback,
    useEffect,
    useRef,
    useState,
} from "react";

import { Link } from "react-router-dom";
import api from "../utils/axiosInstance";
import useAdminQueueRefresh from "../utils/useAdminQueueRefresh";
import "../styles/AdminAccountDeletionPage.css";

const BASE = "/admin/account-deletion";
const PAGE_SIZE = 50;

const STATUSES = {
    requested: "Новое",
    processing: "В обработке",
    completed: "Завершено",
    rejected: "Отклонено",
};

const STATES = {
    active: "Активен",
    deleting: "Удаляется",
    deleted: "Удалён",
};

const DOCUMENT_TYPES = {
    identity: "Документ личности",
    benefit: "Документ о льготе",
};

const RETENTION = {
    signature_evidence: "Доказательство электронной подписи",
    retention_active: "Срок хранения не истёк",
    retention_expired: "Срок хранения истёк",
    retention_undefined: "Срок хранения не определён",
};

function formatDate(value) {
    if (!value) return "—";

    const date = new Date(value);

    return Number.isNaN(date.getTime())
        ? "—"
        : date.toLocaleString("ru-RU");
}

function errorMessage(error) {
    return error.response?.data?.message ||
        "Не удалось выполнить операцию";
}

export default function AdminAccountDeletionPage() {
    const [requests, setRequests] = useState([]);
    const [summary, setSummary] = useState({});
    const [filter, setFilter] = useState("");
    const [offset, setOffset] = useState(0);
    const [selected, setSelected] = useState(null);
    const [inspection, setInspection] = useState(null);

    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");

    const [confirmation, setConfirmation] = useState(false);
    const [rejectOpen, setRejectOpen] = useState(false);
    const [reason, setReason] = useState("");

    const requestId = useRef(0);
    const loadingRef = useRef(false);
    const controllerRef = useRef(null);

    const loadRequests = useCallback(async (
        background = false
    ) => {
        background = background === true;

        if (background && loadingRef.current) {
            return;
        }

        const current = ++requestId.current;

        controllerRef.current?.abort();

        const controller = new AbortController();
        controllerRef.current = controller;
        loadingRef.current = true;

        if (!background) setLoading(true);

        try {
            const { data } = await api.get(BASE, {
                signal: controller.signal,
                params: {
                    ...(filter ? { status: filter } : {}),
                    limit: PAGE_SIZE,
                    offset,
                },
            });

            if (
                controller.signal.aborted ||
                current !== requestId.current
            ) {
                return;
            }

            if (!Array.isArray(data.requests)) {
                throw new Error("Invalid requests response");
            }

            setRequests(data.requests);
            setSummary(data.summary || {});
        } catch (error) {
            if (
                current === requestId.current &&
                !controller.signal.aborted &&
                !background
            ) {
                throw error;
            }
        } finally {
            if (current === requestId.current) {
                loadingRef.current = false;
                controllerRef.current = null;
                setLoading(false);
            }
        }
    }, [filter, offset]);

    useEffect(() => {
        const tracker = requestId;
        const loadingTracker = loadingRef;
        const controllerTracker = controllerRef;

        let active = true;

        loadRequests().catch(error => {
            if (active) {
                setError(errorMessage(error));
            }
        });

        return () => {
            active = false;
            ++tracker.current;
            controllerTracker.current?.abort();
            controllerTracker.current = null;
            loadingTracker.current = false;
        };
    }, [loadRequests]);

    useAdminQueueRefresh(
        loadRequests,
        busy || selected !== null
    );

    useEffect(() => {
        const id = new URLSearchParams(
            window.location.search
        ).get("applicationId");

        if (
            !id ||
            !/^[1-9]\\d{0,19}$/.test(id) ||
            (id.length === 20 && id > "18446744073709551615")
        ) {
            return;
        }

        let active = true;
        const controller = new AbortController();

        async function openApplication() {
            try {
                const { data } = await api.get(
                    `${BASE}/${id}/inspection`,
                    {
                        signal: controller.signal,
                    }
                );

                if (!active) return;

                const request = data.inspection?.request;

                if (!request) {
                    throw new Error("Invalid inspection");
                }

                setSelected({
                    id: String(request.id),
                    user_id: request.userId,
                    status: request.status,
                });

                setInspection(data.inspection);

            } catch (error) {
                if (active && !controller.signal.aborted) {
                    setError(
                        error.response?.data?.message ||
                        "Не удалось открыть заявление"
                    );
                }
            }
        }

        void openApplication();

        return () => {
            active = false;
            controller.abort();
        };
    }, []);

    async function readInspection(id) {
        const { data } = await api.get(
            `${BASE}/${id}/inspection`
        );

        setInspection(data.inspection);
    }

    async function openRequest(request) {
        if (busy) return;

        setSelected(request);
        setInspection(null);
        setConfirmation(false);
        setRejectOpen(false);
        setReason("");
        setError("");
        setNotice("");
        setBusy(true);

        try {
            await readInspection(request.id);
        } catch (error) {
            setError(errorMessage(error));
        } finally {
            setBusy(false);
        }
    }

    async function perform(action, payload = {}) {
        if (!selected || busy) return;

        const id = selected.id;

        setBusy(true);
        setError("");
        setNotice("");

        try {
            const { data } = await api.post(
                `${BASE}/${id}/${action}`,
                payload
            );

            if (action === "execute") {
                setNotice(
                    data.result?.completed
                        ? "Аккаунт успешно удалён"
                        : "Удаление ещё не завершено"
                );
            } else {
                setNotice(
                    action === "process"
                        ? "Заявление принято в обработку"
                        : "Заявление отклонено"
                );
            }
        } catch (error) {
            const result = error.response?.data?.result;

            if (result?.executionInProgress) {
                setError(
                    "Удаление уже выполняется. Обновите состояние позже."
                );
            } else if (result?.requiresReview) {
                setError(
                    "Необходимо устранить обстоятельства, препятствующие удалению."
                );
            } else if (result?.retryRequired) {
                setError(
                    "Очистка не завершена. Повторите попытку после проверки."
                );
            } else {
                setError(errorMessage(error));
            }
        } finally {
            setConfirmation(false);
            setRejectOpen(false);

            try {
                await loadRequests();
                await readInspection(id);
            } catch (error) {
                setError(previous =>
                    previous || errorMessage(error)
                );
            } finally {
                setBusy(false);
            }
        }
    }

    const requestStatus =
        inspection?.request?.status || selected?.status;

    const accountState = inspection?.account?.state;
    const eligibility = inspection?.eligibility;
    const retention = inspection?.retention;

    const canReject =
        accountState === "active" &&
        ["requested", "processing"].includes(requestStatus);

    const canExecute =
        requestStatus === "processing" &&
        (
            accountState === "deleting" ||
            (
                accountState === "active" &&
                inspection?.requiresReview === false
            )
        );

    const total = Number(
        filter ? summary[filter] : summary.total
    ) || 0;

    return (
        <main className="ad-page">
            <div className="ad-container">
                <header className="ad-header">
                    <Link to="/dashboard">
                        ← Главная
                    </Link>

                    <h1>Удаление аккаунтов</h1>

                    <button
                        disabled={busy || loading}
                        onClick={() => {
                            setError("");
                            loadRequests().catch(error =>
                                setError(errorMessage(error))
                            );
                        }}
                    >
                        Обновить
                    </button>
                </header>

                <div className="ad-stats">
                    {Object.entries(STATUSES).map(
                        ([key, label]) => (
                            <button
                                key={key}
                                disabled={busy}
                                className={
                                    filter === key
                                        ? "ad-stat selected"
                                        : "ad-stat"
                                }
                                onClick={() => {
                                    setFilter(key);
                                    setOffset(0);
                                }}
                            >
                                <strong>
                                    {Number(summary[key]) || 0}
                                </strong>
                                <span>{label}</span>
                            </button>
                        )
                    )}
                </div>

                <div className="ad-toolbar">
                    <button
                        disabled={busy}
                        onClick={() => {
                            setFilter("");
                            setOffset(0);
                        }}
                    >
                        Все заявления
                    </button>

                    <span>Всего: {total}</span>
                </div>

                {error && (
                    <div className="ad-error" role="alert">
                        {error}
                    </div>
                )}

                {notice && (
                    <div className="ad-notice" role="status">
                        {notice}
                    </div>
                )}

                {loading ? (
                    <p>Загрузка...</p>
                ) : requests.length === 0 ? (
                    <div className="ad-card">
                        Заявлений нет
                    </div>
                ) : (
                    <div className="ad-list">
                        {requests.map(request => (
                            <button
                                key={request.id}
                                disabled={busy}
                                className={
                                    selected?.id === request.id
                                        ? "ad-request selected"
                                        : "ad-request"
                                }
                                onClick={() => openRequest(request)}
                            >
                                <div>
                                    <strong>
                                        {request.username ||
                                            "Пользователь"}
                                    </strong>

                                    <small>
                                        ID пользователя:
                                        {" "}{request.user_id}
                                    </small>

                                    <small>
                                        Заявление №{request.id}
                                        {" · "}
                                        {formatDate(
                                            request.requested_at
                                        )}
                                    </small>
                                </div>

                                <span className={
                                    `ad-status ${request.status}`
                                }>
                                    {STATUSES[request.status] ||
                                        request.status}
                                </span>
                            </button>
                        ))}
                    </div>
                )}

                <div className="ad-toolbar">
                    <button
                        disabled={busy || loading || offset === 0}
                        onClick={() =>
                            setOffset(value =>
                                Math.max(0, value - PAGE_SIZE)
                            )
                        }
                    >
                        Назад
                    </button>

                    <button
                        disabled={
                            busy ||
                            loading ||
                            offset + PAGE_SIZE >= total
                        }
                        onClick={() =>
                            setOffset(value => value + PAGE_SIZE)
                        }
                    >
                        Далее
                    </button>
                </div>

                {selected && (
                    <section className="ad-card ad-detail">
                        <div className="ad-toolbar">
                            <h2>Заявление №{selected.id}</h2>

                            <button
                                disabled={busy}
                                onClick={() => {
                                    setSelected(null);
                                    setInspection(null);
                                    setConfirmation(false);
                                    setRejectOpen(false);
                                }}
                            >
                                Закрыть
                            </button>
                        </div>

                        <p>
                            {selected.username ||
                                "Пользователь"}
                            {" · ID "}
                            {selected.user_id}
                        </p>

                        <p>
                            Статус:{" "}
                            <strong>
                                {STATUSES[requestStatus]}
                            </strong>
                        </p>

                        {!inspection ? (
                            <button
                                disabled={busy}
                                onClick={() =>
                                    openRequest(selected)
                                }
                            >
                                {busy
                                    ? "Проверка..."
                                    : "Повторить проверку"}
                            </button>
                        ) : (
                            <>
                                <p>
                                    Аккаунт:{" "}
                                    <strong>
                                        {STATES[accountState] ||
                                            accountState}
                                    </strong>
                                </p>

                                <div className="ad-checks">
                                    <div>
                                        Обычные заказы
                                        <strong>
                                            {eligibility?.regularOrders ?? "—"}
                                        </strong>
                                    </div>

                                    <div>
                                        Экспресс-заказы
                                        <strong>
                                            {eligibility?.expressOrders ?? "—"}
                                        </strong>
                                    </div>

                                    <div>
                                        Задолженность
                                        <strong>
                                            {(
                                                Number(
                                                    eligibility?.debt || 0
                                                ) / 100
                                            ).toFixed(2)} ₽
                                        </strong>
                                    </div>

                                    <div>
                                        Открытые споры
                                        <strong>
                                            {eligibility?.disputes ?? "—"}
                                        </strong>
                                    </div>
                                </div>

                                <h3>Финансовые обязательства</h3>

                                {eligibility?.issues?.length ? (
                                    <div className="ad-warning">
                                        {eligibility.issues.map(
                                            issue => (
                                                <p key={issue.code}>
                                                    {issue.message}
                                                    {issue.count !== undefined
                                                        ? `: ${issue.count}`
                                                        : ""}
                                                </p>
                                            )
                                        )}
                                    </div>
                                ) : (
                                    <p>Препятствий не обнаружено</p>
                                )}

                                <h3>Хранение документов</h3>

                                {retention?.documents?.length ? (
                                    retention.documents.map(doc => (
                                        <div
                                            className="ad-document"
                                            key={`${doc.type}-${doc.id}`}
                                        >
                                            <strong>
                                                {DOCUMENT_TYPES[doc.type]}
                                                {" №"}{doc.id}
                                            </strong>
                                            <span>
                                                {RETENTION[doc.classification]}
                                            </span>
                                            <small>
                                                Хранение до:{" "}
                                                {formatDate(
                                                    doc.retentionUntil
                                                )}
                                            </small>
                                        </div>
                                    ))
                                ) : (
                                    <p>Документы отсутствуют</p>
                                )}

                                {inspection.requiresReview && (
                                    <div className="ad-warning">
                                        Требуется дополнительная проверка.
                                        Удаление пока не может быть
                                        безопасно завершено.
                                    </div>
                                )}

                                <div className="ad-actions">
                                    <button
                                        disabled={busy}
                                        onClick={() =>
                                            openRequest(selected)
                                        }
                                    >
                                        Проверить повторно
                                    </button>

                                    {requestStatus === "requested" &&
                                        accountState === "active" && (
                                        <button
                                            className="ad-primary"
                                            disabled={busy}
                                            onClick={() =>
                                                perform("process")
                                            }
                                        >
                                            Принять в обработку
                                        </button>
                                    )}

                                    {canExecute && (
                                        <button
                                            disabled={busy}
                                            className="ad-danger"
                                            onClick={() => {
                                                setConfirmation(true);
                                                setRejectOpen(false);
                                            }}
                                        >
                                            {accountState === "deleting"
                                                ? "Продолжить удаление"
                                                : "Удалить аккаунт"}
                                        </button>
                                    )}

                                    {canReject && (
                                        <button
                                            disabled={busy}
                                            onClick={() => {
                                                setRejectOpen(true);
                                                setConfirmation(false);
                                            }}
                                        >
                                            Отклонить
                                        </button>
                                    )}
                                </div>

                                {confirmation && (
                                    <div className="ad-warning">
                                        <h3>
                                            Подтверждение удаления
                                        </h3>

                                        <p>
                                            Аккаунт пользователя
                                            №{selected.user_id} будет
                                            необратимо отключён.
                                        </p>

                                        <p>
                                            Документы и сведения,
                                            подлежащие обязательному
                                            хранению, сохраняются.
                                        </p>

                                        <div className="ad-actions">
                                            <button
                                                disabled={busy}
                                                onClick={() =>
                                                    setConfirmation(false)
                                                }
                                            >
                                                Отмена
                                            </button>

                                            <button
                                                className="ad-danger"
                                                disabled={busy}
                                                onClick={() =>
                                                    perform("execute", {
                                                        confirmed: true,
                                                    })
                                                }
                                            >
                                                Подтвердить удаление
                                            </button>
                                        </div>
                                    </div>
                                )}

                                {rejectOpen && (
                                    <div className="ad-reject">
                                        <label htmlFor="reject-reason">
                                            Причина отклонения
                                        </label>

                                        <textarea
                                            id="reject-reason"
                                            value={reason}
                                            maxLength={1000}
                                            disabled={busy}
                                            onChange={event =>
                                                setReason(
                                                    event.target.value
                                                )
                                            }
                                        />

                                        <div className="ad-actions">
                                            <button
                                                disabled={busy}
                                                onClick={() =>
                                                    setRejectOpen(false)
                                                }
                                            >
                                                Отмена
                                            </button>

                                            <button
                                                disabled={
                                                    busy || !reason.trim()
                                                }
                                                onClick={() =>
                                                    perform("reject", {
                                                        reason: reason.trim(),
                                                    })
                                                }
                                            >
                                                Подтвердить отклонение
                                            </button>
                                        </div>
                                    </div>
                                )}

                                {busy && (
                                    <p role="status">
                                        Выполняется операция...
                                    </p>
                                )}
                            </>
                        )}
                    </section>
                )}
            </div>
        </main>
    );
}
