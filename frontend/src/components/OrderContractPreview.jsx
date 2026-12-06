import React, {
    useEffect,
    useState,
} from "react";

import {
    FileText,
    ChevronRight,
    Download,
} from "lucide-react";

import { BottomSheet } from "./ui";
import PdfDocumentViewer from "./PdfDocumentViewer";

import {
    fetchPdfDocument,
} from "../utils/pdfDocuments";

import {
    savePdfDocument,
} from "../utils/savePdfDocument";


export default function OrderContractPreview({
    onViewed,
    orderId,
    available = false,
    title = "Договор по заказу",
    documentPath,
    filename,
}) {
    const [opened, setOpened] = useState(false);
    const [blob, setBlob] = useState(null);

    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);

    const [error, setError] = useState("");
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        if (!opened) return undefined;

        let cancelled = false;

        setBlob(null);
        setError("");
        setLoading(true);

        async function load() {
            try {
                const document = await fetchPdfDocument(
                    documentPath || `/api/orders/${orderId}/contract-file`
                );

                if (!cancelled) {
                    setBlob(document);
                }

            } catch (requestError) {
                if (!cancelled) {
                    setError(
                        requestError.response?.status === 404
                            ? "Документ пока недоступен."
                            : "Не удалось открыть документ."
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

    }, [opened, orderId, attempt, documentPath]);

    useEffect(() => {
        if (opened && blob && !loading && !error) {
            onViewed?.();
        }
    }, [opened, blob, loading, error, onViewed]);

    const close = () => {
        if (saving) return;

        setOpened(false);
        setBlob(null);
        setError("");
    };

    const download = async () => {
        if (!blob || saving) return;

        try {
            setSaving(true);
            setError("");

            await savePdfDocument(
                blob,
                filename || `contract_${orderId}.pdf`
            );

        } catch (downloadError) {
            setError(
                downloadError.message ||
                "Не удалось сохранить документ."
            );

        } finally {
            setSaving(false);
        }
    };

    return (
        <section className="cc-order-document-card">

            <button
                type="button"
                className="cc-order-document-open"
                onClick={() => setOpened(true)}
            >
                <span className="cc-order-document-icon">
                    <FileText size={22} />
                </span>

                <span className="cc-order-document-heading">
                    <strong>{title}</strong>

                    <small>
                        {available
                            ? "Просмотреть документ"
                            : "Проверить наличие документа"}
                    </small>
                </span>

                <ChevronRight size={17} />
            </button>

            <BottomSheet
                open={opened}
                fullHeight
                busy={saving}
                nativeKeyboardLayout
                onClose={close}
                title={title}
                className="cc-contract-preview-sheet"
                footer={
                    <button
                        type="button"
                        className="cc-contract-save-button"
                        disabled={
                            !blob || loading || saving
                        }
                        onClick={download}
                    >
                        <Download size={18} />

                        {saving
                            ? "Сохраняем..."
                            : "Скачать PDF"}
                    </button>
                }
            >
                <div className="cc-contract-preview-content">

                    {loading && (
                        <p role="status">
                            Открываем документ…
                        </p>
                    )}

                    {error && (
                        <div role="alert">
                            <p>{error}</p>

                            {!blob && (
                                <button
                                    type="button"
                                    className="cc-contract-save-button"
                                    onClick={() =>
                                        setAttempt(value => value + 1)
                                    }
                                >
                                    Повторить
                                </button>
                            )}
                        </div>
                    )}

                    {blob && (
                        <div data-no-sheet-swipe>
                            <PdfDocumentViewer blob={blob} />
                        </div>
                    )}

                </div>
            </BottomSheet>

        </section>
    );
}
