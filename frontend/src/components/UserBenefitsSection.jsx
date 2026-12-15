import React, {
    useCallback,
    useEffect,
    useState,
} from "react";
import {
    BottomSheet,
    SettingsRow,
    Button,
} from "./ui";
import axios from "axios";
import axiosInstance from "../utils/axiosInstance";
import PersonalDataConsent from "./PersonalDataConsent";
import "../styles/UserBenefitsSection.css";
import {
    UserRound,
    ShieldCheck,
    UsersRound,
    Award,
    Paperclip,
} from "lucide-react";

const apiUrl = process.env.REACT_APP_API_URL;

const MAX_FILE_SIZE = 5 * 1024 * 1024;

const BENEFIT_PROGRAMS = [
    {
        code: "pension_recipient",
        icon: UserRound,
        title: "Пенсионер",
        description:
            "Подтверждение пенсионного статуса",
    },
    {
        code: "disability_status",
        icon: ShieldCheck,
        title: "Льгота по инвалидности",
        description:
            "Подтверждение права на социальную льготу",
    },
    {
        code: "large_family_parent",
        icon: UsersRound,
        title: "Многодетная семья",
        description:
            "Подтверждение статуса многодетной семьи",
    },
];

const STATUS_INFO = {
    not_requested: {
        title: "Не подтверждена",
        description: "Можно отправить документы на проверку.",
    },
    pending: {
        title: "На проверке",
        description:
            "Документы получены. Ожидается решение администратора.",
    },
    verified: {
        title: "Подтверждена",
        description:
            "Право на льготу подтверждено CargoCamp.",
    },
    rejected: {
        title: "Отклонена",
        description:
            "Проверка не пройдена. Можно отправить новую заявку.",
    },
    expired: {
        title: "Требуется повторная проверка",
        description:
            "Срок подтверждения истёк. Отправьте актуальный документ.",
    },
    revoked: {
        title: "Подтверждение отозвано",
        description:
            "Можно обратиться в поддержку или подать новую заявку.",
    },
};

const CAN_APPLY = new Set([
    "not_requested",
    "rejected",
    "expired",
    "revoked",
]);

function getErrorMessage(error) {
    if (error?.response?.status === 413) {
        return "Максимальный размер документа — 5 МБ.";
    }

    return (
        error?.response?.data?.message ||
        "Не удалось выполнить запрос. Попробуйте ещё раз."
    );
}

function formatDate(value) {
    if (!value) return null;

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
        return null;
    }

    return date.toLocaleDateString("ru-RU");
}

function validateFile(file) {
    if (!file) {
        return "Выберите документ.";
    }

    if (file.size <= 0) {
        return "Выбранный файл пуст.";
    }

    if (file.size > MAX_FILE_SIZE) {
        return "Максимальный размер документа — 5 МБ.";
    }

    const allowedTypes = [
        "application/pdf",
        "image/jpeg",
        "image/png",
    ];

    const allowedExtension =
        /\.(pdf|jpe?g|png)$/i.test(file.name);

    if (
        !allowedTypes.includes(file.type) &&
        !(file.type === "" && allowedExtension)
    ) {
        return "Разрешены PDF, JPG и PNG.";
    }

    return null;
}

function UserBenefitsSection({
                                 userId,
                                 embedded = false,
                             }) {
    const [benefits, setBenefits] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [success, setSuccess] = useState("");

    const [selectedFiles, setSelectedFiles] =
        useState({});

    const [uploadingCode, setUploadingCode] =
        useState(null);
    const [consents, setConsents] = useState({});

    const updatePensionConsent = useCallback(value => {
        setConsents(previous => ({
            ...previous,
            pension_recipient: value,
        }));
    }, []);

    const updateDisabilityConsent = useCallback(value => {
        setConsents(previous => ({
            ...previous,
            disability_status: value,
        }));
    }, []);

    const updateFamilyConsent = useCallback(value => {
        setConsents(previous => ({
            ...previous,
            large_family_parent: value,
        }));
    }, []);

    const consentHandlers = {
        pension_recipient: updatePensionConsent,
        disability_status: updateDisabilityConsent,
        large_family_parent: updateFamilyConsent,
    };

    const consentCodes = {
        pension_recipient: "pension_verification",
        disability_status: "disability_verification",
        large_family_parent: "large_family_verification",
    };
    const [opened, setOpened] = useState(false);

    const loadBenefits = useCallback(async () => {
        if (!userId) {
            setBenefits([]);
            setLoading(false);
            return;
        }

        try {
            setLoading(true);
            setError("");

            const response = await axiosInstance.get(
                "/benefits/me"
            );

            const list = response.data?.benefits;

            setBenefits(
                Array.isArray(list) ? list : []
            );
        } catch (err) {
            setError(getErrorMessage(err));
        } finally {
            setLoading(false);
        }
    }, [userId]);

    useEffect(() => {
        loadBenefits();
    }, [loadBenefits]);

    useEffect(() => {
        const handleRefresh = () => {
            if (opened) {
                loadBenefits();
            }
        };

        window.addEventListener(
            "appPullToRefresh",
            handleRefresh
        );

        return () => {
            window.removeEventListener(
                "appPullToRefresh",
                handleRefresh
            );
        };
    }, [opened, loadBenefits]);

    const handleSelectFile = (code, file) => {
        setError("");
        setSuccess("");

        if (!file) {
            return;
        }

        const validationError = validateFile(file);

        if (validationError) {
            setError(validationError);

            setSelectedFiles((previous) => ({
                ...previous,
                [code]: null,
            }));

            return;
        }

        setSelectedFiles((previous) => ({
            ...previous,
            [code]: file,
        }));
    };

    const openBenefitsSheet = () => {
        setOpened(true);
        setSuccess("");
    };

    const closeBenefitsSheet = () => {
        if (uploadingCode) {
            return;
        }

        setOpened(false);

        setSelectedFiles({});
        setConsents({});
        setSuccess("");
    };

    const handleSubmit = async (code) => {
        if (uploadingCode) return;

        const consent = consents[code];

        if (!consent?.confirmed) {
            setError(
                "Необходимо принять отдельное согласие на обработку персональных данных."
            );

            return;
        }

        const file = selectedFiles[code];

        const validationError = validateFile(file);

        if (validationError) {
            setError(validationError);
            return;
        }

        const program = BENEFIT_PROGRAMS.find(
            (item) => item.code === code
        );

        const confirmed = window.confirm(
            `Отправить документ для проверки категории «${program?.title || code}»?`
        );

        if (!confirmed) return;

        try {
            setUploadingCode(code);
            setError("");
            setSuccess("");

            const formData = new FormData();

            formData.append("document", file);

            formData.append(
                "consentVersion",
                consent.version
            );

            formData.append(
                "consentSha256",
                consent.sha256
            );

            formData.append(
                "consentConfirmed",
                "true"
            );

            /*
             * Здесь используем обычный axios.
             *
             * В CargoCamp к нему уже подключён
             * общий auth-interceptor.
             *
             * Загрузка multipart должна идти через
             * XHR, а не через iOS JSON-адаптер
             * CapacitorHttp.
             *
             * Content-Type вручную не устанавливаем:
             * браузер должен добавить boundary.
             */
            await axios.post(
                `${apiUrl}/api/benefits/me/${encodeURIComponent(code)}/apply`,
                formData,
                {
                    timeout: 60000,
                }
            );

            setSelectedFiles((previous) => ({
                ...previous,
                [code]: null,
            }));

            setConsents(previous => ({
                ...previous,
                [code]: null,
            }));

            setSuccess(
                "Документ успешно отправлен. Заявка ожидает проверки."
            );

            await loadBenefits();
        } catch (err) {
            setError(getErrorMessage(err));
        } finally {
            setUploadingCode(null);
        }
    };

    const benefitsByCode = Object.fromEntries(
        benefits.map((item) => [
            item.code,
            item,
        ])
    );

    const confirmedCount = benefits.filter(
        (item) => item.status === "verified"
    ).length;

    const pendingCount = benefits.filter(
        (item) => item.status === "pending"
    ).length;

    return (
        <div
            className={
                embedded
                    ? "cc-benefits-row cc-benefits-row--embedded"
                    : "cc-benefits-row"
            }
        >
            <SettingsRow
                icon={<Award />}
                title="Социальные льготы"
                description={
                    loading
                        ? "Проверяем статус..."
                        : error && benefits.length === 0
                            ? "Статус недоступен"
                            : confirmedCount > 0
                                ? `Подтверждено: ${confirmedCount}`
                                : pendingCount > 0
                                    ? `На проверке: ${pendingCount}`
                                    : "Нет льгот"
                }
                aria-expanded={opened}
                onClick={openBenefitsSheet}
            />

            <BottomSheet
                open={opened}
                onClose={closeBenefitsSheet}
                title="Социальные льготы"
                busy={Boolean(uploadingCode)}
            >
                <div className="cc-benefits cc-benefits-content cc-verification-sheet">
                    <div className="cc-benefits-summary">
            <span>
                Подтверждено:{" "}
                <strong>{confirmedCount}</strong>
            </span>

                        <span>
                На проверке:{" "}
                            <strong>{pendingCount}</strong>
            </span>
                    </div>

                    <p className="cc-benefits-intro">
                        Вы можете подтвердить право на
                        льготы. Проверка добровольная и
                        не обязательна для выполнения
                        обычных заказов.
                    </p>

                    {error && (
                        <div
                            className="cc-benefits-error"
                            role="alert"
                        >
                            {error}
                        </div>
                    )}

                    {success && (
                        <div
                            className="cc-benefits-success"
                            role="status"
                        >
                            {success}
                        </div>
                    )}

                    {loading ? (
                        <p className="cc-benefits-loading">
                            Загружаем статусы льгот...
                        </p>
                    ) : (
                        <div className="cc-benefits-list">
                            {BENEFIT_PROGRAMS.map((program) => {
                                const benefit =
                                    benefitsByCode[program.code];

                                const status =
                                    benefit?.status ||
                                    "not_requested";

                                const statusInfo =
                                    STATUS_INFO[status] ||
                                    STATUS_INFO.not_requested;

                                const canApply =
                                    CAN_APPLY.has(status);

                                const file =
                                    selectedFiles[program.code];

                                const isUploading =
                                    uploadingCode ===
                                    program.code;

                                const verifiedDate =
                                    formatDate(
                                        benefit?.verifiedAt
                                    );

                                const expiresDate =
                                    formatDate(
                                        benefit?.expiresAt
                                    );

                                const ProgramIcon = program.icon;

                                return (
                                    <article
                                        className="cc-benefit-item"
                                        key={program.code}
                                    >
                                        <div className="cc-benefit-top">
                                            <span
                                                className="cc-benefit-icon"
                                                aria-hidden="true"
                                            >
<ProgramIcon size={22} aria-hidden="true" />
                                            </span>

                                            <div className="cc-benefit-details">
                                                <strong>
                                                    {program.title}
                                                </strong>

                                                <small>
                                                    {program.description}
                                                </small>
                                            </div>
                                        </div>

                                        <div
                                            className={
                                                `cc-benefit-status cc-benefit-status--${status}`
                                            }
                                        >
                                            {statusInfo.title}
                                        </div>

                                        <p className="cc-benefit-description">
                                            {statusInfo.description}
                                        </p>

                                        {status === "verified" &&
                                            verifiedDate && (
                                                <p className="cc-benefit-date">
                                                    Подтверждено:{" "}
                                                    {verifiedDate}
                                                </p>
                                            )}

                                        {status === "verified" &&
                                            expiresDate && (
                                                <p className="cc-benefit-date">
                                                    Повторная проверка до:{" "}
                                                    {expiresDate}
                                                </p>
                                            )}

                                        {canApply && (
                                                <div className="cc-benefit-upload">
                                                <div className="cc-benefit-file-label">
                                                    Подтверждающий документ
                                                </div>

                                                <input
                                                    id={`cc-benefit-file-${program.code}`}
                                                    className="cc-benefit-file-input"
                                                    type="file"
                                                    accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                                                    disabled={Boolean(uploadingCode)}
                                                    onChange={(event) => {
                                                        handleSelectFile(
                                                            program.code,
                                                            event.target.files?.[0]
                                                        );

                                                        event.target.value = "";
                                                    }}
                                                />

                                                <label
                                                    htmlFor={`cc-benefit-file-${program.code}`}
                                                    className={`cc-benefit-file-picker ${
                                                        uploadingCode ? "is-disabled" : ""
                                                    }`}
                                                >
                                                    <span aria-hidden="true"><Paperclip size={16} aria-hidden="true" />
                                                    </span>

                                                    Выбрать файл
                                                </label>

                                                <small className="cc-benefit-file-hint">
                                                    PDF, JPG или PNG,
                                                    до 5 МБ.
                                                </small>

                                                {file && (
                                                    <p className="cc-benefit-filename">
                                                        Выбран: {file.name}
                                                    </p>
                                                )}

                                                    <PersonalDataConsent
                                                        code={consentCodes[program.code]}
                                                        disabled={Boolean(uploadingCode)}
                                                        onChange={consentHandlers[program.code]}
                                                    />

                                                    <Button
                                                        className="cc-benefit-submit"
                                                        fullWidth
                                                        loading={isUploading}
                                                        disabled={
                                                            !file ||
                                                            !consents[program.code]?.confirmed ||
                                                            Boolean(uploadingCode)
                                                        }
                                                        onClick={() =>
                                                            handleSubmit(program.code)
                                                        }
                                                    >
                                                        {isUploading
                                                            ? "Отправляем..."
                                                            : "Отправить на проверку"}
                                                    </Button>
                                            </div>

                                        )}

                                    </article>
                                );
                            })}
                        </div>
                    )}

                    <div className="cc-benefits-footer">
                        <p>
                            Документы доступны только
                            для предусмотренной проверки.
                            Не прикладывайте сведения,
                            которые не требуются для
                            подтверждения льготы.
                        </p>

                        <button
                            type="button"
                            onClick={loadBenefits}
                            disabled={
                                loading ||
                                Boolean(uploadingCode)
                            }
                        >
                            Обновить статусы
                        </button>
                    </div>
                </div>
            </BottomSheet>
        </div>
    );
}

export default UserBenefitsSection;
