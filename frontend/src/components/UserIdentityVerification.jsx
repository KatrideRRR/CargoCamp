
import React, {
    useCallback,
    useEffect,
    useId,
    useRef,
    useState,
} from "react";
import {
    UserRound,
    Paperclip,
} from "lucide-react";

import {
    BottomSheet,
    SettingsRow,
    Button,
    SheetScreen,
} from "./ui";
import axios from "axios";
import axiosInstance from "../utils/axiosInstance";
import { socket } from "../socketClient";
import {
    subscribeToIdentityStatusChanges,
} from "../utils/identityStatusRefresh";
import PersonalDataConsent from "./PersonalDataConsent";
import "../styles/UserIdentityVerification.css";

const apiUrl = process.env.REACT_APP_API_URL;

const MAX_FILES = 3;
const MAX_FILE_SIZE = 5 * 1024 * 1024;

const ALLOWED_TYPES = [
    "application/pdf",
    "image/jpeg",
    "image/png",
];

const CAN_APPLY = new Set([
    "not_requested",
    "rejected",
    "expired",
    "revoked",
    "invalid",
]);


const STATUS = {
    not_requested: {
        title: "Не подтверждена",
        className: "empty",
        description:
            "Подтверждение личности пока не выполнено.",
    },
    pending: {
        title: "На проверке",
        className: "pending",
        description:
            "Документы отправлены. Ожидается решение администратора.",
    },
    verified: {
        title: "Подтверждена",
        className: "verified",
        description:
            "Личность подтверждена после ручной проверки документов.",
    },
    rejected: {
        title: "Отклонена",
        className: "rejected",
        description:
            "Заявка отклонена. Можно отправить документы повторно.",
    },
    expired: {
        title: "Истёк срок",
        className: "pending",
        description:
            "Необходимо повторно подтвердить личность.",
    },
    revoked: {
        title: "Отозвана",
        className: "rejected",
        description:
            "Подтверждение отозвано. Можно обратиться в поддержку.",
    },
    invalid: {
        title: "Требуется повторная проверка",
        className: "rejected",
        description:
            "Сведения о предыдущей проверке " +
            "неполные или недействительны. " +
            "Необходимо повторно подтвердить личность.",
    },
};

function formatDate(value) {
    if (!value) return "—";

    const date = new Date(value);

    return Number.isNaN(date.getTime())
        ? "—"
        : date.toLocaleDateString("ru-RU");
}

function getErrorMessage(error) {
    if (error?.response?.status === 401) {
        return "Сессия завершена. Авторизуйтесь повторно.";
    }

    const serverMessage =
        error?.response?.data?.message;

    if (
        typeof serverMessage === "string" &&
        serverMessage.trim()
    ) {
        return serverMessage;
    }

    if (error?.response?.status === 413) {
        return "Сервер отклонил размер запроса. Попробуйте отправить документы по одному.";
    }

    if (error?.code === "ECONNABORTED") {
        return "Истекло время отправки документов. Попробуйте повторно.";
    }

    if (!error?.response) {
        return "Не удалось связаться с сервером. Проверьте подключение к интернету.";
    }

    return "Не удалось выполнить запрос. Попробуйте повторно.";
}

function validateFiles(files) {
    if (!files.length) {
        return "Выберите хотя бы один документ.";
    }

    if (files.length > MAX_FILES) {
        return "Можно приложить не более трёх файлов.";
    }

    for (const file of files) {
        if (!file.size || file.size > MAX_FILE_SIZE) {
            return `Файл «${file.name}» должен быть не больше 5 МБ.`;
        }

        const extensionAllowed =
            /\.(pdf|jpe?g|png)$/i.test(file.name);

        if (
            !ALLOWED_TYPES.includes(file.type) &&
            !(file.type === "" && extensionAllowed)
        ) {
            return "Поддерживаются только PDF, JPG и PNG.";
        }
    }

    return null;
}

export default function UserIdentityVerification({
                                                     userId,
                                                 }) {
    const inputId = useId();
    const submittingRef = useRef(false);
    const statusRequestId = useRef(0);

    const [opened, setOpened] = useState(false);
    const [identityScreen, setIdentityScreen] =
        useState("main");

    const [identityDirection, setIdentityDirection] =
        useState(1);
    const [loading, setLoading] = useState(true);
    const [submitting, setSubmitting] = useState(false);

    const [verification, setVerification] = useState(null);
    const [loadError, setLoadError] = useState("");
    const [formError, setFormError] = useState("");
    const [success, setSuccess] = useState("");

    const [documentType, setDocumentType] =
        useState("passport_rf");
    const [
        identityConsent,
        setIdentityConsent,
    ] = useState(null);
    const [files, setFiles] = useState([]);
    const [confirmed, setConfirmed] = useState(false);

    const loadStatus = useCallback(async () => {
        const requestId = ++statusRequestId.current;

        if (!userId) {
            setVerification(null);
            setLoading(false);
            return;
        }

        try {
            setLoading(true);
            setLoadError("");

            const response = await axiosInstance.get(
                "/identity/me"
            );

            if (!response.data?.success) {
                throw new Error(
                    "Сервер не подтвердил получение статуса"
                );
            }

            if (
                requestId === statusRequestId.current
            ) {
                setVerification(
                    response.data.verification || null
                );
            }
        } catch (error) {
            if (
                requestId === statusRequestId.current
            ) {
                setLoadError(getErrorMessage(error));
            }
        } finally {
            if (
                requestId === statusRequestId.current
            ) {
                setLoading(false);
            }
        }
    }, [userId]);

    useEffect(() => {
        loadStatus();

        return () => {
            statusRequestId.current += 1;
        };
    }, [loadStatus]);

    useEffect(() => {
        if (!userId) return undefined;

        return subscribeToIdentityStatusChanges({
            socket,
            onRefresh: () => {
                if (!submittingRef.current) {
                    loadStatus();
                }
            },
        });
    }, [userId, loadStatus]);

    const status = verification?.status || "not_requested";

    const statusInfo = STATUS[status] || STATUS.not_requested;

    const canApply =
        !loading &&
        !loadError &&
        Boolean(userId) &&
        CAN_APPLY.has(status);

    const closeVerificationSheet = () => {
        if (submittingRef.current || submitting) {
            return;
        }

        setOpened(false);
        setIdentityScreen("main");
        setIdentityDirection(1);

        setFiles([]);
        setConfirmed(false);
        setIdentityConsent(null);
        setFormError("");
        setSuccess("");
    };

    const openVerificationSheet = () => {
        setIdentityScreen("main");
        setIdentityDirection(1);

        setOpened(true);
        loadStatus();
        setFormError("");
        setSuccess("");
    };

    const backToIdentityForm = () => {
        if (submittingRef.current || submitting) {
            return;
        }

        setIdentityDirection(-1);
        setIdentityScreen("main");
    };

    const handleSelectFiles = (event) => {
        const selected = Array.from(
            event.target.files || []
        );

        // Файлы храним только в состоянии компонента.
        event.target.value = "";

        setFormError("");
        setSuccess("");

        if (!selected.length) return;

        const nextFiles = [...files, ...selected];
        const validationError = validateFiles(nextFiles);

        if (validationError) {
            setFormError(validationError);
            return;
        }

        setFiles(nextFiles);
    };

    const removeFile = (index) => {
        setFiles((previous) =>
            previous.filter((_, i) => i !== index)
        );

        setFormError("");
    };

    const handleSubmit = async (
        explicitlyConfirmed = false
    ) => {
        if (
            submittingRef.current ||
            submitting ||
            !canApply
        ) {
            return;
        }

        const validationError = validateFiles(files);

        if (validationError) {
            setFormError(validationError);
            return;
        }

        if (!confirmed) {
            setFormError(
                "Подтвердите отправку документов для проверки личности."
            );
            return;
        }

        if (!identityConsent?.confirmed) {
            setFormError(
                "Необходимо отдельно принять согласие на обработку персональных данных."
            );

            return;
        }

        if (explicitlyConfirmed !== true) {
            setIdentityDirection(1);
            setIdentityScreen("confirm");
            return;
        }

        submittingRef.current = true;

        try {
            setSubmitting(true);
            setFormError("");
            setSuccess("");

            const formData = new FormData();

            formData.append(
                "documentType",
                documentType
            );

            formData.append(
                "consentVersion",
                identityConsent.version
            );

            formData.append(
                "consentSha256",
                identityConsent.sha256
            );

            formData.append(
                "consentConfirmed",
                "true"
            );

            files.forEach((file) => {
                formData.append("documents", file);
            });

            /*
             * Обычный Axios использует XHR.
             * В CargoCamp к нему уже подключены
             * перехватчики пользовательской сессии.
             *
             * Не устанавливаем Content-Type вручную:
             * boundary для multipart создаётся
             * автоматически.
             *
             * Не используем iOS JSON-адаптер
             * CapacitorHttp для этой загрузки.
             */
            await axios.post(
                `${apiUrl}/api/identity/me/apply`,
                formData,
                {
                    timeout: 60000,
                    adapter: "xhr",
                }
            );

            setFiles([]);
            setConfirmed(false);
            setIdentityConsent(null);

            setSuccess(
                "Документы отправлены на проверку."
            );

            setIdentityDirection(-1);
            setIdentityScreen("main");

            await loadStatus();
        } catch (error) {
            setFormError(getErrorMessage(error));
        } finally {
            submittingRef.current = false;
            setSubmitting(false);
        }
    };

    return (
        <>
            <SettingsRow
                className="cc-identity"
                icon={<UserRound />}
                title="Подтверждение личности"
                description={
                    loading
                        ? "Проверяем статус..."
                        : loadError
                            ? "Статус недоступен"
                            : statusInfo.title
                }
                aria-expanded={opened}
                aria-controls={
                    opened
                        ? `${inputId}-content`
                        : undefined
                }
                onClick={openVerificationSheet}
            />

            <BottomSheet
                open={opened}
                onClose={closeVerificationSheet}
                title={
                    identityScreen === "confirm"
                        ? "Отправка документов"
                        : "Подтверждение личности"
                }
                busy={submitting}
            >
                <SheetScreen
                    screen={identityScreen}
                    direction={identityDirection}
                    busy={submitting}
                    onBack={
                        identityScreen === "confirm"
                            ? backToIdentityForm
                            : undefined
                    }
                >
                    {identityScreen === "main" && (
                        <div
                            id={`${inputId}-content`}
                            className="cc-identity cc-identity-content cc-verification-sheet"
                        >
                    <div className="verification-info-box">
                        <strong>
                            Проверка личности CargoCamp
                        </strong>

                        <span>
                            Процедура добровольная.
                            Обычные заказы доступны
                            без подтверждения личности.
                            Документы проверяются вручную.
                        </span>
                    </div>

                    {loadError && (
                        <div className="cc-identity-error" role="alert">
                            {loadError}
                        </div>
                    )}

                    {formError && (
                        <div className="cc-identity-error" role="alert">
                            {formError}
                        </div>
                    )}

                    {success && (
                        <div className="cc-identity-success" role="status">
                            {success}
                        </div>
                    )}

                    {!loadError && !loading && (
                        <div className="cc-identity-status-detail">
                            <strong>{statusInfo.title}</strong>
                            <p>{statusInfo.description}</p>

                            {status === "verified" && (
                                <>
                                    {verification?.verifiedAt && (
                                        <p>
                                            Подтверждено:{" "}
                                            {formatDate(
                                                verification.verifiedAt
                                            )}
                                        </p>
                                    )}

                                    {verification?.expiresAt && (
                                        <p>
                                            Действует до:{" "}
                                            {formatDate(
                                                verification.expiresAt
                                            )}
                                        </p>
                                    )}
                                </>
                            )}

                            {status === "rejected" &&
                                verification?.rejectionReason && (
                                    <p className="cc-identity-reason">
                                        Причина отказа:{" "}
                                        {verification.rejectionReason}
                                    </p>
                                )}
                        </div>
                    )}

                    {canApply && (
                        <div className="cc-identity-form">
                            <label className="cc-identity-field">
                                Тип документа

                                <select
                                    value={documentType}
                                    disabled={submitting}
                                    onChange={(event) =>
                                        setDocumentType(
                                            event.target.value
                                        )
                                    }
                                >
                                    <option value="passport_rf">
                                        Паспорт РФ
                                    </option>

                                    <option value="other_identity_document">
                                        Другой документ, удостоверяющий личность
                                    </option>
                                </select>
                            </label>

                            <div className="cc-identity-upload">
                                <span className="cc-identity-field-title">
                                    Фото или скан документа
                                </span>

                                <input
                                    id={inputId}
                                    type="file"
                                    className="cc-identity-file-input"
                                    accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                                    multiple
                                    disabled={
                                        submitting ||
                                        files.length >= MAX_FILES
                                    }
                                    onChange={handleSelectFiles}
                                />

                                <label
                                    htmlFor={inputId}
                                    className={`cc-identity-file-picker ${
                                        submitting ||
                                        files.length >= MAX_FILES
                                            ? "is-disabled"
                                            : ""
                                    }`}
                                >
                                    <span aria-hidden="true"><Paperclip size={16} aria-hidden="true" />
                                    </span>
                                    Выбрать файлы
                                </label>

                                <small>
                                    От 1 до 3 файлов. PDF, JPG или PNG,
                                    до 5 МБ каждый.
                                </small>

                                {files.length > 0 && (
                                    <div className="cc-identity-files">
                                        {files.map((file, index) => (
                                            <div
                                                className="cc-identity-file-row"
                                                key={`${file.name}-${index}`}
                                            >
                                                <span>
                                                    {index + 1}. {file.name}
                                                </span>

                                                <button
                                                    type="button"
                                                    disabled={submitting}
                                                    onClick={() =>
                                                        removeFile(index)
                                                    }
                                                    aria-label={
                                                        `Убрать файл ${file.name}`
                                                    }
                                                >
                                                    Убрать
                                                </button>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>

                            <label className="cc-identity-confirm">
                                <input
                                    type="checkbox"
                                    checked={confirmed}
                                    disabled={submitting}
                                    onChange={(event) =>
                                        setConfirmed(event.target.checked)
                                    }
                                />

                                <span>
                                    Подтверждаю, что отправляю
                                    свои документы для проверки
                                    личности в CargoCamp.
                                </span>
                            </label>

                            <PersonalDataConsent
                                code="identity_verification"
                                disabled={submitting}
                                onChange={setIdentityConsent}
                            />

                            <Button
                                className="cc-identity-submit"
                                fullWidth
                                loading={submitting}
                                disabled={
                                    !confirmed ||
                                    !identityConsent?.confirmed ||
                                    files.length === 0
                                }
                                onClick={() => handleSubmit(false)}
                            >
                                {submitting
                                    ? "Отправляем..."
                                    : "Отправить на проверку"}
                            </Button>
                        </div>
                    )}

                    {status === "pending" && !loadError && (
                        <p className="cc-identity-note">
                            Повторная подача будет доступна
                            после рассмотрения заявки.
                        </p>
                    )}

                    <button
                        type="button"
                        className="cc-identity-refresh"
                        onClick={loadStatus}
                        disabled={loading || submitting}
                    >
                        {loading
                            ? "Обновляем..."
                            : "Обновить статус"}
                    </button>
                        </div>
                    )}

                    {identityScreen === "confirm" && (
                        <div className="cc-verification-sheet">

                            <div className="cc-verification-confirm-icon">
                                <UserRound
                                    size={34}
                                    aria-hidden="true"
                                />
                            </div>

                            <h3 className="cc-verification-confirm-title">
                                Отправить документы?
                            </h3>

                            <p className="cc-profile-note">
                                Документы будут переданы на ручную
                                проверку личности в CargoCamp.
                            </p>

                            <div className="cc-verification-document-summary">
                                <strong>
                                    Выбрано файлов: {files.length}
                                </strong>

                                {files.map((file, index) => (
                                    <span
                                        key={`${file.name}-${index}`}
                                    >
                            {file.name}
                        </span>
                                ))}
                            </div>

                            {formError && (
                                <div
                                    className="cc-ui-error"
                                    role="alert"
                                >
                                    {formError}
                                </div>
                            )}

                            <Button
                                fullWidth
                                loading={submitting}
                                onClick={() =>
                                    handleSubmit(true)
                                }
                            >
                                Подтвердить отправку
                            </Button>

                            <Button
                                variant="secondary"
                                fullWidth
                                disabled={submitting}
                                onClick={backToIdentityForm}
                            >
                                Отмена
                            </Button>

                        </div>
                    )}
                </SheetScreen>
            </BottomSheet>
        </>
    );
}
