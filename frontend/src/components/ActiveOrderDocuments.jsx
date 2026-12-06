import { OrderDocumentArchiveList } from "./OrderDocumentArchive";
import React, {
    useCallback,
    useEffect,
    useState,
} from "react";

import {
    ShieldCheck,
    CheckCircle,
    Plus,
    PenLine,
    ChevronLeft,
} from "lucide-react";

import axiosInstance from "../utils/axiosInstance";
import { socket } from "../socketClient";

import OrderContractPreview from "./OrderContractPreview";
import SignatureAgreementPanel from "./SignatureAgreementPanel";
import PepActivationPanel from "./PepActivationPanel";
import ContractSigningPanel from "./ContractSigningPanel";

export function ElectronicDocument({
    orderId,
    document,
    onChanged,
    onViewed,
    signingLabel = "Подписать",
}) {
    const [status, setStatus] = useState(null);
    const [error, setError] = useState("");
    const [screen, setScreen] = useState("main");
    const [loading, setLoading] = useState(false);

    const isAddendum =
        document.type === "verified_addendum";

    const signed =
        document.status === "fully_signed" &&
        Boolean(document.fullySignedAt);

    const loadStatus = useCallback(async () => {
        try {
            setLoading(true);
            setError("");

            const response = await axiosInstance.get(
                `/contracts/signing/${document.id}/status`
            );

            setStatus(response.data);

            return response.data;

        } catch (requestError) {
            setError(
                requestError.response?.data?.message ||
                "Не удалось проверить статус подписания"
            );

            return null;

        } finally {
            setLoading(false);
        }

    }, [document.id]);

    useEffect(() => {
        if (!signed) loadStatus();
    }, [loadStatus, signed, document.status]);

    const prepareSigning = async () => {
        const current = await loadStatus();

        if (!current || current.mySigned) return;

        if (current.blockedReason) {
            setError(current.blockedReason);
            return;
        }

        try {
            const response = await axiosInstance.get(
                "/contracts/signing/pep-status"
            );

            const pep = response.data;

            if (!pep.identityVerified) {
                setError(
                    "Необходимо действующее подтверждение личности."
                );
                return;
            }

            if (!pep.accepted) {
                setScreen("agreement");
                return;
            }

            if (!pep.active) {
                setScreen("activation");
                return;
            }

            if (current.signingMethod === "reauth") {
                setError(
                    "Для подписания необходимо повторно войти в аккаунт."
                );
                return;
            }

            setScreen("sign");

        } catch (requestError) {
            setError(
                requestError.response?.data?.message ||
                "Не удалось проверить электронную подпись"
            );
        }
    };

    const afterSigning = async () => {
        const current = await loadStatus();

        if (current?.mySigned) {
            setScreen("main");
        }

        onChanged?.();
    };

    const isConfirmation =
        document.type === "verified_completion_confirmation";

    const documentTitle = isConfirmation
        ? "Подтверждение завершения"
        : isAddendum
            ? `Дополнительное соглашение №${document.version}`
            : "Договор-задание";

    if (screen !== "main") {
        return (
            <section className="cc-electronic-document cc-document-transition">

                <button
                    type="button"
                    className="cc-document-back"
                    onClick={() => setScreen("main")}
                >
                    <ChevronLeft size={18} />
                    Назад к документу
                </button>

                <strong>
                    {screen === "agreement"
                        ? "Соглашение об электронной подписи"
                        : screen === "activation"
                            ? "Активация электронной подписи"
                            : "Подписание документа"}
                </strong>

                {screen === "agreement" && (
                    <SignatureAgreementPanel
                        onAccepted={() => setScreen("activation")}
                    />
                )}

                {screen === "activation" && (
                    <PepActivationPanel
                        maskedPhone={status?.maskedPhone}
                        onActivated={async () => {
                            await loadStatus();
                            setScreen("sign");
                        }}
                    />
                )}

                {screen === "sign" && (
                    <>
                        <OrderContractPreview
                            onViewed={() => onViewed?.(document.id)}
                orderId={orderId}
                            available
                            title="Просмотреть документ"
                            documentPath={
                                `/api/contracts/${document.id}/file`
                            }
                            filename={
                                `${document.type}_${document.id}_v${document.version}.pdf`
                            }
                        />

                        <ContractSigningPanel
                            key={document.id}
                            assignment={document}
                            defaultOpened
                            onSigned={afterSigning}
                        />
                    </>
                )}

                {error && (
                    <p className="cc-document-error" role="alert">
                        {error}
                    </p>
                )}

            </section>
        );
    }

    return (
        <section className="cc-electronic-document">

            <div className="cc-electronic-document-heading">
                <ShieldCheck size={23} />

                <div>
                    <strong>{documentTitle}</strong>

                    <small>
                        {signed
                            ? (isConfirmation ? "Подписан участником" : "Подписан обеими сторонами")
                            : `Версия ${document.version}`}
                    </small>
                </div>
            </div>

            <OrderContractPreview
                onViewed={() => onViewed?.(document.id)}
                orderId={orderId}
                available
                title="Просмотреть документ"
                documentPath={
                    `/api/contracts/${document.id}/file`
                }
                filename={
                    `${document.type}_${document.id}_v${document.version}.pdf`
                }
            />

            {signed || status?.mySigned ? (
                <div className="cc-document-signed">

                    <CheckCircle size={18} />

                    <span>
                        {signed
                            ? (isConfirmation ? "Подпись сохранена" : "Подписано обеими сторонами")
                            : "Вы подписали документ"}
                    </span>

                </div>
            ) : (
                <button
                    type="button"
                    className="cc-document-primary"
                    disabled={loading || !status}
                    onClick={prepareSigning}
                >
                    <PenLine size={17} />

                    {loading
                        ? "Проверяем..."
                        : signingLabel}
                </button>
            )}

            {!signed && status?.mySigned && (
                <small className="cc-document-muted">
                    Ожидается подпись второй стороны
                </small>
            )}

            {error && (
                <div role="alert">
                    <p className="cc-document-error">
                        {error}
                    </p>

                    {!status && (
                        <button
                            type="button"
                            className="cc-document-primary"
                            disabled={loading}
                            onClick={loadStatus}
                        >
                            Повторить проверку
                        </button>
                    )}
                </div>
            )}

        </section>
    );
}

export default function ActiveOrderDocuments({
    order,
    onChanged,
    onViewed,
}) {
    const [data, setData] = useState(null);
    const [error, setError] = useState("");
    const [busy, setBusy] = useState(false);

    const orderId = order.id;

    const load = useCallback(async () => {
        try {
            const response = await axiosInstance.get(
                `/contracts/orders/${orderId}/documents`
            );

            setData(response.data);
            setError("");

        } catch (requestError) {
            setError(
                requestError.response?.data?.message ||
                "Не удалось загрузить документы"
            );
        }
    }, [orderId]);

    useEffect(() => {
        load();

        const refresh = () => load();

        socket.on("new_notification", refresh);
        socket.on("activeOrdersUpdated", refresh);

        return () => {
            socket.off("new_notification", refresh);
            socket.off("activeOrdersUpdated", refresh);
        };

    }, [load]);

    const createAssignment = async () => {
        if (busy) return;

        try {
            setBusy(true);
            setError("");

            await axiosInstance.post(
                `/contracts/orders/${orderId}/assignment`
            );

            await load();

            onChanged?.();

        } catch (requestError) {
            setError(
                requestError.response?.data?.message ||
                "Не удалось создать договор-задание"
            );

        } finally {
            setBusy(false);
        }
    };

    const documentChanged = async () => {
        await load();
        onChanged?.();
    };

    return (
        <div className="cc-active-document-list">

            <OrderContractPreview
                orderId={orderId}
                available={Boolean(order.contractPath)}
            />

            {data?.assignment && !data.replacementRequired ? (
                <ElectronicDocument
                    onViewed={onViewed}
                    key={data.assignment.id}
                    orderId={orderId}
                    document={data.assignment}
                    onChanged={documentChanged}
                />
            ) : (
                <section className="cc-electronic-document">

                    <div className="cc-electronic-document-heading">
                        <ShieldCheck size={23} />

                        <div>
                            <strong>Договор-задание</strong>
                            <small>
                                Документ с электронными подписями
                            </small>
                        </div>
                    </div>

                    {!data ? (
                        <small className="cc-document-muted">
                            Проверяем доступность...
                        </small>
                    ) : data.canCreate ? (
                        <button
                            type="button"
                            className="cc-document-primary"
                            disabled={busy}
                            onClick={createAssignment}
                        >
                            <Plus size={18} />

                            {busy
                                ? "Создаём..."
                                : data.replacementRequired
                                    ? "Создать актуальную редакцию"
                                    : "Создать договор-задание"}
                        </button>
                    ) : (
                        <small className="cc-document-muted">
                            {data.eligible === false
                                ? "На момент назначения исполнителя верификация обеих сторон не была подтверждена."
                                : data.eligible == null
                                    ? "Для этого заказа отсутствует подтверждение допуска к электронному договору."
                                    : "Создание договора-задания сейчас недоступно."}
                        </small>
                    )}

                </section>
            )}

            {(data?.addenda || []).map(document =>
                document.type === "regular_addendum" ? (
                    <section
                        key={document.id}
                        className="cc-electronic-document"
                    >
                        <OrderContractPreview
                            onViewed={() => onViewed?.(document.id)}
                orderId={orderId}
                            available
                            title={
                                `Дополнительное соглашение №${document.version}`
                            }
                            documentPath={
                                `/api/contracts/${document.id}/file`
                            }
                            filename={
                                `addendum_${orderId}_v${document.version}.pdf`
                            }
                        />

                        <div className="cc-document-signed">
                            <CheckCircle size={18} />
                            Согласовано обеими сторонами
                        </div>
                    </section>
                ) : (
                    <ElectronicDocument
                        onViewed={onViewed}
                    key={document.id}
                        orderId={orderId}
                        document={document}
                        onChanged={documentChanged}
                    />
                )
            )}

            {Array.isArray(data?.documents) &&
                data.documents.some(document =>
                    String(document.id) !== String(data.assignment?.id) &&
                    !(data.addenda || []).some(
                        item => String(item.id) === String(document.id)
                    )
                ) && (
                    <section className="cc-document-archive">
                        <strong>Другие документы и редакции</strong>

                        <OrderDocumentArchiveList
                            orderId={orderId}
                            documents={data.documents}
                            excludeIds={[
                                data.assignment?.id,
                                ...(data.addenda || []).map(item => item.id),
                            ]}
                            onViewed={onViewed}
                        />
                    </section>
                )}

            {error && (
                <div role="alert">
                    <p className="cc-document-error">
                        {error}
                    </p>

                    <button
                        type="button"
                        className="cc-document-primary"
                        onClick={load}
                    >
                        Обновить документы
                    </button>
                </div>
            )}

        </div>
    );
}
