import React, {
    useCallback,
    useEffect,
    useRef,
    useState,
} from "react";

import {
    FileText,
    Smartphone,
    ChevronRight,
} from "lucide-react";

import axiosInstance from "../utils/axiosInstance";
import {
    fetchPdfDocument,
} from "../utils/pdfDocuments";
import { Button } from "./ui";
import PdfDocumentViewer from "./PdfDocumentViewer";
import {
    savePdfDocument,
} from "../utils/savePdfDocument";

const API = "/contracts/signing";

function getError(error, fallback) {
    return error.response?.data?.message || fallback;
}

export default function PepActivationPanel({
    maskedPhone,
    onActivated,
}) {
    const [document, setDocument] = useState(null);
    const [pdfBlob, setPdfBlob] = useState(null);
    const [pdfReady, setPdfReady] = useState(false);

    const handlePdfReady = useCallback(() => {
        setPdfReady(true);
    }, []);

    const handlePdfError = useCallback(() => {
        setPdfReady(false);
        setReviewed(false);
        setConfirmed(false);
    }, []);
    const [reviewed, setReviewed] = useState(false);
    const [confirmed, setConfirmed] = useState(false);

    const [challenge, setChallenge] = useState(null);
    const [code, setCode] = useState("");

    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");

    const [resendAt, setResendAt] = useState(0);
    const [now, setNow] = useState(Date.now());

    const busyRef = useRef(false);

    useEffect(() => {
        if (!resendAt) return;

        const timer = setInterval(
            () => setNow(Date.now()),
            1000
        );

        return () => clearInterval(timer);
    }, [resendAt]);



    const remaining = Math.max(
        0,
        Math.ceil((resendAt - now) / 1000)
    );

    async function run(action, fallback) {
        if (busyRef.current) return;

        busyRef.current = true;
        setBusy(true);
        setError("");

        try {
            await action();
        } catch (requestError) {
            setError(
                getError(requestError, fallback)
            );
        } finally {
            busyRef.current = false;
            setBusy(false);
        }
    }

    function prepareDocument() {
        return run(async () => {
            const response = await axiosInstance.post(
                `${API}/pep-activation/document`
            );

            if (
                !response.data?.success ||
                !response.data?.contractId ||
                !response.data?.documentHash
            ) {
                throw new Error(
                    "Не удалось сформировать заявление"
                );
            }

            const prepared = response.data;

            setDocument(prepared);

            const status = await axiosInstance.get(
                `${API}/${prepared.contractId}/status`
            );

            const pending =
                status.data?.pendingChallenge;

            if (pending) {
                setChallenge({
                    id: pending.id,
                    maskedPhone: pending.maskedPhone,
                    expiresAt: pending.expiresAt,
                });

                setResendAt(
                    Math.max(
                        Date.now(),
                        new Date(
                            pending.expiresAt
                        ).getTime() - 240000
                    )
                );
            }
        }, "Не удалось подготовить заявление");
    }

    function viewDocument() {
        setPdfBlob(null);
        setPdfReady(false);
        setReviewed(false);
        setConfirmed(false);

        return run(async () => {
            const blob = await fetchPdfDocument(
                `/api${API}/pep-activation/document/` +
                document.contractId
            );

            setPdfReady(false);
            setReviewed(false);
            setConfirmed(false);
            setPdfBlob(blob);
        }, "Не удалось загрузить заявление");
    }

    function sendCode() {
        if (
            !document ||
            !reviewed ||
            !confirmed ||
            remaining > 0
        ) {
            return;
        }

        return run(async () => {
            const response = await axiosInstance.post(
                `${API}/${document.contractId}/request-code`,
                {
                    documentHash:
                        document.documentHash,

                    intentConfirmed: true,
                }
            );

            if (
                !response.data?.success ||
                !response.data?.challengeId
            ) {
                throw new Error(
                    "Сервер не подтвердил отправку SMS"
                );
            }

            setChallenge({
                id: response.data.challengeId,

                maskedPhone:
                    response.data.maskedPhone ||
                    maskedPhone,

                expiresAt: new Date(
                    Date.now() +
                    Number(
                        response.data.expiresInSec || 300
                    ) * 1000
                ).toISOString(),
            });

            setCode("");
            setNow(Date.now());
            setResendAt(Date.now() + 60000);

        }, "Не удалось отправить SMS");
    }

    function confirmCode(event) {
        event.preventDefault();

        if (
            !document ||
            !challenge ||
            !reviewed ||
            !confirmed ||
            !/^[0-9]{6}$/.test(code)
        ) {
            return;
        }

        return run(async () => {
            const response = await axiosInstance.post(
                `${API}/${document.contractId}/confirm-code`,
                {
                    challengeId: challenge.id,
                    documentHash:
                        document.documentHash,
                    code,
                }
            );

            if (
                !response.data?.success ||
                !response.data?.pepActivated
            ) {
                throw new Error(
                    "Сервер не подтвердил активацию"
                );
            }

            setCode("");
            onActivated?.();

        }, "Не удалось подтвердить подпись");
    }

    return (
        <div className="cc-pep-activation">

            {!document && (
                <Button
                    fullWidth
                    loading={busy}
                    disabled={busy}
                    onClick={prepareDocument}
                >
                    Активировать электронную подпись
                </Button>
            )}

            {document && (
                <>
                    <div className="cc-pep-document">

                        <div className="cc-pep-document__heading">
                            <FileText size={23} />

                            <div>
                                <strong>
                                    Заявление о подключении ПЭП
                                </strong>

                                <small>
                                    Срок действия — 180 дней
                                </small>
                            </div>
                        </div>

                        <button
                            type="button"
                            className="cc-pep-document__open"
                            onClick={viewDocument}
                            disabled={busy}
                        >
                            Открыть заявление PDF
                            <ChevronRight size={17} />
                        </button>

                        {pdfBlob && (
                            <div className="cc-pep-pdf">

                                <PdfDocumentViewer
                                    blob={pdfBlob}
                                    onReady={handlePdfReady}
                                    onError={handlePdfError}
                                />

                                <Button
                                    variant="secondary"
                                    fullWidth
                                    loading={busy}
                                    onClick={() =>
                                        run(
                                            () => savePdfDocument(
                                                pdfBlob,
                                                `pep_application_${document.contractId}.pdf`
                                            ),
                                            "Не удалось сохранить заявление"
                                        )
                                    }
                                >
                                    Сохранить PDF
                                </Button>

                                <Button
                                    variant="secondary"
                                    fullWidth
                                    disabled={!pdfReady || busy}
                                    onClick={() => {
                                        setReviewed(true);
                                        setPdfBlob(null);
                                    }}
                                >
                                    Я ознакомился с заявлением
                                </Button>
                            </div>
                        )}
                    </div>

                    <label className="cc-pep-confirmation">

                        <input
                            type="checkbox"
                            checked={confirmed}
                            disabled={!reviewed || busy}
                            onChange={event =>
                                setConfirmed(
                                    event.target.checked
                                )
                            }
                        />

                        <span>
                            Я ознакомился с заявлением
                            и намерен подписать его
                            электронной подписью.
                        </span>
                    </label>

                    {!challenge && (
                        <Button
                            fullWidth
                            loading={busy}
                            disabled={
                                busy ||
                                !reviewed ||
                                !confirmed
                            }
                            onClick={sendCode}
                        >
                            Получить SMS-код
                        </Button>
                    )}

                    {challenge && (
                        <form
                            className="cc-pep-otp"
                            onSubmit={confirmCode}
                        >
                            <div className="cc-pep-otp__icon">
                                <Smartphone size={30} />
                            </div>

                            <strong>
                                Введите код из SMS
                            </strong>

                            <p>
                                Код отправлен на{" "}
                                {challenge.maskedPhone ||
                                    maskedPhone}.
                                Срок действия — 5 минут.
                            </p>

                            <input
                                type="text"
                                inputMode="numeric"
                                autoComplete="one-time-code"
                                aria-label="SMS-код"
                                placeholder="000000"
                                maxLength={6}
                                className="cc-pep-otp__input"
                                value={code}
                                disabled={busy}
                                onChange={event =>
                                    setCode(
                                        event.target.value
                                            .replace(/[^0-9]/g, "")
                                            .slice(0, 6)
                                    )
                                }
                            />

                            <Button
                                type="submit"
                                fullWidth
                                loading={busy}
                                disabled={
                                    busy ||
                                    !reviewed ||
                                    !confirmed ||
                                    code.length !== 6
                                }
                            >
                                Подписать заявление
                            </Button>

                            <button
                                type="button"
                                className="cc-pep-resend"
                                disabled={
                                    busy ||
                                    remaining > 0 ||
                                    !reviewed ||
                                    !confirmed
                                }
                                onClick={sendCode}
                            >
                                {remaining > 0
                                    ? `Повторить через ${remaining} сек.`
                                    : "Отправить код повторно"}
                            </button>
                        </form>
                    )}
                </>
            )}

            {error && (
                <p className="cc-pep-error" role="alert">
                    {error}
                </p>
            )}
        </div>
    );
}
