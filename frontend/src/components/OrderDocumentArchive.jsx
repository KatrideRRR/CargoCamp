import "../styles/OrderDocumentArchive.css";
import React, {
    useCallback,
    useEffect,
    useState,
} from "react";

import axiosInstance from "../utils/axiosInstance";
import OrderContractPreview from "./OrderContractPreview";

function documentTitle(document) {
    switch (document.type) {
        case "verified_assignment":
            return "Договор-задание";

        case "verified_completion_act":
            return "Акт завершения заказа";

        case "verified_addendum":
        case "regular_addendum":
            return "Дополнительное соглашение";

        case "verified_completion_confirmation":
            if (document.partyRole === "executor") {
                return "Подтверждение выполнения работ";
            }

            if (document.partyRole === "creator") {
                return "Подтверждение приёмки работ";
            }

            return "Подтверждение завершения";

        default:
            return "Документ заказа";
    }
}

function documentStatus(document) {
    if (document.supersededAt) {
        return "Предыдущая редакция";
    }

    if (document.type === "regular_addendum") {
        return "Согласовано сторонами";
    }

    switch (document.status) {
        case "fully_signed":
            return "Подписан";

        case "partially_signed":
            return "Частично подписан";

        case "draft":
            return "Проект документа";

        case "cancelled":
        case "canceled":
            return "Отменён";

        default:
            return "Сформирован";
    }
}

export function OrderDocumentArchiveList({
    orderId,
    documents = [],
    excludeIds = [],
    onViewed,
}) {
    const excluded = new Set(
        excludeIds.filter(Boolean).map(String)
    );

    const visible = documents.filter(
        document =>
            document?.id &&
            !excluded.has(String(document.id))
    );

    if (!visible.length) {
        return (
            <small className="cc-document-muted">
                Других документов по заказу пока нет.
            </small>
        );
    }

    return (
        <div className="cc-document-archive-list">
            {visible.map(document => (
                <div
                    key={document.id}
                    className="cc-document-archive-item"
                >
                    <OrderContractPreview
                        orderId={orderId}
                        available
                        title={
                            documentTitle(document) +
                            ` · Версия ${document.version}`
                        }
                        documentPath={
                            `/api/contracts/${document.id}/file`
                        }
                        filename={
                            `document_${orderId}_${document.id}_v${document.version}.pdf`
                        }
                        onViewed={() =>
                            onViewed?.(document.id)
                        }
                    />

                    <div className="cc-document-archive-meta">
                        <span>
                            {documentStatus(document)}
                        </span>

                        {document.documentNumber && (
                            <span>
                                № {document.documentNumber}
                            </span>
                        )}
                    </div>
                </div>
            ))}
        </div>
    );
}

export default function OrderDocumentArchive({
    orderId,
    excludeIds = [],
    onViewed,
}) {
    const [opened, setOpened] = useState(false);
    const [documents, setDocuments] = useState([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");
    const [attempt, setAttempt] = useState(0);

    const retry = useCallback(() => {
        setAttempt(value => value + 1);
    }, []);

    useEffect(() => {
        if (!opened) return undefined;

        let cancelled = false;

        setDocuments([]);
        setLoading(true);
        setError("");

        async function load() {
            try {
                const response = await axiosInstance.get(
                    `/contracts/orders/${orderId}/documents`
                );

                if (!cancelled) {
                    const data = response.data;

                    const documents = Array.isArray(data?.documents)
                        ? data.documents
                        : [
                            data?.assignment,
                            ...(data?.addenda || []),
                        ].filter(Boolean);

                    setDocuments(documents);
                }
            } catch (requestError) {
                if (!cancelled) {
                    setError(
                        requestError.response?.data?.message ||
                        "Не удалось загрузить архив документов"
                    );
                }
            } finally {
                if (!cancelled) {
                    setLoading(false);
                }
            }
        }

        load();

        return () => {
            cancelled = true;
        };
    }, [opened, orderId, attempt]);

    return (
        <section className="cc-document-archive">
            <button
                type="button"
                className="cc-document-primary"
                aria-expanded={opened}
                onClick={() => setOpened(value => !value)}
            >
                {opened
                    ? "Свернуть архив документов"
                    : "Все редакции и подтверждения"}
            </button>

            {opened && (
                <div className="cc-document-archive-content">
                    {loading && (
                        <p role="status">
                            Загружаем документы…
                        </p>
                    )}

                    {error && (
                        <div role="alert">
                            <p>{error}</p>

                            <button
                                type="button"
                                className="cc-document-primary"
                                onClick={retry}
                            >
                                Повторить
                            </button>
                        </div>
                    )}

                    {!loading && !error && (
                        <OrderDocumentArchiveList
                            orderId={orderId}
                            documents={documents}
                            excludeIds={excludeIds}
                            onViewed={onViewed}
                        />
                    )}
                </div>
            )}
        </section>
    );
}
