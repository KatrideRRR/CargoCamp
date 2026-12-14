import React, {
    useEffect,
    useRef,
    useState,
} from "react";

import { createPortal } from "react-dom";

import {
    FiX,
    FiDownload,
} from "react-icons/fi";

import PdfDocumentViewer from "./PdfDocumentViewer";

import {
    savePdfDocument,
} from "../utils/savePdfDocument";

export default function AdminDocumentPreview({
    document,
    onClose,
}) {
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState("");

    const closeButton = useRef(null);
    const saveLock = useRef(false);

    useEffect(() => {
        const previousFocus =
            window.document.activeElement;

        const body = window.document.body;

        const previousOverflow =
            body.style.overflow;

        body.style.overflow = "hidden";

        closeButton.current?.focus();

        function handleKey(event) {
            if (
                event.key === "Escape" &&
                !saveLock.current
            ) {
                onClose();
            }
        }

        window.addEventListener(
            "keydown",
            handleKey
        );

        return () => {
            body.style.overflow =
                previousOverflow;

            window.removeEventListener(
                "keydown",
                handleKey
            );

            if (previousFocus?.isConnected) {
                previousFocus.focus();
            }
        };
    }, [onClose]);

    async function download() {
        if (saveLock.current) return;

        saveLock.current = true;
        setSaving(true);
        setError("");

        try {
            await savePdfDocument(
                document.blob,
                document.filename
            );

        } catch {
            setError(
                "Не удалось сохранить документ"
            );

        } finally {
            saveLock.current = false;
            setSaving(false);
        }
    }

    return createPortal(
        <div
            className="aod-pdf-preview"
            role="dialog"
            aria-modal="true"
            aria-label={document.title}
        >
            <header className="aod-pdf-preview-header">
                <button
                    ref={closeButton}
                    type="button"
                    aria-label="Закрыть документ"
                    onClick={onClose}
                    disabled={saving}
                >
                    <FiX size={23} />
                </button>

                <strong>
                    {document.title}
                </strong>

                <button
                    type="button"
                    aria-label="Скачать документ"
                    onClick={download}
                    disabled={saving}
                >
                    <FiDownload size={21} />
                </button>
            </header>

            {saving && (
                <p role="status">
                    Сохраняем документ...
                </p>
            )}

            {error && (
                <p role="alert">
                    {error}
                </p>
            )}

            <main className="aod-pdf-preview-content">
                <PdfDocumentViewer
                    blob={document.blob}
                />
            </main>
        </div>,
        window.document.body
    );
}
