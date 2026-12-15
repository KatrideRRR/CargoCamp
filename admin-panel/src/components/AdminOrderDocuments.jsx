import React, {
    useEffect,
    useRef,
    useState,
} from "react";

import {
    FiFileText,
    FiDownload,
    FiEye,
    FiRefreshCw,
} from "react-icons/fi";

import axiosInstance from "../utils/axiosInstance";

import {
    isAdminTokenValid,
    refreshAdminSession,
} from "../utils/adminSession";

import {
    fetchPdfDocument,
} from "../utils/pdfDocuments";

import {
    savePdfDocument,
} from "../utils/savePdfDocument";

import {
    exportContractEvidence,
    exportOrderDocuments,
} from "../utils/adminDocumentExport";

import "../styles/AdminOrderDocuments.css";

const TYPES = {
    verified_assignment: "Договор-задание",
    verified_completion_act: "Акт завершения работ",
    verified_addendum: "Дополнительное соглашение",
    regular_addendum: "Дополнительное соглашение",
    verified_completion_confirmation: "Подтверждение завершения",
    legacy_contract: "Договор старого образца",
};

const STATUSES = {
    draft: "Черновик",
    partially_signed: "Подписан одной стороной",
    fully_signed: "Подписан обеими сторонами",
    superseded: "Заменён новой редакцией",
    cancelled: "Отменён",
    canceled: "Отменён",
    finalized: "Сформирован",
    legacy: "Архивный договор",
};

function formatDate(value) {
    if (!value) return "Дата не указана";

    const date = new Date(value);

    return Number.isNaN(date.getTime())
        ? "Дата не указана"
        : date.toLocaleString("ru-RU");
}

function documentTitle(doc) {
    return TYPES[doc.type] ||
        "Документ заказа";
}

function filename(doc) {
    return `${doc.type}-${doc.orderId}-${doc.id}` +
        `${doc.version != null ? `-v${doc.version}` : ""}.pdf`;
}

async function ensureSession() {
    if (!isAdminTokenValid(60000)) {
        await refreshAdminSession();
    }
}

async function getErrorMessage(error, fallback) {
    const data = error.response?.data;

    if (data instanceof Blob) {
        try {
            const parsed = JSON.parse(
                await data.text()
            );

            return parsed.message || fallback;
        } catch {
            return fallback;
        }
    }

    return data?.message || fallback;
}

export default function AdminOrderDocuments({
    orderId,
    onPreview,
}) {
    const [documents, setDocuments] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [revision, setRevision] = useState(0);
    const [busy, setBusy] = useState(null);

    const [exportProgress, setExportProgress] =
        useState("");

    const operation = useRef(false);

    useEffect(() => {
        let active = true;
        const controller = new AbortController();

        async function load() {
            setLoading(true);
            setError("");
            setDocuments([]);

            try {
                await ensureSession();

                if (!active) return;

                const response = await axiosInstance.get(
                    `/admin/identity/orders/${orderId}/documents`,
                    { signal: controller.signal }
                );

                if (
                    response.data?.success !== true ||
                    String(response.data.orderId) !== String(orderId) ||
                    !Array.isArray(response.data.documents)
                ) {
                    throw new Error(
                        "Некорректный ответ сервера"
                    );
                }

                if (active) {
                    setDocuments(
                        response.data.documents
                    );
                }

            } catch (requestError) {
                if (active) {
                    setError(
                        await getErrorMessage(
                            requestError,
                            "Не удалось загрузить документы"
                        )
                    );
                }

            } finally {
                if (active) setLoading(false);
            }
        }

        load();

        return () => {
            active = false;
            controller.abort();
        };
    }, [orderId, revision]);

    async function openDocument(doc, mode) {
        if (operation.current) return;

        operation.current = true;

        setBusy(`${doc.id}:${mode}`);
        setError("");

        try {
            const blob = await fetchPdfDocument(
                `/api/admin/identity/orders/${orderId}` +
                `/documents/${doc.id}/file`
            );

            if (mode === "download") {
                await savePdfDocument(
                    blob,
                    filename(doc)
                );
            } else {
                await onPreview({
                    blob,
                    title: documentTitle(doc),
                    filename: filename(doc),
                });
            }

        } catch (requestError) {
            setError(
                await getErrorMessage(
                    requestError,
                    "Не удалось открыть документ"
                )
            );

        } finally {
            operation.current = false;
            setBusy(null);
        }
    }

    async function downloadAll() {
        if (operation.current) return;

        operation.current = true;
        setBusy("archive");
        setError("");
        setExportProgress("");

        try {
            await exportOrderDocuments({
                orderId,
                documents,

                onProgress: (current, total) => {
                    setExportProgress(
                        `Документ ${current} из ${total}`
                    );
                },
            });

        } catch (requestError) {
            setError(
                await getErrorMessage(
                    requestError,
                    requestError.message ||
                        "Не удалось сформировать архив"
                )
            );

        } finally {
            operation.current = false;
            setBusy(null);
            setExportProgress("");
        }
    }

    async function downloadEvidence(doc) {
        if (operation.current) return;

        operation.current = true;
        setBusy(`${doc.id}:evidence`);
        setError("");

        try {
            await exportContractEvidence(doc);

        } catch (requestError) {
            setError(
                await getErrorMessage(
                    requestError,
                    "Не удалось скачать доказательства"
                )
            );

        } finally {
            operation.current = false;
            setBusy(null);
        }
    }

    return (
        <section className="aod-documents">
            <div className="aod-documents-heading">
                <div>
                    <h3>Документы заказа</h3>

                    {!loading && (
                        <span>
                            Документов: {documents.length}
                        </span>
                    )}
                </div>

                <button
                    type="button"
                    aria-label="Обновить документы"
                    disabled={loading || busy !== null}
                    onClick={() =>
                        setRevision(value => value + 1)
                    }
                >
                    <FiRefreshCw aria-hidden="true" />
                </button>
            </div>

            {!loading &&
                documents.some(doc => doc.pdfAvailable) && (
                    <button
                        type="button"
                        className="aod-download-all"
                        disabled={busy !== null}
                        onClick={downloadAll}
                    >
                        <FiDownload aria-hidden="true" />

                        {busy === "archive"
                            ? exportProgress || "Формируем архив..."
                            : "Скачать все доступные PDF (ZIP)"}
                    </button>
                )}

            {loading && (
                <p role="status">
                    Загружаем документы...
                </p>
            )}

            {error && (
                <p
                    className="aod-document-error"
                    role="alert"
                >
                    {error}
                </p>
            )}

            {!loading &&
                !error &&
                documents.length === 0 && (
                    <div className="aod-documents-empty">
                        <FiFileText aria-hidden="true" />

                        <strong>
                            Документов пока нет
                        </strong>

                        <span>
                            Здесь появятся договоры и акты заказа.
                        </span>
                    </div>
                )}

            {documents.map(doc => {
                const archived =
                    Boolean(doc.supersededAt) ||
                    doc.status === "superseded";

                return (
                    <article
                        key={doc.id}
                        className="aod-document-card"
                    >
                        <div className="aod-document-title">
                            <FiFileText aria-hidden="true" />

                            <div>
                                <strong>
                                    {documentTitle(doc)}
                                </strong>

                                {doc.documentNumber && (
                                    <small>
                                        № {doc.documentNumber}
                                    </small>
                                )}

                                {doc.version != null && (
                                    <small>
                                        Версия {doc.version}
                                    </small>
                                )}
                            </div>
                        </div>

                        <div className="aod-document-meta">
                            <span>
                                {archived
                                    ? "Архивная редакция"
                                    : STATUSES[doc.status] ||
                                        doc.status ||
                                        "Статус не указан"}
                            </span>

                            <time>
                                {formatDate(doc.createdAt)}
                            </time>
                        </div>

                        {doc.type === "legacy_contract" && (
                            <p className="aod-document-note">
                                Историческая контрольная сумма
                                не сохранена.
                            </p>
                        )}

                        {doc.signatures?.length > 0 && (
                            <div className="aod-document-signatures">
                                {doc.signatures.map(signature => (
                                    <div key={signature.id}>
                                        <strong>
                                            {signature.partyRole === "creator"
                                                ? "Заказчик"
                                                : signature.partyRole === "executor"
                                                    ? "Исполнитель"
                                                    : "Участник"}
                                        </strong>

                                        <span>
                                            {signature.matchesDocumentHash
                                                ? "Подпись относится к этой версии"
                                                : "SHA-256 подписи не совпадает"}
                                        </span>

                                        <small>
                                            {formatDate(signature.signedAt)}
                                        </small>
                                    </div>
                                ))}
                            </div>
                        )}

                        {doc.pdfAvailable ? (
                            <div className="aod-document-actions">
                                <button
                                    type="button"
                                    disabled={busy !== null}
                                    onClick={() =>
                                        openDocument(doc, "preview")
                                    }
                                >
                                    <FiEye aria-hidden="true" />

                                    {busy === `${doc.id}:preview`
                                        ? "Открываем..."
                                        : "Просмотреть"}
                                </button>

                                <button
                                    type="button"
                                    disabled={busy !== null}
                                    onClick={() =>
                                        openDocument(doc, "download")
                                    }
                                >
                                    <FiDownload aria-hidden="true" />

                                    {busy === `${doc.id}:download`
                                        ? "Загрузка..."
                                        : "Скачать PDF"}
                                </button>
                            </div>
                        ) : (
                            <p className="aod-document-note">
                                PDF недоступен
                            </p>
                        )}

                        {doc.evidenceAvailable && (
                            <button
                                type="button"
                                className="aod-evidence-download"
                                disabled={busy !== null}
                                onClick={() =>
                                    downloadEvidence(doc)
                                }
                            >
                                <FiDownload aria-hidden="true" />

                                {busy === `${doc.id}:evidence`
                                    ? "Формируем отчёт..."
                                    : "Скачать доказательства подписания"}
                            </button>
                        )}

                        {doc.documentHash && (
                            <details className="aod-document-hash">
                                <summary>
                                    Контрольная сумма SHA-256
                                </summary>

                                <code>
                                    {doc.documentHash}
                                </code>
                            </details>
                        )}
                    </article>
                );
            })}
        </section>
    );
}
