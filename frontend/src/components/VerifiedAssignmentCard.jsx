import React, { useEffect, useState } from "react";
import { BottomSheet } from "./ui";
import PdfDocumentViewer from "./PdfDocumentViewer";
import { fetchPdfDocument } from "../utils/pdfDocuments";
import { savePdfDocument } from "../utils/savePdfDocument";

import SignatureAgreementPanel from "./SignatureAgreementPanel";
import ContractSigningPanel from "./ContractSigningPanel";
import {
    ShieldCheck,
    FileText,
    ChevronRight,
    Download,
} from "lucide-react";

function formatDate(value) {
    if (!value) return "—";

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
        return "—";
    }

    return date.toLocaleString("ru-RU", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
    });
}


function getDocumentStatus(contract) {
    const signed =
        Boolean(contract.fullySignedAt) &&
        [
            "signed",
            "fully_signed",
        ].includes(contract.status);

    if (signed) {
        return {
            label: "Подписан",
            className: "signed",
            description:
                "Документ подписан обеими сторонами.",
        };
    }

    if (contract.status === "partially_signed") {
        return {
            label: "1 из 2 подписей",
            className: "pending",
            description:
                "Одна сторона подписала договор. " +
                "Ожидается подтверждение второй стороны.",
        };
    }

    if (contract.status === "draft") {
        return {
            label: "Проект",
            className: "draft",
            description:
                "Личность обеих сторон была подтверждена " +
                "при формировании проекта. " +
                "Электронные подписи ещё не получены.",
        };
    }

    return {
        label: "В обработке",
        className: "pending",
        description:
            "Проверьте текущий статус документа " +
            "перед его подписанием.",
    };
}


export default function VerifiedAssignmentCard({
                                                   assignment,
                                                   onSigned,
                                               }) {
    const [downloading, setDownloading] =
        useState(false);

    const [error, setError] =
        useState("");

    const [previewOpen, setPreviewOpen] =
        useState(false);

    const [pdfBlob, setPdfBlob] =
        useState(null);

    const [pdfLoading, setPdfLoading] =
        useState(false);

    const [previewError, setPreviewError] =
        useState("");

    const documentId = assignment?.id;
    const documentVersion = assignment?.version;

    useEffect(() => {
        if (!previewOpen || !documentId) {
            return undefined;
        }

        let cancelled = false;

        setPdfBlob(null);
        setPdfLoading(true);
        setPreviewError("");

        async function loadDocument() {
            try {
                const blob = await fetchPdfDocument(
                    `/api/contracts/${documentId}/file`
                );

                if (!cancelled) {
                    setPdfBlob(blob);
                }
            } catch (error) {
                if (!cancelled) {
                    setPreviewError(
                        error.response?.status === 409
                            ? "Документ не прошёл проверку целостности. Обратитесь в поддержку."
                            : "Не удалось открыть документ. Попробуйте ещё раз."
                    );
                }
            } finally {
                if (!cancelled) {
                    setPdfLoading(false);
                }
            }
        }

        loadDocument();

        return () => {
            cancelled = true;
        };

    }, [
        previewOpen,
        documentId,
        documentVersion,
    ]);

    if (!assignment) {
        return null;
    }

    const status =
        getDocumentStatus(assignment);

    const handleDownload = async () => {
        if (!pdfBlob || downloading) return;

        try {
            setDownloading(true);
            setError("");

            await savePdfDocument(
                pdfBlob,
                `verified_contract_${assignment.id}_v${assignment.version}.pdf`
            );

        } catch (downloadError) {
            setError(
                downloadError.message ||
                "Не удалось сохранить документ"
            );
        } finally {
            setDownloading(false);
        }
    };

    const closePreview = () => {
        if (downloading) return;

        setPreviewOpen(false);
        setPdfBlob(null);
        setPreviewError("");
        setError("");
    };

    return (
        <section
            className="cc-verified-assignment"
            aria-label="Документ подтверждённой сделки"
            onClick={(event) => {
                event.stopPropagation();
            }}
        >
            <div className="cc-va-header">
                <div className="cc-va-header-main">
                    <span
                        className="cc-va-icon"
                        aria-hidden="true"
                    >
<ShieldCheck size={22} aria-hidden="true" />
                    </span>

                    <div className="cc-va-heading">
                        <strong>
                            Договор-задание
                        </strong>

                        <small>
                            Подтверждённая сделка
                        </small>
                    </div>
                </div>

                <span
                    className={
                        `cc-va-status ${status.className}`
                    }
                >
                    {status.label}
                </span>
            </div>

            <div className="cc-va-document">
                <strong>
                    {assignment.documentNumber ||
                        `Договор №${assignment.id}`}
                </strong>

                <p>
                    {status.description}
                </p>
            </div>

            <div className="cc-va-details">
                <div>
                    <span>Версия документа</span>
                    <strong>
                        {assignment.version}
                    </strong>
                </div>

                <div>
                    <span>Сформирован</span>
                    <strong>
                        {formatDate(
                            assignment.createdAt
                        )}
                    </strong>
                </div>

                <div>
                    <span>Подписание</span>
                    <strong>
                        {status.className === "signed"
                            ? formatDate(
                                assignment.fullySignedAt
                            )
                            : "Не завершено"}
                    </strong>
                </div>
            </div>

            {error && (
                <div
                    className="cc-va-error"
                    role="alert"
                >
                    {error}
                </div>
            )}

            <button
                type="button"
                className="cc-va-download cc-va-preview-button"
                onClick={() => {
                    setError("");
                    setPreviewOpen(true);
                }}
            >
                <FileText size={19} aria-hidden="true" />

                <span>
                    {status.className === "signed"
                        ? "Просмотреть договор"
                        : "Просмотреть проект договора"}
                </span>

                <ChevronRight
                    size={17}
                    aria-hidden="true"
                />
            </button>

            <BottomSheet
                open={previewOpen}
                fullHeight
                busy={downloading}
                nativeKeyboardLayout
                onClose={closePreview}
                title={
                    status.className === "signed"
                        ? "Договор-задание"
                        : "Проект договора"
                }
                className="cc-contract-preview-sheet"
                footer={
                    <button
                        type="button"
                        className="cc-contract-save-button"
                        disabled={
                            !pdfBlob ||
                            pdfLoading ||
                            downloading
                        }
                        onClick={handleDownload}
                    >
                        <Download
                            size={18}
                            aria-hidden="true"
                        />

                        {downloading
                            ? "Сохраняем..."
                            : "Скачать PDF"}
                    </button>
                }
            >
                <div className="cc-contract-preview-content">

                    {pdfLoading && (
                        <p role="status">
                            Открываем документ…
                        </p>
                    )}

                    {previewError && (
                        <p
                            className="cc-va-preview-error"
                            role="alert"
                        >
                            {previewError}
                        </p>
                    )}

                    {error && (
                        <p
                            className="cc-va-preview-error"
                            role="alert"
                        >
                            {error}
                        </p>
                    )}

                    {pdfBlob && (
                        <div data-no-sheet-swipe>
                            <PdfDocumentViewer
                                blob={pdfBlob}
                            />
                        </div>
                    )}

                </div>
            </BottomSheet>

            {["draft", "partially_signed"].includes(
                assignment.status
            ) && (
                <>
                    <SignatureAgreementPanel />

                    <ContractSigningPanel
                        assignment={assignment}
                        onSigned={onSigned}
                    />
                </>
            )}

            <div className="cc-va-footnote">
                Целостность PDF проверяется системой CargoCamp.
                Документ сохраняется с историей подписания.
            </div>
        </section>
    );
}
