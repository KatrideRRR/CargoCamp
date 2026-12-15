import React, {
    useCallback,
    useEffect,
    useRef,
    useState,
} from "react";

import axiosInstance from "../utils/axiosInstance";
import useAdminQueueRefresh from "../utils/useAdminQueueRefresh";

import {
    isAdminTokenValid,
    refreshAdminSession,
} from "../utils/adminSession";

import "../styles/AdminBenefitsPage.css";
import "../styles/AdminVerificationShared.css";

import AdminDocumentPreview
    from "../components/AdminDocumentPreview";

import AdminVerificationImagePreview
    from "../components/AdminVerificationImagePreview";

const BENEFIT_NAMES = {
    pension_recipient: "Пенсионер",
    disability_status: "Инвалидность",
    large_family_parent: "Многодетная семья",
};

const formatDate = (value) => {
    if (!value) return "—";

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
        return "—";
    }

    return date.toLocaleString("ru-RU");
};

async function ensureAdminSession() {
    if (!isAdminTokenValid(60_000)) {
        await refreshAdminSession();
    }
}

function getErrorMessage(error) {
    return (
        error?.response?.data?.message ||
        "Не удалось выполнить запрос"
    );
}

function AdminBenefitsPage() {
    const [applications, setApplications] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");

    const [selectedId, setSelectedId] =
        useState(() => {
            const id = new URLSearchParams(
                window.location.search
            ).get("applicationId");

            return id &&
                /^[1-9]\d{0,19}$/.test(id) &&
                (id.length < 20 || id <= "18446744073709551615")
                ? id
                : null;
        });
    const [reason, setReason] = useState("");
    const [validUntil, setValidUntil] = useState("");

    const [saving, setSaving] = useState(false);
    const [downloadingId, setDownloadingId] = useState(null);

    const [preview, setPreview] = useState(null);

    const previewRequest = useRef(null);

    const closePreview = useCallback(() => {
        setPreview(null);
    }, []);

    useEffect(() => () => {
        previewRequest.current?.abort();
    }, []);

    const [page, setPage] = useState(1);
    const [hasMore, setHasMore] = useState(false);

    const focusId = useRef(selectedId);

    const requestId = useRef(0);
    const loadingRef = useRef(false);
    const controllerRef = useRef(null);

    const loadApplications = useCallback(async (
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

        if (!background) {
            setLoading(true);
            setError("");
        }

        try {
            await ensureAdminSession();

            if (
                controller.signal.aborted ||
                current !== requestId.current
            ) {
                return;
            }

            const response = await axiosInstance.get(
                "/admin/benefits/pending",
                {
                    params: {
                        ...(page > 1 ? { page } : {}),
                        ...(focusId.current
                            ? { applicationId: focusId.current }
                            : {}),
                    },
                    signal: controller.signal,
                }
            );

            if (
                controller.signal.aborted ||
                current !== requestId.current
            ) {
                return;
            }

            const items = response.data?.applications;

            if (!Array.isArray(items)) {
                throw new Error("Invalid applications response");
            }

            setApplications(items);

            setHasMore(response.data?.hasMore === true);

            if (
                !background &&
                focusId.current &&
                !items.some(
                    item => String(item.id) === focusId.current
                )
            ) {
                setError(
                    "Заявка уже рассмотрена или не найдена"
                );
                setSelectedId(null);
                focusId.current = null;
            }
        } catch (error) {
            if (
                current === requestId.current &&
                !controller.signal.aborted &&
                !background
            ) {
                setError(getErrorMessage(error));
            }
        } finally {
            if (current === requestId.current) {
                loadingRef.current = false;
                controllerRef.current = null;
                setLoading(false);
            }
        }
    }, [page]);

    useEffect(() => {
        const tracker = requestId;
        const loadingTracker = loadingRef;
        const controllerTracker = controllerRef;

        void loadApplications();

        return () => {
            ++tracker.current;
            controllerTracker.current?.abort();
            controllerTracker.current = null;
            loadingTracker.current = false;
        };
    }, [loadApplications]);

    useAdminQueueRefresh(
        loadApplications,
        saving || downloadingId !== null || Boolean(preview)
    );

    const selectedApplication =
        applications.find(
            (item) => String(item.id) === String(selectedId)
        ) || null;

    const selectApplication = (application) => {
        if (saving || downloadingId !== null) return;

        if (String(selectedId) === String(application.id)) {
            focusId.current = null;
            setSelectedId(null);
            return;
        }

        focusId.current = null;

        setSelectedId(application.id);
        setReason("");
        setValidUntil("");
        setError("");
    };

    const previewDocument = async (application, document) => {
        if (saving || previewRequest.current) return;

        const controller = new AbortController();
        previewRequest.current = controller;

        setDownloadingId(document.id);
        setError("");

        try {
            await ensureAdminSession();

            if (controller.signal.aborted) return;

            const response = await axiosInstance.get(
                `/admin/benefits/${application.id}/document/${document.id}`,
                {
                    responseType: "blob",
                    signal: controller.signal,
                }
            );

            if (controller.signal.aborted) return;

            const mimeType = String(
                document.mimeType || ""
            );

            const extension = {
                "application/pdf": "pdf",
                "image/jpeg": "jpg",
                "image/png": "png",
            }[mimeType];

            if (!extension) {
                throw new Error(
                    "Неподдерживаемый формат документа"
                );
            }

            const blob = new Blob(
                [response.data],
                { type: mimeType }
            );

            if (!blob.size) {
                throw new Error("Пустой документ");
            }

            setPreview({
                title: `Документ №${document.id}`,
                filename: `benefit-${application.id}-document-${document.id}.${extension}`,
                mimeType,
                blob,
            });

        } catch (err) {
            if (!controller.signal.aborted) {
                setError(
                    err?.response?.data?.message ||
                    err.message ||
                    "Не удалось открыть документ"
                );
            }
        } finally {
            if (previewRequest.current === controller) {
                previewRequest.current = null;

                if (!controller.signal.aborted) {
                    setDownloadingId(null);
                }
            }
        }
    };

    const downloadDocument = async (
        application,
        document
    ) => {
        try {
            setDownloadingId(document.id);
            setError("");

            await ensureAdminSession();

            const response = await axiosInstance.get(
                `/admin/benefits/${application.id}/document/${document.id}`,
                {
                    responseType: "blob",
                }
            );

            const mimeType = String(
                document.mimeType || ""
            );

            const extension =
                mimeType === "application/pdf"
                    ? "pdf"
                    : mimeType === "image/png"
                        ? "png"
                        : "jpg";

            const blob = new Blob(
                [response.data],
                {
                    type:
                        mimeType ||
                        "application/octet-stream",
                }
            );

            const objectUrl = URL.createObjectURL(blob);

            const link = window.document.createElement("a");

            link.href = objectUrl;
            link.download =
                `benefit-${application.id}-document-${document.id}.${extension}`;

            window.document.body.appendChild(link);
            link.click();
            link.remove();

            setTimeout(() => {
                URL.revokeObjectURL(objectUrl);
            }, 1000);
        } catch (err) {
            setError(
                "Не удалось получить документ. " +
                getErrorMessage(err)
            );
        } finally {
            setDownloadingId(null);
        }
    };

    const submitDecision = async (action) => {
        if (
            !selectedApplication ||
            saving ||
            downloadingId !== null
        ) return;

        if (
            action === "approve" &&
            !selectedApplication.documents?.length
        ) {
            setError(
                "Нельзя подтвердить льготу без документов"
            );
            return;
        }

        if (action === "approve" && !validUntil) {
            setError(
                "Укажите дату следующей проверки льготы"
            );
            return;
        }

        if (
            action === "reject" &&
            reason.trim().length < 5
        ) {
            setError(
                "Укажите причину отклонения — минимум 5 символов"
            );
            return;
        }

        const confirmed = window.confirm(
            action === "approve"
                ? "Подтвердить льготу пользователя?"
                : "Отклонить заявку?"
        );

        if (!confirmed) return;

        try {
            setSaving(true);
            setError("");

            await ensureAdminSession();

            await axiosInstance.post(
                `/admin/benefits/${selectedApplication.id}/decision`,
                {
                    action,
                    reason: reason.trim(),
                    ...(action === "approve"
                        ? { validUntil }
                        : {}),
                }
            );

            setSelectedId(null);
            setReason("");
            setValidUntil("");

            focusId.current = null;

            await loadApplications();
        } catch (err) {
            setError(getErrorMessage(err));
        } finally {
            setSaving(false);
        }
    };

    return (
        <main className="admin-benefits-page admin-verification-page">
            <div className="admin-benefits-container">
                <header className="admin-benefits-header">
                    <div>
                        <h1>Проверка льгот</h1>
                        <p>
                            Пенсионеры, люди с инвалидностью
                            и многодетные семьи
                        </p>
                    </div>

                    <button
                        type="button"
                        className="admin-benefits-refresh"
                        onClick={() => void loadApplications()}
                        disabled={
                            loading ||
                            saving ||
                            downloadingId !== null
                        }
                    >
                        {loading
                            ? "Обновляем..."
                            : "Обновить"}
                    </button>
                </header>

                <section className="admin-benefits-summary">
                    <div className="admin-benefits-summary-value">
                        {applications.length}
                    </div>

                    <div>
                        <strong>Ожидают проверки</strong>
                        <p>
                            Заявки на текущей странице очереди
                        </p>
                    </div>
                </section>

                {error && (
                    <div
                        className="admin-benefits-error"
                        role="alert"
                    >
                        {error}
                    </div>
                )}

                {loading ? (
                    <p>Загружаем заявки...</p>
                ) : applications.length === 0 ? (
                    <div className="admin-benefits-empty">
                        Новых заявок пока нет
                    </div>
                ) : (
                    <div className="admin-benefits-list">
                        {applications.map((application) => {
                            const isOpen =
                                String(selectedId) ===
                                String(application.id);

                            return (
                                <article
                                    className={
                                        "admin-benefits-card" +
                                        (isOpen
                                            ? " verification-selected"
                                            : "")
                                    }
                                    key={application.id}
                                >
                                    <div className="admin-benefits-card-top">
                                        <div>
                                            <span className="admin-benefits-badge">
                                                {BENEFIT_NAMES[
                                                    application.benefitCode
                                                    ] || application.benefitCode}
                                            </span>

                                            <h2>
                                                {application.user?.username ||
                                                    "Пользователь"}
                                            </h2>

                                            <p>
                                                ID пользователя:{" "}
                                                {application.userId}
                                            </p>

                                            <p>
                                                Телефон:{" "}
                                                {application.user?.phone ||
                                                    "Не указан"}
                                            </p>

                                            <p>
                                                Подана:{" "}
                                                {formatDate(
                                                    application.submittedAt
                                                )}
                                            </p>
                                        </div>

                                        <button
                                            type="button"
                                            className="admin-benefits-open"
                                            aria-expanded={isOpen}
                                            disabled={
                                                saving ||
                                                downloadingId !== null
                                            }
                                            onClick={() =>
                                                selectApplication(application)
                                            }
                                        >
                                            {isOpen
                                                ? "Свернуть"
                                                : "Рассмотреть"}
                                        </button>
                                    </div>

                                    {isOpen && selectedApplication && (
                                        <div className="admin-benefits-details">
                                            <h3>Документы</h3>

                                            {application.documents?.length ? (
                                                <div className="admin-benefits-documents">
                                                    {application.documents.map(
                                                        (file) => (
                                                            <div
                                                                className="verification-document-actions"
                                                                key={file.id}
                                                            >
                                                            <button
                                                                type="button"
                                                                onClick={() =>
                                                                    downloadDocument(
                                                                        application,
                                                                        file
                                                                    )
                                                                }
                                                                disabled={
                                                                    downloadingId !== null ||
                                                                    saving
                                                                }
                                                            >
                                                                {downloadingId ===
                                                                file.id
                                                                    ? "Загружаем..."
                                                                    : `Получить документ №${file.id}`}
                                                            </button>

                                                            <button
                                                                type="button"
                                                                disabled={saving || downloadingId !== null}
                                                                onClick={() => previewDocument(application, file)}
                                                            >
                                                                Открыть документ
                                                            </button>
                                                            </div>
                                                        )
                                                    )}
                                                </div>
                                            ) : (
                                                <p>
                                                    Документы отсутствуют
                                                </p>
                                            )}

                                            <label className="admin-benefits-label">
                                                Дата следующей проверки
                                                <input
                                                    type="date"
                                                    value={validUntil}
                                                    onChange={(e) =>
                                                        setValidUntil(
                                                            e.target.value
                                                        )
                                                    }
                                                />
                                            </label>

                                            <label className="admin-benefits-label">
                                                Комментарий к решению
                                                <textarea
                                                    value={reason}
                                                    maxLength={500}
                                                    rows={3}
                                                    placeholder="Причина отклонения или служебный комментарий"
                                                    onChange={(e) =>
                                                        setReason(
                                                            e.target.value
                                                        )
                                                    }
                                                />
                                            </label>

                                            <div className="admin-benefits-actions">
                                                <button
                                                    type="button"
                                                    className="admin-benefits-approve"
                                                    disabled={
                                                        saving ||
                                                        !application.documents?.length
                                                    }
                                                    onClick={() =>
                                                        submitDecision(
                                                            "approve"
                                                        )
                                                    }
                                                >
                                                    Подтвердить
                                                </button>

                                                <button
                                                    type="button"
                                                    className="admin-benefits-reject"
                                                    disabled={saving}
                                                    onClick={() =>
                                                        submitDecision(
                                                            "reject"
                                                        )
                                                    }
                                                >
                                                    Отклонить
                                                </button>
                                            </div>

                                            <p className="admin-benefits-privacy">
                                                Не указывайте диагнозы
                                                или другую чувствительную
                                                информацию в комментариях.
                                            </p>
                                        </div>
                                    )}
                                </article>
                            );
                        })}
                    </div>
                )}

                {(page > 1 || hasMore) && (
                    <nav
                        className="verification-pagination"
                        aria-label="Страницы заявок"
                    >
                        <button
                            type="button"
                            disabled={
                                page === 1 ||
                                loading ||
                                saving ||
                                downloadingId !== null
                            }
                            onClick={() => {
                                focusId.current = null;
                                setSelectedId(null);
                                setPage(value => value - 1);
                            }}
                        >
                            Назад
                        </button>

                        <span>Страница {page}</span>

                        <button
                            type="button"
                            disabled={
                                !hasMore ||
                                loading ||
                                saving ||
                                downloadingId !== null
                            }
                            onClick={() => {
                                focusId.current = null;
                                setSelectedId(null);
                                setPage(value => value + 1);
                            }}
                        >
                            Далее
                        </button>
                    </nav>
                )}
            </div>
            {preview && (
                preview.mimeType === "application/pdf" ? (
                    <AdminDocumentPreview
                        document={preview}
                        onClose={closePreview}
                    />
                ) : (
                    <AdminVerificationImagePreview
                        document={preview}
                        onClose={closePreview}
                    />
                )
            )}
        </main>
    );
}

export default AdminBenefitsPage;