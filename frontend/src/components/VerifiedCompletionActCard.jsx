import OrderContractPreview from "./OrderContractPreview";
import React, {useState} from "react";
import {downloadVerifiedContract,} from "../utils/downloadVerifiedContract";
import { FileText } from "lucide-react";

import SignatureAgreementPanel
    from "./SignatureAgreementPanel";

import ContractSigningPanel
    from "./ContractSigningPanel";

function formatDate(value) {
    if (!value) return "—";

    const date = new Date(value);

    return Number.isNaN(date.getTime())
        ? "—"
        : date.toLocaleString("ru-RU");
}

export default function VerifiedCompletionActCard({
                                                      act,
                                                      onRevision,
                                                  }) {
    const [downloading, setDownloading] =
        useState(false);

    const [downloadingPrevious, setDownloadingPrevious] =
        useState(false);

    const [error, setError] = useState("");

    if (!act) return null;

    const signed =
        act.status === "fully_signed" &&
        Boolean(act.fullySignedAt);

    const handleDownload = async (event) => {
        event.stopPropagation();

        if (downloading) return;

        try {
            setDownloading(true);
            setError("");

            await downloadVerifiedContract(
                act.id,
                act.version,
                "act"
            );

        } catch (downloadError) {
            setError(
                downloadError.message ||
                "Не удалось скачать акт"
            );

        } finally {
            setDownloading(false);
        }
    };

    const handlePreviousDownload = async (event) => {
        event.stopPropagation();

        if (downloadingPrevious) return;

        try {
            setDownloadingPrevious(true);
            setError("");

            await downloadVerifiedContract(
                act.parentContractId,
                Number(act.version) - 1,
                "act"
            );

        } catch (downloadError) {
            setError(
                downloadError.message ||
                "Не удалось скачать предыдущий акт"
            );

        } finally {
            setDownloadingPrevious(false);
        }
    };

    return (
        <section
            className="cc-verified-assignment cc-completion-act"
            aria-label="Акт завершения заказа"
            onClick={(event) =>
                event.stopPropagation()
            }
        >
            <div className="cc-va-header">
                <div className="cc-va-header-main">
                    <span
                        className="cc-va-icon"
                        aria-hidden="true"
                    >
                        <FileText size={22} aria-hidden="true" />
                    </span>

                    <div className="cc-va-heading">
                        <strong>
                            Акт завершения заказа
                        </strong>

                        <small>
                            Отдельный документ CargoCamp
                        </small>
                    </div>
                </div>

                <span
                    className={`cc-va-status ${
                        signed ? "signed" : "draft"
                    }`}
                >
                    {signed ? "Подписан" : "Проект"}
                </span>
            </div>

            <div className="cc-va-document">
                <strong>
                    {act.documentNumber}
                </strong>

                <p>
                    Заказ отмечен завершённым обеими
                    сторонами. Проект акта не является
                    подтверждением отсутствия претензий
                    или факта оплаты.
                </p>
            </div>

            <div className="cc-va-details">
                <div>
                    <span>Версия</span>
                    <strong>{act.version}</strong>
                </div>

                <div>
                    <span>Сформирован</span>
                    <strong>
                        {formatDate(act.createdAt)}
                    </strong>
                </div>

                <div>
                    <span>Статус</span>
                    <strong>
                        {signed
                            ? "Подписан"
                            : "Ожидает оформления"}
                    </strong>
                </div>
            </div>

            <OrderContractPreview
                orderId={act.orderId}
                available
                title="Просмотреть акт"
                documentPath={`/api/contracts/${act.id}/file`}
                filename={`act_${act.id}_v${act.version}.pdf`}
            />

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
                className="cc-va-download"
                disabled={downloading}
                onClick={handleDownload}
            >
                <FileText size={17} aria-hidden="true" />{" "}
                {downloading
                    ? "Скачиваем..."
                    : "Скачать акт (PDF)"}
            </button>

            {Number(act.version) > 1 &&
                act.parentContractId && (
                    <button
                        type="button"
                        className="cc-va-download"
                        disabled={downloadingPrevious}
                        onClick={handlePreviousDownload}
                        style={{ marginTop: 8 }}
                    >
                        {downloadingPrevious
                            ? "Скачиваем предыдущий акт..."
                            : "Скачать предыдущую версию акта"}
                    </button>
                )}

            <SignatureAgreementPanel />

            <ContractSigningPanel
                assignment={act}
                onSigned={onRevision}
            />

            <p className="cc-va-footnote">
                Приёмка работ, замечания и сведения о расчётах
                фиксируются при завершении заказа.

                Здесь можно просмотреть акт, скачать PDF
                и подписать документ с помощью ПЭП.

                Повторная приёмка и изменение замечаний
                в истории заказов недоступны.
            </p>
        </section>
    );
}
