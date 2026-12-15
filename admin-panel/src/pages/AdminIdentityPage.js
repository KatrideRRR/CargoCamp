import React, {
    useCallback,
    useEffect,
    useRef,
    useState,
} from "react";

import { Link } from "react-router-dom";

import axiosInstance from "../utils/axiosInstance";
import useAdminQueueRefresh from "../utils/useAdminQueueRefresh";

import {
    isAdminTokenValid,
    refreshAdminSession,
} from "../utils/adminSession";
import AdminContractEvidencePanel
    from "../components/AdminContractEvidencePanel";
import "../styles/AdminIdentityPage.css";
import "../styles/AdminVerificationShared.css";

import AdminDocumentPreview
    from "../components/AdminDocumentPreview";

import AdminVerificationImagePreview
    from "../components/AdminVerificationImagePreview";
import VerifiedIdentityManagement
    from "../components/VerifiedIdentityManagement";

const DOCUMENT_TYPES = {
    passport_page: "Документ, удостоверяющий личность",
    other_identity_document: "Другой документ",
};


function formatDate(value) {
    if (!value) return "—";

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
        return "—";
    }

    return date.toLocaleString("ru-RU");
}


function formatSize(bytes) {
    if (!Number.isFinite(Number(bytes))) {
        return "—";
    }

    return `${(Number(bytes) / 1024).toFixed(1)} КБ`;
}


function formatInputDate(date) {
    const year = date.getFullYear();

    const month = String(
        date.getMonth() + 1
    ).padStart(2, "0");

    const day = String(
        date.getDate()
    ).padStart(2, "0");

    return `${year}-${month}-${day}`;
}


function getDefaultExpiryDate() {
    const date = new Date();

    date.setFullYear(
        date.getFullYear() + 1
    );

    return formatInputDate(date);
}


function getErrorMessage(error) {
    return (
        error?.response?.data?.message &&
        typeof error.response.data.message === "string"
            ? error.response.data.message
            : "Не удалось выполнить запрос"
    );
}


async function ensureAdminSession() {
    if (!isAdminTokenValid(60 * 1000)) {
        await refreshAdminSession();
    }
}


function AdminIdentityPage() {
    const [applications, setApplications] =
        useState([]);

    const [loading, setLoading] =
        useState(true);

    const [error, setError] =
        useState("");

    const [success, setSuccess] =
        useState("");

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

    const [validUntil, setValidUntil] =
        useState(getDefaultExpiryDate);

    const [reason, setReason] =
        useState("");

    const [documentsChecked, setDocumentsChecked] =
        useState(false);

    const [saving, setSaving] =
        useState(false);

    const [downloadingId, setDownloadingId] =
        useState(null);


    /*
     * Загрузка очереди заявок.
     *
     * API возвращает до 50 ожидающих заявок.
     */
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
                "/admin/identity/pending",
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


    /*
     * Выбранная заявка.
     */
    const selectedApplication =
        applications.find(
            (application) =>
                String(application.id) ===
                String(selectedId)
        ) || null;


    /*
     * Открываем или закрываем заявку.
     */
    const selectApplication = (application) => {
        if (saving || downloadingId !== null) return;

        if (
            String(selectedId) ===
            String(application.id)
        ) {
            focusId.current = null;
            setSelectedId(null);
            return;
        }

        focusId.current = null;

        setSelectedId(application.id);

        setReason("");

        setValidUntil(
            getDefaultExpiryDate()
        );

        setDocumentsChecked(false);

        setError("");
        setSuccess("");
    };


    /*
     * Скачивание документов.
     *
     * Запрос выполняется с JWT администратора.
     *
     * Сервер:
     * - проверяет сессию;
     * - проверяет принадлежность документа;
     * - расшифровывает файл;
     * - проверяет SHA-256;
     * - записывает событие аудита.
     */
    const previewDocument = async (application, file) => {
        if (saving || previewRequest.current) return;

        const controller = new AbortController();
        previewRequest.current = controller;

        setDownloadingId(file.id);
        setError("");

        try {
            await ensureAdminSession();

            if (controller.signal.aborted) return;

            const response = await axiosInstance.get(
                `/admin/identity/${application.id}/document/${file.id}`,
                {
                    responseType: "blob",
                    signal: controller.signal,
                }
            );

            if (controller.signal.aborted) return;

            const mimeType = String(
                file.mimeType || ""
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
                title: `Документ №${file.id}`,
                filename: `identity-${application.id}-document-${file.id}.${extension}`,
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
        file
    ) => {
        let objectUrl = null;

        try {
            setDownloadingId(file.id);
            setError("");

            await ensureAdminSession();

            const response = await axiosInstance.get(
                `/admin/identity/${application.id}/document/${file.id}`,
                {
                    responseType: "blob",
                }
            );

            const mimeType =
                String(file.mimeType || "");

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

            objectUrl =
                URL.createObjectURL(blob);

            const link =
                window.document.createElement("a");

            link.href = objectUrl;

            link.download =
                `identity-${application.id}-document-${file.id}.${extension}`;

            window.document.body.appendChild(
                link
            );

            link.click();
            link.remove();

        } catch (err) {
            setError(
                "Не удалось получить документ. " +
                getErrorMessage(err)
            );

        } finally {
            if (objectUrl) {
                const urlToRevoke = objectUrl;

                window.setTimeout(() => {
                    URL.revokeObjectURL(
                        urlToRevoke
                    );
                }, 1000);
            }

            setDownloadingId(null);
        }
    };


    /*
     * Подтверждение или отклонение личности.
     *
     * Backend принимает:
     *
     * action: approve | reject
     * reason: string
     * validUntil: YYYY-MM-DD
     */
    const submitDecision = async (action) => {
        if (
            !selectedApplication ||
            saving ||
            downloadingId !== null ||
            preview
        ) {
            return;
        }

        if (
            !["approve", "reject"].includes(action)
        ) {
            return;
        }

        if (action === "approve") {
            if (
                !selectedApplication.documents?.length
            ) {
                setError(
                    "Нельзя подтвердить личность без документов"
                );
                return;
            }

            if (!documentsChecked) {
                setError(
                    "Подтвердите, что вы проверили документы"
                );
                return;
            }

            if (!validUntil) {
                setError(
                    "Укажите дату следующей проверки"
                );
                return;
            }
        }

        if (
            action === "reject" &&
            reason.trim().length < 5
        ) {
            setError(
                "Укажите причину отказа — минимум 5 символов"
            );
            return;
        }

        const confirmationText =
            action === "approve"
                ? "Вы действительно проверили документы и хотите подтвердить личность пользователя?"
                : "Отклонить заявку на подтверждение личности?";

        if (
            !window.confirm(confirmationText)
        ) {
            return;
        }

        try {
            setSaving(true);

            setError("");
            setSuccess("");

            await ensureAdminSession();

            const response =
                await axiosInstance.post(
                    `/admin/identity/${selectedApplication.id}/decision`,
                    {
                        action,

                        reason: reason.trim(),

                        ...(action === "approve"
                            ? { validUntil }
                            : {}),
                    }
                );

            setSuccess(
                response.data?.message ||
                "Решение успешно сохранено"
            );

            setSelectedId(null);

            setDocumentsChecked(false);

            setReason("");

            focusId.current = null;

            await loadApplications();

        } catch (err) {
            setError(
                getErrorMessage(err)
            );

        } finally {
            setSaving(false);
        }
    };


    return (
        <main className="admin-identity-page admin-verification-page">
            <div className="admin-identity-container">

                <header className="admin-identity-header">
                    <div>
                        <Link
                            to="/dashboard"
                            className="admin-identity-back"
                        >
                            ← Панель администратора
                        </Link>

                        <h1>
                            Проверка личности
                        </h1>

                        <p>
                            Рассмотрение заявок на
                            подтверждение личности пользователей
                        </p>
                    </div>

                    <button
                        type="button"
                        className="admin-identity-refresh"
                        onClick={() => void loadApplications()}
                        disabled={loading || saving}
                    >
                        {loading
                            ? "Обновляем..."
                            : "Обновить"}
                    </button>
                </header>

                <section className="admin-identity-summary">
                    <div className="admin-identity-counter">
                        {applications.length}
                    </div>

                    <div>
                        <strong>
                            Ожидают проверки
                        </strong>

                        <p>
                            Заявки на текущей странице очереди
                        </p>
                    </div>
                </section>


                {error && (
                    <div
                        className="admin-identity-error"
                        role="alert"
                    >
                        {error}
                    </div>
                )}


                {success && (
                    <div
                        className="admin-identity-success"
                        role="status"
                    >
                        {success}
                    </div>
                )}


                {loading ? (
                    <div className="admin-identity-empty">
                        Загружаем заявки...
                    </div>
                ) : applications.length === 0 ? (
                    <div className="admin-identity-empty">
                        <span
                            className="admin-identity-empty-icon"
                            aria-hidden="true"
                        >
                            ✓
                        </span>

                        <h2>
                            Все заявки рассмотрены
                        </h2>

                        <p>
                            Новых заявок на проверку
                            личности пока нет.
                        </p>
                    </div>
                ) : (
                    <div className="admin-identity-list">

                        {applications.map((application) => {
                            const isOpen =
                                String(selectedId) ===
                                String(application.id);

                            const documents =
                                Array.isArray(
                                    application.documents
                                )
                                    ? application.documents
                                    : [];

                            return (
                                <article
                                    className={
                                        "admin-identity-card" +
                                        (isOpen
                                            ? " verification-selected"
                                            : "")
                                    }
                                    key={application.id}
                                >
                                    <div className="admin-identity-card-top">
                                        <div className="admin-identity-card-info">
                                            <span className="admin-identity-badge">
                                                Ожидает проверки
                                            </span>

                                            <h2>
                                                {application.user?.username ||
                                                    "Пользователь"}
                                            </h2>

                                            <div className="admin-identity-meta">
                                                <span>
                                                    Пользователь ID:{" "}
                                                    {application.userId}
                                                </span>

                                                <span>
                                                    Заявка №{" "}
                                                    {application.id}
                                                </span>

                                                <span>
                                                    Телефон:{" "}
                                                    {application.user?.phone ||
                                                        "Не указан"}
                                                </span>

                                                <span>
                                                    Подана:{" "}
                                                    {formatDate(
                                                        application.createdAt
                                                    )}
                                                </span>

                                                <span>
                                                    Документов:{" "}
                                                    {documents.length}
                                                </span>
                                            </div>
                                        </div>

                                        <button
                                            type="button"
                                            className="admin-identity-open"
                                            aria-expanded={isOpen}
                                            onClick={() =>
                                                selectApplication(
                                                    application
                                                )
                                            }
                                            disabled={saving || downloadingId !== null}
                                        >
                                            {isOpen
                                                ? "Свернуть"
                                                : "Рассмотреть"}
                                        </button>
                                    </div>


                                    {isOpen && (
                                        <div className="admin-identity-details">

                                            <h3>
                                                Документы пользователя
                                            </h3>

                                            <p className="admin-identity-help">
                                                Откройте или скачайте документы
                                                и проверьте их перед
                                                принятием решения.
                                            </p>

                                            {documents.length > 0 ? (
                                                <div className="admin-identity-documents">

                                                    {documents.map((file, index) => (
                                                        <div
                                                            className="admin-identity-document"
                                                            key={file.id}
                                                        >
                                                            <div>
                                                                <strong>
                                                                    Документ {index + 1}
                                                                </strong>

                                                                <small>
                                                                    {DOCUMENT_TYPES[
                                                                        file.documentType
                                                                        ] || "Документ"}
                                                                </small>

                                                                <small>
                                                                    {formatSize(
                                                                        file.fileSize
                                                                    )}
                                                                </small>
                                                            </div>

                                                            <button
                                                                type="button"
                                                                disabled={
                                                                    downloadingId !== null
                                                                }
                                                                onClick={() =>
                                                                    downloadDocument(
                                                                        application,
                                                                        file
                                                                    )
                                                                }
                                                            >
                                                                {downloadingId ===
                                                                file.id
                                                                    ? "Загружаем..."
                                                                    : "Скачать"}
                                                            </button>

                                                            <button
                                                                type="button"
                                                                disabled={saving || downloadingId !== null}
                                                                onClick={() => previewDocument(application, file)}
                                                            >
                                                                Открыть документ
                                                            </button>
                                                        </div>
                                                    ))}
                                                </div>
                                            ) : (
                                                <div className="admin-identity-warning">
                                                    К заявке не приложены
                                                    документы. Подтверждение
                                                    недоступно.
                                                </div>
                                            )}


                                            <label className="admin-identity-check">
                                                <input
                                                    type="checkbox"
                                                    checked={documentsChecked}
                                                    onChange={(event) =>
                                                        setDocumentsChecked(
                                                            event.target.checked
                                                        )
                                                    }
                                                />

                                                <span>
                                                    Я проверил документы
                                                    и ознакомился с
                                                    представленными сведениями
                                                </span>
                                            </label>


                                            <div className="admin-identity-form">

                                                <label>
                                                    Действует до

                                                    <input
                                                        type="date"
                                                        min={formatInputDate(
                                                            new Date()
                                                        )}
                                                        value={validUntil}
                                                        onChange={(event) =>
                                                            setValidUntil(
                                                                event.target.value
                                                            )
                                                        }
                                                    />
                                                </label>

                                                <label>
                                                    Причина отказа /
                                                    комментарий

                                                    <textarea
                                                        value={reason}
                                                        maxLength={500}
                                                        rows={4}
                                                        placeholder="Причина обязательна при отклонении заявки"
                                                        onChange={(event) =>
                                                            setReason(
                                                                event.target.value
                                                            )
                                                        }
                                                    />
                                                </label>
                                            </div>


                                            <div className="admin-identity-actions">
                                                <button
                                                    type="button"
                                                    className="admin-identity-approve"
                                                    disabled={
                                                        saving ||
                                                        !documents.length ||
                                                        !documentsChecked
                                                    }
                                                    onClick={() =>
                                                        submitDecision(
                                                            "approve"
                                                        )
                                                    }
                                                >
                                                    {saving
                                                        ? "Сохраняем..."
                                                        : "Подтвердить личность"}
                                                </button>

                                                <button
                                                    type="button"
                                                    className="admin-identity-reject"
                                                    disabled={saving}
                                                    onClick={() =>
                                                        submitDecision(
                                                            "reject"
                                                        )
                                                    }
                                                >
                                                    Отклонить заявку
                                                </button>
                                            </div>


                                            <p className="admin-identity-privacy">
                                                Документы содержат персональные
                                                данные. Не сохраняйте их в
                                                общедоступных папках и не
                                                передавайте третьим лицам.
                                                Не указывайте паспортные
                                                реквизиты в комментарии.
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

                <section className="verification-management">
                    <h2>Дополнительные инструменты</h2>

                    <VerifiedIdentityManagement />

                    <AdminContractEvidencePanel />
                </section>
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

export default AdminIdentityPage;