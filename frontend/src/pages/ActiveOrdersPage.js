import useActiveOrderNotifications
    from "../hooks/useActiveOrderNotifications";

import ActiveOrderDocuments, {
    ElectronicDocument,
} from "../components/ActiveOrderDocuments";
import { compactExpressAddress } from "../utils/compactExpressAddress";
import React, { useContext, useEffect, useMemo, useState } from "react";
import { Capacitor } from "@capacitor/core";
import axios from "axios";
import { useNavigate, useLocation } from "react-router-dom";
import OrderServiceDetails from "../components/OrderServiceDetails";
import "../styles/ActiveOrdersPage.css";
import { useAuth } from "../utils/authContext";
import { socket, connectSocket } from "../socketClient";
import { FaPhone, FaComments, FaRoute, FaCheck, FaExclamationTriangle, FaPlay } from "react-icons/fa";
import Modal from "react-modal";
import { BottomSheet, Button } from "../components/ui";
import "../styles/ActiveOrdersModern.css";
import axiosInstance from "../utils/axiosInstance";

import {
    hasHourlyAgreement,
    hasFrozenHourlySettlement,
    getDisplayedPriceKopecks,
    formatOrderDisplayPrice,
} from "../utils/orderDisplayPrice";
import ExpressOrderCard from "../components/ExpressOrderCard";
import RegularReservedOrderCard from "../components/RegularReservedOrderCard";
import { ModalContext } from "../components/modalContext";
import {
    openOrderRoute,
    getOrderCoordinates,
} from "../utils/orderNavigation";

import {
    getOrderCardRoute,
} from "../utils/orderCardRoute";
import OrderWorkTimer from "../components/OrderWorkTimer";

import useVerifiedAssignments from "../hooks/useVerifiedAssignments";
import OrderWorkPhotos from "../components/OrderWorkPhotos";
import DisputeEvidenceInput from "../components/DisputeEvidenceInput";
import OrderChangePanel from "../components/OrderChangePanel";
import ExpressReservedOrderCard from "../components/ExpressReservedOrderCard";
import ContractSigningPanel
    from "../components/ContractSigningPanel";
import "../styles/ActiveOrdersPageDark.css";
import SignatureAgreementPanel
    from "../components/SignatureAgreementPanel";
import {
    FileText,
    ClipboardList,
    FilePenLine,
    X,
    ChevronLeft,
    ChevronRight,
} from "lucide-react";
import {
    downloadVerifiedContract,
} from "../utils/downloadVerifiedContract";

const apiUrl = process.env.REACT_APP_API_URL;

const DISPUTE_STATUS_LABELS = {
    open: "Спор открыт",
    in_review: "На рассмотрении",
    waiting_creator: "Ждём ответ заказчика",
    waiting_executor: "Ждём ответ исполнителя",
    resolved: "Спор решён",
    closed: "Спор закрыт",
};

const isFinishedDispute = dispute =>
    ["resolved", "closed"].includes(dispute?.status);

const getDisputeStatusLabel = dispute =>
    dispute
        ? DISPUTE_STATUS_LABELS[dispute.status] ||
            "Статус уточняется"
        : "Открыть спор";


const hasDescription = (value) =>
    typeof value === "string" && value.trim().length > 0;

const parseServiceDetails = (value) => {
    if (!value) {
        return {};
    }

    if (
        typeof value === "object" &&
        !Array.isArray(value)
    ) {
        return value;
    }

    if (typeof value === "string") {
        try {
            const parsed = JSON.parse(value);

            return parsed &&
            typeof parsed === "object" &&
            !Array.isArray(parsed)
                ? parsed
                : {};
        } catch {
            return {};
        }
    }

    return {};
};

const isHourlyOrder = (order) => {
    const details =
        parseServiceDetails(
            order?.serviceDetails
        );

    const calculator =
        String(
            details?.pricingCalculator ||
            ""
        );

    /*
     * Только эти типы действительно
     * рассчитываются по фактическому
     * времени выполнения.
     */
    return [
        "cargo_hourly",
        "loaders",
    ].includes(calculator);
};

const getWorkEndTime = (order) => {
    return (
        order?.workEndedAt ||
        (
            order?.status === "completed"
                ? order?.completedAt
                : null
        ) ||
        null
    );
};

const getWorkDurationMs = (
    startedAt,
    endedAt = null
) => {
    if (!startedAt) {
        return 0;
    }

    const startTime =
        new Date(startedAt).getTime();

    const endTime = endedAt
        ? new Date(endedAt).getTime()
        : Date.now();

    if (
        !Number.isFinite(startTime) ||
        !Number.isFinite(endTime) ||
        endTime <= startTime
    ) {
        return 0;
    }

    return endTime - startTime;
};

const formatWorkDurationText = (
    durationMs
) => {
    const totalMinutes = Math.max(
        0,
        Math.ceil(durationMs / 60000)
    );

    const hours = Math.floor(
        totalMinutes / 60
    );

    const minutes =
        totalMinutes % 60;

    if (hours > 0 && minutes > 0) {
        return `${hours} ч ${minutes} мин`;
    }

    if (hours > 0) {
        return `${hours} ч`;
    }

    return `${minutes} мин`;
};

const calculateHourlyCompletionPrice = ({
                                            durationMs,
                                            firstHourPrice,
                                            nextHourPrice,
                                            minimumHours = 1,
                                        }) => {
    const safeDurationMs = Math.max(
        0,
        Number(durationMs) || 0
    );

    const safeFirstHourPrice = Math.max(
        0,
        Number(firstHourPrice) || 0
    );

    const safeNextHourPrice = Math.max(
        0,
        Number(nextHourPrice) || 0
    );

    const safeMinimumHours = Math.max(
        1,
        Number(minimumHours) || 1
    );

    if (
        safeFirstHourPrice <= 0 ||
        safeNextHourPrice <= 0
    ) {
        return null;
    }

    const actualMinutes =
        safeDurationMs / 60000;

    /*
     * Один расчётный блок = 30 минут.
     */
    const minimumHalfHourBlocks =
        Math.ceil(
            safeMinimumHours * 2
        );

    /*
     * Фактическое время округляем вверх
     * до 30 минут, но не ниже минимального
     * оплачиваемого периода.
     */
    const billedHalfHourBlocks =
        Math.max(
            minimumHalfHourBlocks,
            Math.ceil(
                actualMinutes / 30
            )
        );

    const billedHours =
        billedHalfHourBlocks / 2;

    /*
     * firstHourPrice содержит стоимость
     * первого часа + все одноразовые
     * начисления.
     */
    const extraHours =
        Math.max(
            0,
            billedHours - 1
        );

    const extraTimePrice =
        extraHours *
        safeNextHourPrice;

    const totalPrice =
        safeFirstHourPrice +
        extraTimePrice;

    return {
        actualMinutes:
            Math.max(
                0,
                Math.ceil(
                    actualMinutes
                )
            ),

        billedHours,

        minimumHours:
        safeMinimumHours,

        extraHours,

        firstHourPrice:
        safeFirstHourPrice,

        nextHourPrice:
        safeNextHourPrice,

        extraTimePrice:
            Math.round(
                extraTimePrice
            ),

        totalPrice:
            Math.round(
                totalPrice
            ),
    };
};




const ActiveOrdersPage = () => {
    const navigate = useNavigate();
    const { user } = useAuth();

    const {
        count: countOrderNotifications,
        markRead: markOrderNotificationsRead,
        getSectionItems,
    } = useActiveOrderNotifications(user?.id);

    const renderOrderNotificationBadge = (
        orderId,
        section
    ) => {
        const count =
            countOrderNotifications(orderId, section);

        if (!count) return null;

        return (
            <span
                className="cc-active-event-badge"
                aria-label={`Непрочитанных событий: ${count}`}
            >
                {count > 9 ? "9+" : count}
            </span>
        );
    };

    const platform = useMemo(() => {
        const params = new URLSearchParams(window.location.search);
        const forcedPlatform = params.get("platform");

        if (forcedPlatform === "ios") return "ios";
        if (forcedPlatform === "android") return "android";
        if (forcedPlatform === "web") return "web";

        const currentPlatform = Capacitor.getPlatform();

        if (currentPlatform === "ios") return "ios";
        if (currentPlatform === "android") return "android";

        return "web";
    }, []);

    const {
        openCompletionSuccessModal,
    } = useContext(ModalContext);

    const [orders, setOrders] = useState([]);
    const [expressOrders, setExpressOrders] = useState([]);

    const [regularOrdersLoaded, setRegularOrdersLoaded] =
        useState(false);

    const [expressOrdersLoaded, setExpressOrdersLoaded] =
        useState(false);

    const [autoViewSelected, setAutoViewSelected] =
        useState(false);


    const [regularOrderSheet, setRegularOrderSheet] = useState(null);
    const [activeConfirmation, setActiveConfirmation] = useState(null);
    const [confirmationBusy, setConfirmationBusy] = useState(false);


    const [activeView, setActiveView] = useState(() => {
        const params = new URLSearchParams(window.location.search);
        const view = params.get("view");

        if (view === "created") return "created";
        if (view === "performing") return "performing";

        return "created";
    });

    useEffect(() => {
        const params = new URLSearchParams(window.location.search);
        const view = params.get("view");

        if (view === "created") {
            setActiveView("created");
        }

        if (view === "performing") {
            setActiveView("performing");
        }
    }, []);

    useEffect(() => {
        const container = document.querySelector(
            ".cc-active-orders-scroll"
        );

        if (container) {
            container.scrollTop = 0;
        }
    }, [activeView]);

    // Active order notification deep link

    const activeLocation = useLocation();

    useEffect(() => {
        const params = new URLSearchParams(
            activeLocation.search
        );

        const sheet = params.get("sheet");
        const orderId = params.get("orderId");

        if (
            !orderId ||
            !["changes", "documents"].includes(sheet)
        ) {
            return;
        }

        const target = orders.find(item =>
            Number(item.id) === Number(orderId)
        );

        if (!target || !user?.id) return;

        setActiveView(
            Number(target.creatorId) === Number(user.id)
                ? "created"
                : "performing"
        );

        setRegularOrderSheet({
            orderId: target.id,
            type: sheet,
        });

        params.delete("sheet");

        navigate({
            pathname: activeLocation.pathname,
            search: params.toString(),
        }, {
            replace: true,
        });

    }, [
        orders,
        user?.id,
        activeLocation.pathname,
        activeLocation.search,
        navigate,
    ]);

    const [error, setError] = useState(null);

    // модалка картинок обычных заказов
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [currentImageIndex, setCurrentImageIndex] = useState(0);
    const [currentImages, setCurrentImages] = useState([]);

    // инфо о пользователях (для обычных заказов)
    const [creatorsInfo, setCreatorsInfo] = useState({});
    const [executorsInfo, setExecutorsInfo] = useState({});

    //споры
    const [isDisputeModalOpen, setIsDisputeModalOpen] = useState(false);
    const [selectedOrderForDispute, setSelectedOrderForDispute] = useState(null);


    const [disputeDescription, setDisputeDescription] = useState("");
    const [disputeEvidenceFiles, setDisputeEvidenceFiles] = useState([]);
    const [disputeLoading, setDisputeLoading] = useState(false);
    const [orderDisputes, setOrderDisputes] = useState({});

    const [disputeDetails, setDisputeDetails] =
        useState(null);


    const [selectedDisputeOrderType, setSelectedDisputeOrderType] =
        useState("regular");

    // “удаленные” обычные заказы
    const [removedOrders] = useState(() => {
        const saved = localStorage.getItem("removedOrders");
        return saved ? JSON.parse(saved) : [];
    });

    const [
        completionModalOrder,
        setCompletionModalOrder,
    ] = useState(null);

    const [
        completionSubmitting,
        setCompletionSubmitting,
    ] = useState(false);

    const [completionQuality, setCompletionQuality] = useState("");
    const [completionRemarks, setCompletionRemarks] = useState("");
    const [completionCashStatus, setCompletionCashStatus] = useState("");
    const [completionCashAmount, setCompletionCashAmount] = useState("");

    const [correctionOrder, setCorrectionOrder] = useState(null);
    const [correctionComment, setCorrectionComment] = useState("");
    const [correctionDecision, setCorrectionDecision] = useState("");
    const [correctionSubmitting, setCorrectionSubmitting] =
        useState(false);

    const [
        completionSigningDocument,
        setCompletionSigningDocument,
    ] = useState(null);

    const [signingAct, setSigningAct] = useState(null);

    const [completionElectronic, setCompletionElectronic] =
        useState(false);

    const [completionDocumentLoading, setCompletionDocumentLoading] =
        useState(false);

    const [completionDocumentError, setCompletionDocumentError] =
        useState("");

    useEffect(() => {
        const orderId = completionModalOrder?.id;

        setCompletionElectronic(false);
        setCompletionDocumentError("");

        if (!orderId) {
            setCompletionDocumentLoading(false);
            return;
        }

        let cancelled = false;

        setCompletionDocumentLoading(true);

        axiosInstance.get(
            `/contracts/orders/${orderId}/documents`
        ).then(response => {
            if (cancelled) return;

            const assignment = response.data?.assignment;

            setCompletionElectronic(Boolean(
                assignment?.status === "fully_signed" &&
                assignment?.fullySignedAt &&
                assignment?.documentHash
            ));
        }).catch(() => {
            if (!cancelled) {
                setCompletionDocumentError(
                    "Не удалось проверить документы. " +
                    "Доступно завершение без подписи."
                );
            }
        }).finally(() => {
            if (!cancelled) {
                setCompletionDocumentLoading(false);
            }
        });

        return () => {
            cancelled = true;
        };
    }, [completionModalOrder?.id]);


    const [photoUploading, setPhotoUploading] = useState({});
    const [startingWork, setStartingWork] = useState({});

    // непрочитанные сообщения (обычные заказы)
    const [unreadOrders, setUnreadOrders] = useState({});

    // сохраняем removedOrders
    useEffect(() => {
        localStorage.setItem("removedOrders", JSON.stringify(removedOrders));
    }, [removedOrders]);

    const token = useMemo(() => localStorage.getItem("authToken"), []);

    // --- helpers ---
    const disputeIsCreator =
        Number(selectedOrderForDispute?.creatorId) ===
        Number(user?.id);

    const normalizePhoneForTel = (rawPhone) => {
        let digits = String(rawPhone || "").replace(/\D/g, "");

        if (!digits) return null;

        // 8 978 003-29-78 -> 79780032978
        if (digits.length === 11 && digits.startsWith("8")) {
            digits = `7${digits.slice(1)}`;
        }

        // 9780032978 -> 79780032978
        if (digits.length === 10) {
            digits = `7${digits}`;
        }

        // Российский номер должен быть 11 цифр и начинаться с 7
        if (digits.length === 11 && digits.startsWith("7")) {
            return `+${digits}`;
        }

        return null;
    };

    const callPhone = (rawPhone) => {
        const phoneForTel = normalizePhoneForTel(rawPhone);

        if (!phoneForTel) {
            alert("Некорректный номер телефона");
            return;
        }

        const link = document.createElement("a");

        link.href =
            `tel:${encodeURIComponent(phoneForTel)}`;

        document.body.appendChild(link);

        try {
            link.click();
        } finally {
            link.remove();
        }
    };

    const buildCompletionPayload = ({ order, orderType }) => {
        if (!order) return null;

        if (orderType === "express") {
            return {
                orderId: order.id,
                orderType: "express",
                title: `Экспресс-заказ №${order.id} выполнен.`,
                amount: Number(order.totalPrice || 0),
                startedAt: order.startedAt || null,
                completedAt: order.completedAt || null,
                creatorId: order.creatorId,
                executorId: order.executorId,
            };
        }

        return {
            orderId: order.id,
            orderType: "regular",
            title:
                `Заказ №${order.id} выполнен.`,

            amount:
                getDisplayedPriceKopecks(order) == null
                    ? null
                    : getDisplayedPriceKopecks(order) / 100,

            startedAt:
                order.workStartedAt ||
                null,

            /*
             * Для длительности используем
             * фактическое окончание работы.
             *
             * completedAt — только запасной вариант
             * для старых заказов.
             */
            completedAt:
                order.workEndedAt ||
                order.completedAt ||
                null,

            creatorId:
            order.creatorId,

            executorId:
            order.executorId,
        };
    };

    const openDisputeModal = (
        order,
        orderType = "regular"
    ) => {
        if (!order?.id) return;

        setSelectedOrderForDispute(order);
        setSelectedDisputeOrderType(orderType);

        setDisputeDescription("");
        setDisputeEvidenceFiles([]);

        setIsDisputeModalOpen(true);
    };

    const closeDisputeModal = () => {
        setIsDisputeModalOpen(false);

        setSelectedOrderForDispute(null);
        setSelectedDisputeOrderType("regular");

        setDisputeDescription("");
        setDisputeEvidenceFiles([]);

        setDisputeLoading(false);
    };

    const fetchOrderDispute = async (
        orderId,
        orderType = "regular"
    ) => {
        try {
            const t =
                localStorage.getItem("authToken");

            if (!t) {
                return null;
            }

            const res = await axios.get(
                `${apiUrl}/api/disputes/order/${orderType}/${orderId}`,
                {
                    headers: {
                        Authorization: `Bearer ${t}`,
                    },
                }
            );

            const dispute =
                res.data?.dispute || null;

            if (!dispute) {
                return null;
            }

            const disputeKey =
                `${orderType}:${orderId}`;

            setOrderDisputes((prev) => ({
                ...prev,
                [disputeKey]: dispute,
            }));

            return dispute;

        } catch (e) {
            if (e?.response?.status !== 404) {
                console.error(
                    `Ошибка получения спора ${orderType} #${orderId}:`,
                    e
                );
            }

            return null;
        }
    };

    const submitDispute = async () => {
        try {
            const t = localStorage.getItem("authToken");

            if (!t) {
                alert("Вы не авторизованы");
                navigate("/login");
                return;
            }

            if (!selectedOrderForDispute?.id) {
                alert("Заказ не выбран");
                return;
            }

            const complaint =
                disputeDescription.trim();

            if (!complaint) {
                alert("Расскажите, что случилось");
                return;
            }

            setDisputeLoading(true);

            const formData = new FormData();

            formData.append("orderId", String(selectedOrderForDispute.id));
            formData.append("orderType", selectedDisputeOrderType);
            formData.append("reasonCode", "other");
            formData.append(
                "reason",
                Array.from(complaint).slice(0, 255).join("")
            );
            formData.append("description", complaint);

            disputeEvidenceFiles.forEach((file) => {
                formData.append("evidence", file);
            });

            const res = await axios.post(
                `${apiUrl}/api/disputes/open`,
                formData,
                {
                    headers: {
                        Authorization: `Bearer ${t}`,
                    },
                    timeout: 120000,
                }
            );

            if (res.data?.dispute) {
                const disputeKey =
                    `${selectedDisputeOrderType}:${selectedOrderForDispute.id}`;

                setOrderDisputes((prev) => ({
                    ...prev,
                    [disputeKey]: res.data.dispute,
                }));
            }

            alert("Обращение успешно отправлено");
            closeDisputeModal();
        } catch (e) {
            console.error("Ошибка открытия спора:", e);

            alert(
                e?.response?.data?.message ||
                "Не удалось отправить обращение"
            );
        } finally {
            setDisputeLoading(false);
        }
    };

    const getPaymentLabel = (type) => {
        switch (type) {
            case "guarantee":
                return "Гарантия";
            case "cash":
                return "Наличные";
            case "installment":
            case "installments":
                return "Рассрочка";
            default:
                return "Неизвестно";
        }
    };

    const normalizePhotoArray = (value) => {
        if (Array.isArray(value)) {
            return value.filter(Boolean);
        }

        if (typeof value === "string") {
            try {
                const parsed = JSON.parse(value);
                return Array.isArray(parsed) ? parsed.filter(Boolean) : [];
            } catch {
                return [];
            }
        }

        return [];
    };

    const openModal = (images, startIndex = 0) => {
        const normalizedImages = normalizePhotoArray(images);

        if (normalizedImages.length === 0) {
            return;
        }

        const safeIndex =
            startIndex >= 0 && startIndex < normalizedImages.length
                ? startIndex
                : 0;

        setCurrentImages(normalizedImages);
        setCurrentImageIndex(safeIndex);
        setIsModalOpen(true);
    };

    const closeModal = () => {
        setIsModalOpen(false);
        setCurrentImageIndex(0);
        setCurrentImages([]);
    };

    const nextImage = () => {
        if (!currentImages.length) return;
        setCurrentImageIndex((prev) => (prev + 1) % currentImages.length);
    };

    const prevImage = () => {
        if (!currentImages.length) return;
        setCurrentImageIndex((prev) => (prev - 1 + currentImages.length) % currentImages.length);
    };

    const handleRouteClick = async (order, target = "auto") => {
        try {
            await openOrderRoute(order, {
                orderType: "regular",
                target,
                confirmText:
                    target === "A"
                        ? "Открыть маршрут до точки А?"
                        : target === "B"
                            ? "Открыть маршрут до точки Б?"
                            : "Открыть маршрут в Яндекс.Навигаторе?",
            });
        } catch (error) {
            console.error(
                "Ошибка открытия маршрута обычного заказа:",
                error
            );

            alert("Не удалось открыть маршрут");
        }
    };

    const getUserPhone = async (userIdToGet) => {
        try {
            const t = localStorage.getItem("authToken");
            const res = await axios.get(`${apiUrl}/api/auth/user/${userIdToGet}`, {
                headers: { Authorization: `Bearer ${t}` },
            });
            return res.data?.phone;
        } catch (e) {
            console.error("Ошибка при получении телефона:", e);
            return null;
        }
    };

    const uploadOrderPhotos = async (orderId, type, filesLike) => {
        const uploadKey = `${orderId}_${type}`;

        try {
            const t = localStorage.getItem("authToken");

            if (!t) {
                alert("Вы не авторизованы");
                navigate("/login");
                return;
            }

            const files = Array.from(filesLike || []);

            if (files.length === 0) {
                alert("Выберите хотя бы одно фото");
                return;
            }

            setPhotoUploading((prev) => ({
                ...prev,
                [uploadKey]: true,
            }));

            const formData = new FormData();

            files.forEach((file, index) => {

                const fileName =
                    file?.name ||
                    `photo_${Date.now()}_${index}.jpg`;

                formData.append("images", file, fileName);
            });

            const endpoint =
                type === "executorAfter"
                    ? `/orders/${orderId}/executor-after-photos`
                    : null;

            if (!endpoint) {
                alert("Неизвестный тип загрузки");
                return;
            }

            const response = await axios.post(
                `${apiUrl}/api${endpoint}`,
                formData,
                {
                    headers: {
                        Authorization: `Bearer ${t}`,
                    },
                    timeout: 120000,
                }
            );


            if (!response.data?.success) {
                throw new Error("Сервер не сохранил фотографии");
            }

            await fetchActiveOrders();

            alert(
                files.length === 1
                    ? "Фотография успешно загружена"
                    : `Фотографии успешно загружены: ${files.length}`
            );
        } catch (e) {
            console.error("Ошибка загрузки фото:", {
                message: e?.message,
                status: e?.response?.status,
                data: e?.response?.data,
            });

            alert(
                e?.response?.data?.message ||
                e?.message ||
                "Ошибка при загрузке фото"
            );
        } finally {
            setPhotoUploading((prev) => ({
                ...prev,
                [uploadKey]: false,
            }));
        }
    };

    const startWork = async (orderId) => {
        try {
            const t = localStorage.getItem("authToken");
            if (!t) {
                alert("Вы не авторизованы");
                navigate("/login");
                return;
            }

            setStartingWork((prev) => ({ ...prev, [orderId]: true }));

            await axiosInstance.post(`/orders/${orderId}/start-work`, {}, {
                headers: { Authorization: `Bearer ${t}` },
            });

            await fetchActiveOrders();
            alert(
                "Работа начата. Таймер запущен у обеих сторон"
            );
        } catch (e) {
            console.error("Ошибка начала работы:", e);
            alert(e.response?.data?.message || "Ошибка при начале работы");
        } finally {
            setStartingWork((prev) => ({ ...prev, [orderId]: false }));
        }
    };

    const renderPhotoList = (photosValue = []) => {
        const photos = normalizePhotoArray(photosValue);

        if (photos.length === 0) {
            return <p className="photo-empty">Фото пока нет</p>;
        }

        return (
            <div className="protocol-photo-grid">
                {photos.map((photo, index) => (
                    <button
                        type="button"
                        key={`${photo}-${index}`}
                        className="protocol-photo-button"
                        onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            openModal(photos, index);
                        }}
                        aria-label={`Открыть фотографию ${index + 1}`}
                    >
                        <img
                            src={`${apiUrl}${photo}`}
                            alt={`Фото протокола ${index + 1}`}
                            className="protocol-photo"
                        />
                    </button>
                ))}
            </div>
        );
    };

    const openCompletionModal = (order) => {
        if (!order?.id) return;

        const isCreator =
            Number(order.creatorId) === Number(user?.id);

        let completed = order.completedBy;

        if (typeof completed === "string") {
            try {
                completed = JSON.parse(completed);
            } catch {
                completed = [];
            }
        }

        const completedIds = Array.isArray(completed)
            ? completed.map(Number)
            : [];

        if (
            isCreator &&
            !completedIds.includes(Number(order.executorId))
        ) {
            alert(
                "Дождитесь подтверждения выполнения работы исполнителем."
            );

            return;
        }

        setCompletionQuality("");
        setCompletionRemarks("");
        setCompletionCashStatus("");
        setCompletionCashAmount("");
        setCompletionModalOrder(order);
    };

    const freezeCompletionPrice = async () => {
        const order = completionModalOrder;

        if (
            completionSubmitting ||
            !order?.id ||
            !hasHourlyAgreement(order)
        ) {
            return;
        }

        if (
            Number(order.executorId) !==
            Number(user?.id)
        ) {
            return;
        }

        setCompletionSubmitting(true);

        try {
            const response = await axiosInstance.post(
                `/orders/${order.id}/hourly-settlement/freeze`
            );

            const result = response.data;

            if (
                !result?.success ||
                Number(result.orderId) !== Number(order.id) ||
                !result.workEndedAt ||
                !result.hourlySettlement ||
                !Number.isSafeInteger(
                    result.settledPriceKopecks
                ) ||
                result.settledPriceKopecks <= 0 ||
                result.hourlySettlement.payablePriceKopecks !==
                    result.settledPriceKopecks
            ) {
                throw new Error(
                    "Сервер не подтвердил окончательную стоимость"
                );
            }

            const frozenFields = {
                workStartedAt:
                    result.workStartedAt,

                workEndedAt:
                    result.workEndedAt,

                workEndedBy:
                    Number(user.id),

                hourlySettlement:
                    result.hourlySettlement,

                settledPriceKopecks:
                    result.settledPriceKopecks,
            };

            setCompletionModalOrder(previous =>
                Number(previous?.id) === Number(order.id)
                    ? {
                        ...previous,
                        ...frozenFields,
                    }
                    : previous
            );

            setOrders(previous =>
                previous.map(item =>
                    Number(item.id) === Number(order.id)
                        ? {
                            ...item,
                            ...frozenFields,
                        }
                        : item
                )
            );

            setCompletionCashStatus("");
            setCompletionCashAmount("");

        } catch (error) {
            alert(
                error.response?.data?.message ||
                error.message ||
                "Не удалось зафиксировать стоимость"
            );

        } finally {
            setCompletionSubmitting(false);
        }
    };


    const completeOrderRequest =
        async (withSignature = false) => {
            const order =
                completionModalOrder;

            if (!order?.id) {
                return;
            }

            const orderId = order.id;

            try {
                const t =
                    localStorage.getItem(
                        "authToken"
                    );

                if (!t) {
                    alert(
                        "Вы не авторизованы"
                    );

                    navigate("/login");
                    return;
                }

                setCompletionSubmitting(true);


                const isCreator =
                    Number(order.creatorId) === Number(user?.id);

                const isCash = order.paymentType === "cash";

                const completion = {
                    workConfirmed: true,
                    qualityDecision: isCreator
                        ? completionQuality
                        : null,
                    remarks: isCreator &&
                    completionQuality === "remarks"
                        ? completionRemarks.trim()
                        : null,
                    payoutAuthorized: false,
                    cashStatus: isCash
                        ? completionCashStatus
                        : null,
                    cashAmountKopecks: null,
                };

                if (hasHourlyAgreement(order)) {
                    if (!hasFrozenHourlySettlement(order)) {
                        throw new Error(
                            "Сначала зафиксируйте окончательную стоимость"
                        );
                    }

                    completion.acceptedPriceKopecks =
                        order.settledPriceKopecks;
                }

                if (
                    isCreator &&
                    !["accepted", "remarks"].includes(completionQuality)
                ) {
                    throw new Error("Укажите результат приёмки");
                }

                if (
                    isCreator &&
                    completionQuality === "remarks" &&
                    completionRemarks.trim().length < 10
                ) {
                    throw new Error("Опишите замечания: минимум 10 символов");
                }

                if (
                    isCash &&
                    !["full", "partial", "none"].includes(completionCashStatus)
                ) {
                    throw new Error("Укажите состояние оплаты");
                }

                if (
                    isCash &&
                    completionCashStatus === "partial"
                ) {
                    const amount = completionCashAmount
                        .trim()
                        .replace(",", ".");

                    if (!/^\d+(?:\.\d{1,2})?$/.test(amount)) {
                        throw new Error("Укажите сумму с точностью до копеек");
                    }

                    completion.cashAmountKopecks =
                        Math.round(Number(amount) * 100);

                    if (
                        hasHourlyAgreement(order) &&
                        (
                            !Number.isSafeInteger(
                                completion.cashAmountKopecks
                            ) ||
                            completion.cashAmountKopecks <= 0 ||
                            completion.cashAmountKopecks >=
                                order.settledPriceKopecks
                        )
                    ) {
                        throw new Error(
                            "Частичная оплата должна быть больше нуля " +
                            "и меньше окончательной стоимости"
                        );
                    }
                }


                if (withSignature === true) {
                    const response = await axiosInstance.post(
                        `/orders/${orderId}/completion-confirmation`,
                        { completion }
                    );

                    setCompletionSigningDocument(
                        response.data.document
                    );

                    setCompletionModalOrder(null);
                    return;
                }

                const res =
                    await axiosInstance.post(
                        `/orders/complete/${orderId}`,
                        { completion },
                        {
                            headers: {
                                Authorization:
                                    `Bearer ${t}`,
                            },
                        }
                    );

                const updatedOrder =
                    res.data;

                setCompletionModalOrder(null);

                setOrders((previous) =>
                    previous.map((item) =>
                        Number(item.id) ===
                        Number(orderId)
                            ? updatedOrder
                            : item
                    )
                );

                await fetchActiveOrders();

                if (updatedOrder?.status === "completed") {
                    if (
                        withSignature === true &&
                        updatedOrder.completionAct
                    ) {
                        setSigningAct(updatedOrder.completionAct);
                    } else if (updatedOrder.documentPending) {
                        alert(
                            "Заказ завершён, но формирование PDF " +
                            "потребует повторного запроса."
                        );
                    } else {
                        openCompletionSuccessModal(
                            buildCompletionPayload({
                                order: updatedOrder,
                                orderType: "regular",
                            })
                        );
                    }
                } else if (
                    updatedOrder?.completionPhase === "needs_correction"
                ) {
                    alert(
                        "Обе стороны отметили завершение работы, " +
                        "но заказчик указал замечания. " +
                        "Заказ остаётся в работе до их устранения."
                    );
                } else {
                    alert(
                        "Ваше подтверждение сохранено. " +
                        "Ожидаем вторую сторону."
                    );
                }


            } catch (error) {
                console.error(error);

                alert(
                    error.response?.data?.message ||
                    error.message ||
                    "Ошибка при завершении заказа"
                );
            } finally {
                setCompletionSubmitting(false);
            }
        };


    const openCorrectionModal = (order, mode) => {
        setCorrectionOrder({ order, mode });
        setCorrectionComment("");
        setCorrectionDecision("");
    };

    const submitCorrectionModal = async () => {
        if (!correctionOrder || correctionSubmitting) return;

        const { order, mode } = correctionOrder;

        try {
            setCorrectionSubmitting(true);

            let response;

            if (mode === "submit") {
                response = await axiosInstance.post(
                    `/orders/${order.id}/corrections/submit`,
                    {
                        comment: correctionComment.trim(),
                    }
                );
            } else {
                response = await axiosInstance.post(
                    `/orders/${order.id}/corrections/review`,
                    {
                        decision: correctionDecision,
                        comment: correctionComment.trim(),
                    }
                );
            }

            setCorrectionOrder(null);

            await fetchActiveOrders();

            if (response.data?.documentPending) {
                alert(
                    "Работы приняты, но PDF пока не сформирован. " +
                    "Повторите формирование документа."
                );
            } else if (response.data?.completionPhase === "completed") {
                openCompletionSuccessModal(
                    buildCompletionPayload({
                        order: response.data,
                        orderType: "regular",
                    })
                );
            } else {
                alert(
                    mode === "submit"
                        ? "Исправления переданы заказчику."
                        : "Ваше решение по исправлениям сохранено."
                );
            }
        } catch (error) {
            alert(
                error.response?.data?.message ||
                error.message ||
                "Не удалось сохранить решение"
            );
        } finally {
            setCorrectionSubmitting(false);
        }
    };


    const remindCompleteOrder = async (orderId) => {
        try {
            const t = localStorage.getItem("authToken");

            if (!t) {
                alert("Вы не авторизованы");
                navigate("/login");
                return;
            }

            await axiosInstance.post(
                `/orders/${orderId}/remind-complete`,
                {},
                {
                    headers: {
                        Authorization: `Bearer ${t}`,
                    },
                }
            );

            alert("Напоминание отправлено");
        } catch (e) {
            console.error("Ошибка отправки напоминания:", e);
            alert(e.response?.data?.message || "Не удалось отправить напоминание");
        }
    };

    const handleOpenChat = (orderId, orderType = "regular") => {

        setUnreadOrders((prev) => {
            const updated = { ...prev };
            delete updated[`${orderType}_${orderId}`];
            return updated;
        });

        navigate(`/messages/${orderType}/${orderId}`);
    };

    // --- fetchers ---
    const fetchExpressOrders = async () => {
        try {
            const token = localStorage.getItem("authToken");
            if (!token) return;

            const r = await axios.get(`${apiUrl}/api/express/express-orders/me`, {
                headers: { Authorization: `Bearer ${token}` },
                params: { mode: "active" },
            });

            if (!r.data?.success) {

                console.error("express/me not success:", r.data);
                return;
            }

            setExpressOrders(Array.isArray(r.data.orders) ? r.data.orders : []);
            setExpressOrdersLoaded(true);
        } catch (e) {
            console.error("Ошибка при загрузке express orders:", e?.response?.data || e.message);
        }
    };





    const fetchActiveOrders = async () => {
        try {
            const t = localStorage.getItem("authToken");
            if (!t) return;

            const response = await axios.get(`${apiUrl}/api/orders/active-orders`, {
                headers: { Authorization: `Bearer ${t}` },
            });

            if (!Array.isArray(response.data?.orders)) {
                console.error("❌ Ошибка: `orders` не массив!", response.data);
                return;
            }

            const serverOrders = response.data.orders;

            // creators
            const creatorIds = [...new Set(serverOrders.map((o) => o.creatorId).filter(Boolean))];
            const creatorsData = {};
            if (creatorIds.length > 0) {
                const creatorResults = await Promise.allSettled(
                    creatorIds.map((id) => axiosInstance.get(`/auth/${id}`).then((res) => ({ id, data: res.data })))
                );
                creatorResults.forEach((r) => {
                    if (r.status === "fulfilled" && r.value) creatorsData[r.value.id] = r.value.data;
                });
            }
            setCreatorsInfo(creatorsData);

            // executors
            const executorIds = [...new Set(serverOrders.map((o) => o.executorId).filter(Boolean))];
            const executorsData = {};
            if (executorIds.length > 0) {
                const executorResults = await Promise.allSettled(
                    executorIds.map((id) => axiosInstance.get(`/auth/user/${id}`).then((res) => ({ id, data: res.data })))
                );
                executorResults.forEach((r) => {
                    if (r.status === "fulfilled" && r.value) executorsData[r.value.id] = r.value.data;
                });
            }
            setExecutorsInfo(executorsData);

            // removed filter
            const filteredOrders = serverOrders.filter((o) => {
                const isExecutor = Number(o.executorId) === Number(user.id);
                const isCreator = Number(o.creatorId) === Number(user.id);

                const performingKey = `${user.id}_performing_${o.id}`;
                const createdKey = `${user.id}_created_${o.id}`;

                if (isExecutor && removedOrders.includes(performingKey)) {
                    return false;
                }

                if (isCreator && removedOrders.includes(createdKey)) {
                    return false;
                }

                return true;
            });

            setOrders(filteredOrders);
            setRegularOrdersLoaded(true);


            // подгрузим данные по спорам
            const disputeEntries =
                await Promise.allSettled(
                    filteredOrders.map(
                        async (order) => {
                            try {
                                const res =
                                    await axios.get(
                                        `${apiUrl}/api/disputes/order/regular/${order.id}`,
                                        {
                                            headers: {
                                                Authorization:
                                                    `Bearer ${t}`,
                                            },
                                        }
                                    );

                                const dispute =
                                    res.data?.dispute ||
                                    null;

                                if (!dispute) {
                                    return null;
                                }

                                return {
                                    disputeKey:
                                        `regular:${order.id}`,
                                    dispute,
                                };

                            } catch (e) {
                                console.error(
                                    `Ошибка загрузки спора для заказа ${order.id}:`,
                                    e
                                );

                                return null;
                            }
                        }
                    )
                );

            const disputesMap = {};

            disputeEntries.forEach(
                (entry) => {
                    if (
                        entry.status === "fulfilled" &&
                        entry.value?.disputeKey &&
                        entry.value?.dispute
                    ) {
                        disputesMap[
                            entry.value.disputeKey
                            ] =
                            entry.value.dispute;
                    }
                }
            );

            setOrderDisputes((prev) => ({
                ...prev,
                ...disputesMap,
            }));

            // unread counts
            const notifs = Array.isArray(response.data?.notifications) ? response.data.notifications : [];
            const counts = {};
            notifs.forEach((n) => {
                if (n.type === "new_message" && n.userId === user?.id && !n.isRead) {
                    const orderId = n.orderId;
                    counts[orderId] = (counts[orderId] || 0) + 1;
                }
            });
            setUnreadOrders(counts);

            setError(null);
        } catch (err) {
            console.error("Ошибка при загрузке активных заказов:", err);
            setError("Не удалось загрузить заказы.");
        }
    };

    // --- main effect ---
    useEffect(() => {
        if (!token) {
            alert("Вы не авторизованы! Пожалуйста, войдите в систему.");
            navigate("/login");
            return;
        }

        if (!user?.id) return;

        connectSocket(user.id);

        const reloadAll = async () => {
            await Promise.allSettled([
                fetchActiveOrders(),
                fetchExpressOrders(),
            ]);
        };

        const patchExpressOrderFromPayload = (payload) => {
            if (!payload?.orderId || payload.orderType !== "express") return;

            setExpressOrders((prev) =>
                prev.map((item) =>
                    Number(item.id) === Number(payload.orderId)
                        ? {
                            ...item,
                            status: payload.status ?? item.status,
                            executorId: payload.executorId ?? item.executorId,
                            creatorId: payload.creatorId ?? item.creatorId,
                            type: payload.type ?? payload.expressType ?? item.type,
                            updatedAt: new Date().toISOString(),
                        }
                        : item
                )
            );
        };

        const onAnyOrderUpdate = (payload) => {
            patchExpressOrderFromPayload(payload);
            reloadAll();
        };

        const onConnect = () => {
            socket.emit("register", user.id);
            socket.emit("subscribeToNotifications", user.id);
            reloadAll();
        };

        socket.on("connect", onConnect);
        socket.on("reconnect", onConnect);

        socket.on("activeOrdersUpdated", onAnyOrderUpdate);
        socket.on("new_notification", onAnyOrderUpdate);

        socket.on("expressOrdersUpdated", onAnyOrderUpdate);
        socket.on("expressOrderAccepted", onAnyOrderUpdate);
        socket.on("expressOrderStatusChanged", onAnyOrderUpdate);
        socket.on("expressStatusChanged", onAnyOrderUpdate);
        socket.on("expressOrderCompleted", onAnyOrderUpdate);
        socket.on(
            "expressReservationsUpdated",
            onAnyOrderUpdate
        );

        const handleLocalExpressUpdate = () => {
            onAnyOrderUpdate();
        };

        window.addEventListener(
            "cargocamp:express-orders-updated",
            handleLocalExpressUpdate
        );
        socket.on("expressOrderCompletedForExecutor", onAnyOrderUpdate);
        socket.on("expressOrderCancelled", onAnyOrderUpdate);

        reloadAll();

        return () => {
            socket.off("connect", onConnect);
            socket.off("reconnect", onConnect);

            socket.off("activeOrdersUpdated", onAnyOrderUpdate);
            socket.off("new_notification", onAnyOrderUpdate);

            socket.off("expressOrdersUpdated", onAnyOrderUpdate);
            socket.off("expressOrderAccepted", onAnyOrderUpdate);
            socket.off("expressOrderStatusChanged", onAnyOrderUpdate);
            socket.off("expressStatusChanged", onAnyOrderUpdate);
            socket.off("expressOrderCompleted", onAnyOrderUpdate);
            socket.off(
                "expressReservationsUpdated",
                onAnyOrderUpdate
            );

            window.removeEventListener(
                "cargocamp:express-orders-updated",
                handleLocalExpressUpdate
            );
            socket.off("expressOrderCompletedForExecutor", onAnyOrderUpdate);
            socket.off("expressOrderCancelled", onAnyOrderUpdate);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [navigate, user?.id, token]);

    // --- pull to refresh ---
    useEffect(() => {
        const onPullToRefresh = async (e) => {
            try {
                await Promise.allSettled([
                    fetchActiveOrders(),
                    fetchExpressOrders(),
                ]);
            } finally {
                e.detail?.done?.();
            }
        };

        window.addEventListener("appPullToRefresh", onPullToRefresh);

        return () => {
            window.removeEventListener("appPullToRefresh", onPullToRefresh);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [user?.id, removedOrders]);

    const currentUserId = Number(user?.id);

    const performingOrders = orders.filter(
        (order) =>
            Number(order.executorId) === currentUserId
    );

    const createdOrders = orders.filter(
        (order) =>
            Number(order.creatorId) === currentUserId
    );

// Экспресс-заказы, которые выполняет текущий пользователь
    const performingExpressOrders = expressOrders.filter((order) => {
        const isExecutor =
            Number(order.executorId) === currentUserId

        const hasExecutor =
            Number(order.executorId) > 0;

        const isActive =
            !["created", "completed", "cancelled"].includes(order.status);

        const isVisible =
            !order.creatorHidden && !order.adminDeleted;

        return isExecutor && hasExecutor && isActive && isVisible;
    });

// Экспресс-заказы клиента, которые уже выполняются
    const createdExpressOrders = expressOrders.filter((order) => {
        const isCreator =
            Number(order.creatorId) === currentUserId

        const hasExecutor =
            Number(order.executorId) > 0;

        const isActive =
            !["created", "completed", "cancelled"].includes(order.status);

        const isVisible =
            !order.creatorHidden && !order.adminDeleted;

        return isCreator && hasExecutor && isActive && isVisible;
    });

    const hasPerformingOrders =
        performingOrders.length > 0 ||
        performingExpressOrders.length > 0;

    useEffect(() => {
        if (
            autoViewSelected ||
            !regularOrdersLoaded ||
            !expressOrdersLoaded
        ) {
            return;
        }

        const params = new URLSearchParams(
            activeLocation.search
        );

        const requestedView = params.get("view");

        // Прямые переходы и уведомления имеют приоритет.
        if (
            requestedView === "created" ||
            requestedView === "performing" ||
            params.has("orderId") ||
            params.has("sheet")
        ) {
            setAutoViewSelected(true);
            return;
        }

        setActiveView(
            hasPerformingOrders
                ? "performing"
                : "created"
        );

        setAutoViewSelected(true);

    }, [
        autoViewSelected,
        regularOrdersLoaded,
        expressOrdersLoaded,
        hasPerformingOrders,
        activeLocation.search,
    ]);

    const targetOrderId = new URLSearchParams(window.location.search).get("orderId");

    const sortTargetOrderFirst = (list) => {
        return [...list].sort((a, b) => {
            if (a.status !== b.status) {
                if (a.status === "active") return -1;
                if (b.status === "active") return 1;
            }

            if (targetOrderId) {
                if (String(a.id) === String(targetOrderId)) return -1;
                if (String(b.id) === String(targetOrderId)) return 1;
            }

            return 0;
        });
    };

    const visibleRegularOrders =
        activeView === "performing"
            ? sortTargetOrderFirst(performingOrders)
            : sortTargetOrderFirst(createdOrders);

    const {
        error: assignmentsError,
        refresh: refreshAssignments,
    } = useVerifiedAssignments(
        visibleRegularOrders.filter(
            (order) => order.status === "active"
        )
    );

    const visibleExpressOrders =
        activeView === "performing"
            ? [...performingExpressOrders].sort(
                (a, b) => {
                    const aReserved =
                        a.status === "reserved";

                    const bReserved =
                        b.status === "reserved";

                    return (
                        Number(aReserved) -
                        Number(bReserved)
                    );
                }
            )
            : createdExpressOrders;

    const hasAnyVisible =
        visibleRegularOrders.length > 0 || visibleExpressOrders.length > 0;

    const hasAny = hasAnyVisible;

    /*
     * Все React Hooks уже вызваны.
     * Теперь можно выполнять ранний return.
     */
    if (!user?.id) {
        return <p>Загрузка...</p>;
    }

    if (error) {
        return (
            <div className="error-message">
                {error}
            </div>
        );
    }

    return (
        <div className={`active-orders cc-active-modern active-orders--${platform}`}>
            <div className="pageContainer">
                <div className="active-orders-page">
                    <div className="active-orders-container">
                        <div className="contentWrapper">

                            {assignmentsError && (
                                <div
                                    className="cc-verified-contracts-alert"
                                    role="alert"
                                >
        <span>
            Не удалось проверить наличие
            подтверждённых договоров.
        </span>

                                    <button
                                        type="button"
                                        onClick={refreshAssignments}
                                    >
                                        Повторить
                                    </button>
                                </div>
                            )}



<div className="active-orders-topbar">
                                <div className="active-orders-switch">
                                    <button
                                        className={`active-switch-btn ${activeView === "performing" ? "active" : ""}`}
                                        aria-pressed={activeView === "performing"}
                                        onClick={() => {
                                            setAutoViewSelected(true);
                                            setActiveView("performing");
                                        }}
                                    >
                                        Я выполняю
                                    </button>

                                    <button
                                        className={`active-switch-btn ${activeView === "created" ? "active" : ""}`}
                                        aria-pressed={activeView === "created"}
                                        onClick={() => {
                                            setAutoViewSelected(true);
                                            setActiveView("created");
                                        }}
                                    >
                                        Мои заказы выполняют
                                    </button>
                                </div>
                            </div>

                            <div className="cc-active-orders-scroll">
{hasAny ? (
                                <ul className="orders-list">
                                    {/* обычные активные заказы */}
                                    {visibleRegularOrders
                                        .filter((order) => order.status === "active")
                                        .map((order) => {
                                            const completedBy = Array.isArray(order.completedBy)
                                            ? order.completedBy.map((id) => Number(id)).filter(Number.isFinite)
                                            : [];

                                        const isCompletedByUser = completedBy.includes(Number(user.id));

                                        const isWaitingForOther =
                                            order.status !== "completed" &&
                                            completedBy.length === 1 &&
                                            isCompletedByUser;

                                        const isWaitingForMe =
                                            order.status !== "completed" &&
                                            completedBy.length === 1 &&
                                            !isCompletedByUser;

                                        const isExecutor = Number(order.executorId) === Number(user.id);
                                        const isCreator = Number(order.creatorId) === Number(user.id);

                                        const awaitingExecutorCompletion =
                                            isCreator &&
                                            !completedBy.includes(
                                                Number(order.executorId)
                                            ) &&
                                            !isCompletedByUser;

                                        const disputeKey =
                                            `regular:${order.id}`;

                                        const dispute =
                                            orderDisputes[disputeKey];

                                        const hourly =
                                            isHourlyOrder(order);

                                        const workEndedAt =
                                            getWorkEndTime(order);



                                            return (
                                                <li key={order.id} className="order-card cc-active-regular-card cc-active-sheet-card">
<div className="order-header">
                                                    <div className="order-top">
                                                        <div className="order-title-wrap">
                                                            <div className="order-title">
                                                                <div className="cc-active-order-heading">
<strong>Заказ №{order.id}</strong>

    <span className="cc-active-heading-dot">·</span>

    <span className="cc-active-counterparty">

        {isCreator
            ? "Исполнитель: "
            : "Заказчик: "}

        {(
            isCreator
                ? executorsInfo[order.executorId]?.username
                : creatorsInfo[order.creatorId]?.username
        ) || "—"}

    </span>
</div>
       <small className="cc-active-order-status">
           В работе
       </small>
                                                            </div>



                                                            {awaitingExecutorCompletion && (
                                                                <div className="cc-completion-awaiting-executor">
                                                                    <strong>
                                                                        Ожидается завершение работы
                                                                    </strong>

                                                                    <span>
                                                                        Приёмка станет доступна после подтверждения исполнителем.
                                                                    </span>
                                                                </div>
                                                            )}

                                                            {isWaitingForOther && (
                                                                <div className="completion-waiting-box">
                                                                    <strong>Вы подтвердили завершение.</strong>
                                                                    <span>
            Заказ завершится полностью, когда вторая сторона тоже подтвердит выполнение.
        </span>
                                                                </div>
                                                            )}

                                                            {isWaitingForMe && (
                                                                <div className="completion-waiting-box completion-waiting-box-warning">
                                                                    <strong>Вторая сторона уже подтвердила завершение.</strong>
                                                                    <span>
            {isCreator
                ? "Проверьте выполненную работу и подтвердите приёмку."
                : "Подтвердите выполнение работы."}
        </span>
                                                                </div>
                                                            )}

                                                        </div>


                                                    </div>



                                                    {hourly && order.workStartedAt && (
                                                        <OrderWorkTimer
                                                            startedAt={
                                                                order.workStartedAt
                                                            }
                                                            endedAt={workEndedAt}
                                                        />
                                                    )}

                                                    <div className={
                                                        "active-buttons" +
                                                        (
                                                            isExecutor &&
                                                            getOrderCardRoute(order)?.destination
                                                                ? " cc-active-two-address-actions"
                                                                : ""
                                                        )
                                                    }>
                                                        <button
                                                            className="call-button"
                                                            onClick={async (e) => {
                                                                e.stopPropagation();
                                                                const phone = isCreator
                                                                    ? await getUserPhone(order.executorId)
                                                                    : await getUserPhone(order.creatorId);
                                                                if (!phone) return alert("Телефон не найден");
                                                                callPhone(phone);
                                                            }}
                                                        >
                                                            <FaPhone aria-hidden="true" />
        <span>Позвонить</span>
                                                        </button>

                                                        <button
                                                            className="message-button"
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                handleOpenChat(order.id, "regular");
                                                            }}
                                                        >
                                                            <span className="message-button-content"><FaComments aria-hidden="true" />
        <span>Сообщение</span></span>

                                                            {typeof unreadOrders[order.id] === "number" && unreadOrders[order.id] > 0 && (
                                                                <span className="notification-badge-ios">
                                  {unreadOrders[order.id] > 99 ? "99+" : unreadOrders[order.id]}
                                </span>
                                                            )}
                                                        </button>

                                                        {isExecutor && (
                                                            getOrderCardRoute(order)?.destination ? (
                                                                <>
                                                                    <button
                                                                        type="button"
                                                                        className="route-button cc-route-pickup"
                                                                        aria-label="Маршрут к точке А"
                                                                        disabled={!getOrderCoordinates(order, {
                                                                            orderType: "regular",
                                                                            target: "A",
                                                                        })}
                                                                        onClick={event => {
                                                                            event.stopPropagation();
                                                                            handleRouteClick(order, "A");
                                                                        }}
                                                                    >
                                                                        <FaRoute aria-hidden="true" />
                                                                        <span>Маршрут к А</span>
                                                                    </button>

                                                                    <button
                                                                        type="button"
                                                                        className="route-button cc-route-destination"
                                                                        aria-label="Маршрут к точке Б"
                                                                        disabled={!getOrderCoordinates(order, {
                                                                            orderType: "regular",
                                                                            target: "B",
                                                                        })}
                                                                        onClick={event => {
                                                                            event.stopPropagation();
                                                                            handleRouteClick(order, "B");
                                                                        }}
                                                                    >
                                                                        <FaRoute aria-hidden="true" />
                                                                        <span>Маршрут к Б</span>
                                                                    </button>
                                                                </>
                                                            ) : (
                                                                <button
                                                                    type="button"
                                                                    className="route-button"
                                                                    onClick={event => {
                                                                        event.stopPropagation();
                                                                        handleRouteClick(order);
                                                                    }}
                                                                >
                                                                    <FaRoute aria-hidden="true" />
                                                                    <span>Маршрут</span>
                                                                </button>
                                                            )
                                                        )}

                                                        <button
        type="button"
        className={`dispute-button cc-dispute-state-${
            dispute?.status || "none"
        }`}
        onClick={async (event) => {
            event.stopPropagation();

            const currentDispute =
                await fetchOrderDispute(
                    order.id,
                    "regular"
                );

            if (currentDispute || dispute) {
                setDisputeDetails({
                    order,
                    dispute: currentDispute || dispute,
                });
            } else {
                openDisputeModal(order, "regular");
            }
        }}
    >
        {isFinishedDispute(dispute) ? (
            <FaCheck aria-hidden="true" />
        ) : (
            <FaExclamationTriangle aria-hidden="true" />
        )}

        <span>
            {getDisputeStatusLabel(dispute)}
        </span>
    </button>

                                                        {isWaitingForOther ? (
                                                            <>
                                                                <button
                                                                    className="waiting-complete-button"
                                                                    disabled
                                                                    title="Ожидаем подтверждение второй стороны"
                                                                >
                                                                    <FaCheck aria-hidden="true" />
        <span>Ждём подтверждения</span>
                                                                </button>

                                                                <button
                                                                    className="remind-complete-button"
                                                                    onClick={(e) => {
                                                                        e.stopPropagation();
                                                                        remindCompleteOrder(order.id);
                                                                    }}
                                                                >
                                                                    Напомнить
                                                                </button>
                                                            </>



                                                        ) : order.completionPhase === "needs_correction" ? (
                                                            isExecutor ? (
                                                                <button
                                                                    type="button"
                                                                    className="complete-button"
                                                                    onClick={(event) => {
                                                                        event.stopPropagation();
                                                                        openCorrectionModal(order, "submit");
                                                                    }}
                                                                >
                                                                    Исправления выполнены
                                                                </button>
                                                            ) : (
                                                                <span className="completion-stage-note">
            Ожидаем исправления от исполнителя
        </span>
                                                            )
                                                        ) : order.completionPhase === "awaiting_review" ? (
                                                            isCreator ? (
                                                                <button
                                                                    type="button"
                                                                    className="complete-button"
                                                                    onClick={(event) => {
                                                                        event.stopPropagation();
                                                                        openCorrectionModal(order, "review");
                                                                    }}
                                                                >
                                                                    Проверить исправления
                                                                </button>
                                                            ) : (
                                                                <span className="completion-stage-note">
            Ожидаем решения заказчика
        </span>
                                                            )
                                                        ) : !order.workStartedAt && isExecutor ? (

                                                            <button
                                                                className="start-main-button"
                                                                onClick={(event) => {
                                                                    event.stopPropagation();

                                                                    const message = hourly
                                                                        ? "Начать отсчёт рабочего времени? Таймер запустится у обеих сторон."
                                                                        : "Отметить работу как начатую?";

                                                                    setActiveConfirmation({
        title: "Начать работу?",
        message,
        button: "Начать работу",
        action: () => startWork(order.id),
    });
                                                                }}
                                                                disabled={
                                                                    startingWork[order.id]
                                                                }
                                                            >
                                                                <FaPlay aria-hidden="true" />
        <span>
            {startingWork[order.id]
                ? "Запуск..."
                : "Начать работу"}
        </span>
                                                            </button>
                                                        ) : (order.workStartedAt || !hourly) ? (
                                                            <button
                                                                className="complete-button"
                                                                onClick={(event) => {
                                                                    event.stopPropagation();
                                                                    openCompletionModal(order);
                                                                }}
                                                            >
                                                                <FaCheck aria-hidden="true" />
        <span>
            {isWaitingForMe
                ? "Подтвердить завершение"
                : "Завершить"}
        </span>
                                                            </button>
                                                        ) : null}
                                                    </div>
                                                </div>

                                                {/* details */}

    <div className="cc-active-sheet-actions">

        <button
            type="button"
            className="cc-active-sheet-action"
            onClick={() =>
                setRegularOrderSheet({
                    orderId: order.id,
                    type: "details",
                })
            }
        >
            <ClipboardList size={20} />

            <span>Детали и стоимость</span>

            <ChevronRight size={17} />
        </button>



        <button
            type="button"
            className="cc-active-sheet-action"
            onClick={() =>
                setRegularOrderSheet({
                    orderId: order.id,
                    type: "changes",
                })
            }
        >
            <FilePenLine size={20} />

            <span>Изменение условий заказа</span>

            {renderOrderNotificationBadge(
                order.id,
                "changes"
            )}

            <ChevronRight size={17} />
        </button>


<button
                type="button"
                className="cc-active-sheet-action"
                onClick={() =>
                    setRegularOrderSheet({
                        orderId: order.id,
                        type: "documents",
                    })
                }
            >
                <FileText size={20} />

                <span>Договоры и документы</span>

            {renderOrderNotificationBadge(
                order.id,
                "documents"
            )}

                <ChevronRight size={17} />
            </button>
</div>

    <OrderWorkPhotos
                                                            order={order}
                                                            userId={user.id}
                                                            uploading={photoUploading}
                                                            onUpload={uploadOrderPhotos}
                                                            renderPhotos={renderPhotoList}
                                                        />


    <BottomSheet
        open={
            regularOrderSheet?.orderId === order.id
        }
        onClose={() => setRegularOrderSheet(null)}
        title={
            regularOrderSheet?.type === "documents"
                ? "Договоры и документы"
                : regularOrderSheet?.type === "changes"
                    ? "Изменение условий заказа"
                    : "Детали и стоимость"
        }
        fullHeight
        nativeKeyboardLayout
        className="cc-active-order-detail-sheet"
    >

        <div className="cc-active-sheet-content">

            {regularOrderSheet?.type === "details" && (
                <div className="order-details cc-active-sheet-details">

                    {Array.isArray(order.images) && order.images.length > 0 && (
                                                            <div className="image-stack-container">
                                                                <div
                                                                    className="image-stack"
                                                                    onClick={(e) => {
                                                                        e.stopPropagation();
                                                                        openModal(order.images);
                                                                    }}
                                                                >
                                                                    {order.images.map((image, index) => (
                                                                        <img
                                                                            key={index}
                                                                            src={`${apiUrl}${image}`}
                                                                            alt={`Order pic ${index + 1}`}
                                                                            className="order-image"
                                                                            style={{ transform: `translateX(${index * 10}px)` }}
                                                                        />
                                                                    ))}
                                                                </div>
                                                            </div>
                                                        )}


    <div className="cc-active-task-address">

        <small>Адрес выполнения</small>

        <strong>
            {compactExpressAddress(order.address)
                || "Адрес не указан"}
        </strong>

    </div>

    {hasDescription(order.description) && (
        <div className="cc-active-task-description">

            <small>Задача</small>

            <div>
                {order.description.trim()}
            </div>

        </div>
    )}


    <div className="cc-active-agreed-price">

        <div>
            <small>Стоимость работы</small>

            <span>
                {getPaymentLabel(order.paymentType)}
            </span>
        </div>

        <strong>
            {formatOrderDisplayPrice(order)}
        </strong>

    </div>

<OrderServiceDetails
                                                            order={order}
                                                        />

                </div>
            )}

            {regularOrderSheet?.type === "documents" && (
                <div className="cc-active-sheet-documents">
                    <ActiveOrderDocuments
                        order={order}
                        onChanged={refreshAssignments}
                        onViewed={(contractId) => {
                            const ids = getSectionItems(
                                order.id,
                                "documents"
                            )
                                .filter(item => {
                                    let data = item.data || {};

                                    if (typeof data === "string") {
                                        try {
                                            data = JSON.parse(data);
                                        } catch {
                                            return false;
                                        }
                                    }

                                    return String(data?.contractId) ===
                                        String(contractId);
                                })
                                .map(item =>
                                    item.id ??
                                    item.notificationId ??
                                    item.data?.notificationId
                                )
                                .filter(Boolean);

                            markOrderNotificationsRead(
                                order.id,
                                "documents",
                                ids
                            );
                        }}
                    />


                </div>
            )}

            {regularOrderSheet?.type === "changes" && (
                <div className="cc-active-sheet-changes">

                    <OrderChangePanel
    order={order}
    userId={user.id}
    onViewed={() =>
        markOrderNotificationsRead(
            order.id,
            "changes"
        )
    }
    onOpenDocuments={() =>
        setRegularOrderSheet({
            orderId: order.id,
            type: "documents",
        })
    }
/>

                </div>
            )}

        </div>

    </BottomSheet>

</li>
                                            );
                                        })}

                                    {/* Забронированные обычные заказы */}
                                    {visibleRegularOrders
                                        .filter((order) => order.status === "reserved")
                                        .map((order) => (
                                            <RegularReservedOrderCard
                                                key={`reserved-${order.id}`}
                                                order={order}
                                                isBusy={order.reservationSourceCompleted !== true}
                                                isExecutor={
                                                    Number(order.executorId) === Number(user.id)
                                                }
                                                onOpenChat={(orderId) =>
                                                    handleOpenChat(orderId, "regular")
                                                }

                                                onActivate={() => setActiveConfirmation({
    title: "Активировать заказ?",
    message: `Активировать заказ №${order.id}?\n\n` +
                                                        "После активации заказ станет выполняемым. " +
                                                        "Будет применена обычная комиссия CargoCamp.",
    button: "Активировать заказ",
    danger: false,
    action: async () => {
        try {
                                                        await axiosInstance.post(
                                                            `/orders/${order.id}/activate-reservation`,
                                                            {}
                                                        );

                                                        await fetchActiveOrders();

                                                        alert("Заказ успешно активирован!");
                                                    } catch (error) {
                                                        alert(
                                                            error.response?.data?.message ||
                                                            "Не удалось активировать заказ"
                                                        );
                                                    }
    },
})}

                                                onCancel={() => setActiveConfirmation({
    title: "Отменить бронирование?",
    message: `Отменить бронирование заказа №${order.id}?`,
    button: "Отменить бронь",
    danger: true,
    action: async () => {
        try {
                                                        await axiosInstance.post(
                                                            `/orders/${order.id}/cancel-reservation`,
                                                            {}
                                                        );

                                                        await fetchActiveOrders();
                                                    } catch (error) {
                                                        alert(
                                                            error.response?.data?.message ||
                                                            "Не удалось отменить бронирование"
                                                        );
                                                    }
    },
})}
                                            />
                                        ))}

                                    {/* express активные заказы */}
                                    {visibleExpressOrders.map((eo) => (
                                        eo.status === "reserved" ? (
                                            <ExpressReservedOrderCard
                                                key={`express-reserved-${eo.id}`}
                                                order={eo}
                                                userId={user.id}
                                                onUpdated={() => {
                                                    window.dispatchEvent(
                                                        new Event(
                                                            "cargocamp:express-orders-updated"
                                                        )
                                                    );
                                                }}
                                            />
                                        ) : (
                                            <ExpressOrderCard

                                            key={`express-${eo.id}-${eo.status}-${eo.updatedAt || eo.completedAt || ""}`}
                                            order={eo}
                                            userId={user.id}
                                            onOrderUpdated={(updatedOrder) => {
                                                if (!updatedOrder?.id) return;

                                                setExpressOrders((prev) => {
                                                    const exists = prev.some(
                                                        (item) => Number(item.id) === Number(updatedOrder.id)
                                                    );

                                                    if (!exists) {
                                                        return [updatedOrder, ...prev];
                                                    }

                                                    return prev.map((item) =>
                                                        Number(item.id) === Number(updatedOrder.id)
                                                            ? {
                                                                ...item,
                                                                ...updatedOrder,
                                                                status: updatedOrder.status ?? item.status,
                                                                executorId: updatedOrder.executorId ?? item.executorId,
                                                                creatorId: updatedOrder.creatorId ?? item.creatorId,
                                                                updatedAt: updatedOrder.updatedAt || new Date().toISOString(),
                                                            }
                                                            : item
                                                    );
                                                });
                                            }}
                                            onReload={async () => {
                                                const r = await axiosInstance.get(`/express/express-orders/me`, {
                                                    params: { mode: "active" },
                                                });

                                                if (r.data?.success) {
                                                    setExpressOrders(Array.isArray(r.data.orders) ? r.data.orders : []);
                                                }

                                                return r;
                                            }}
                                            onCompletedSuccessfully={(completedOrder) => {
                                                openCompletionSuccessModal(
                                                    buildCompletionPayload({
                                                        order: completedOrder,
                                                        orderType: "express",
                                                    })
                                                );
                                            }}
                                            onOpenChat={(orderId) => handleOpenChat(orderId, "express")}
                                            onOpenDispute={(order) =>

                                                openDisputeModal(order, "express")

                                            }
                                            onCallRecipient={(order) => callPhone(order.recipientPhone)}
                                            onCallUser={async (order) => {
                                                const phone = Number(order.creatorId) === Number(user.id)
                                                    ? await getUserPhone(order.executorId)
                                                    : await getUserPhone(order.creatorId);

                                                if (!phone) {
                                                    alert("Телефон не найден");
                                                    return;
                                                }

                                                callPhone(phone);
                                            }}
                                        />
                                        )
                                    ))}
                                </ul>
                            ) : (
                                <p className="no-orders">Нет активных заказов.</p>
                            )}
</div>
                        </div>
                    </div>

                    <BottomSheet
                        open={Boolean(disputeDetails)}
                        onClose={() => setDisputeDetails(null)}
                        title={getDisputeStatusLabel(
                            disputeDetails?.dispute
                        )}
                        className="cc-active-dispute-details-sheet"
                    >
                        {disputeDetails && (
                            <div className="cc-dispute-details-content">
                                <strong>
                                    Заказ №{disputeDetails.order.id}
                                </strong>

                                {disputeDetails.dispute.reason && (
                                    <div>
                                        <small>Причина</small>
                                        <p>{disputeDetails.dispute.reason}</p>
                                    </div>
                                )}

                                {disputeDetails.dispute.description && (
                                    <div>
                                        <small>Описание</small>
                                        <p>{disputeDetails.dispute.description}</p>
                                    </div>
                                )}

                                {disputeDetails.dispute.resolution && (
                                    <div className="cc-dispute-resolution">
                                        <small>Решение администрации</small>
                                        <p>{disputeDetails.dispute.resolution}</p>
                                    </div>
                                )}

                                {isFinishedDispute(
                                    disputeDetails.dispute
                                ) && (
                                    <Button
                                        fullWidth
                                        onClick={() => {
                                            const order =
                                                disputeDetails.order;

                                            setDisputeDetails(null);
                                            openDisputeModal(order, "regular");
                                        }}
                                    >
                                        Открыть новый спор
                                    </Button>
                                )}
                            </div>
                        )}
                    </BottomSheet>

                    <BottomSheet
                        open={isDisputeModalOpen}
                        busy={disputeLoading}
                        fullHeight
                        nativeKeyboardLayout
                        closeOnBackdrop={false}
                        onClose={closeDisputeModal}
                        title={
                            selectedDisputeOrderType === "express"
                                ? disputeIsCreator
                                    ? "Проблема с экспресс-заказом"
                                    : "Проблема при выполнении заказа"
                                : "Открыть спор"
                        }
                        className="cc-active-dispute-sheet"
                        footer={
                            <button
                                type="button"
                                className="dispute-submit-button cc-dispute-submit"
                                onClick={submitDispute}
                                disabled={
                                    disputeLoading ||
                                    !disputeDescription.trim()
                                }
                            >
                                {disputeLoading
                                    ? "Отправляем..."
                                    : selectedDisputeOrderType === "express"
                                        ? "Сообщить о проблеме"
                                        : "Открыть спор"}
                            </button>
                        }
                    >

                        <div className="cc-dispute-form">

                            {selectedOrderForDispute && (
                                <div className="cc-dispute-order-number">
                                    {selectedDisputeOrderType === "express"
                                        ? "Экспресс-заказ"
                                        : "Заказ"}
                                    {" "}№{selectedOrderForDispute.id}
                                </div>
                            )}

                            <textarea
                                id="dispute-description"
                                className="cc-dispute-message"
                                aria-label="Что случилось?"
                                placeholder="Что случилось? Расскажите, чем вы недовольны..."
                                value={disputeDescription}
                                onChange={event =>
                                    setDisputeDescription(
                                        event.target.value
                                    )
                                }
                                disabled={disputeLoading}
                                rows={7}
                            />

                            <DisputeEvidenceInput
                                files={disputeEvidenceFiles}
                                onChange={setDisputeEvidenceFiles}
                                disabled={disputeLoading}
                                compact
                            />

                        </div>

                    </BottomSheet>

                    <BottomSheet
                        open={Boolean(completionModalOrder)}
                        busy={completionSubmitting}
                        fullHeight
                        closeOnBackdrop={false}
                        onClose={() => {
                            if (completionSubmitting) {
                                return;
                            }

                            setCompletionModalOrder(null);
                        }}
                        title={
                            Number(completionModalOrder?.creatorId) === Number(user?.id)
                                ? "Приёмка работы"
                                : "Завершение работы"
                        }
                        className="cc-active-completion-sheet"
                        footer={completionModalOrder && (() => {

                            const isCreator =
                                Number(completionModalOrder.creatorId) ===
                                Number(user?.id);

                            const agreedHourly =
                                hasHourlyAgreement(completionModalOrder);

                            const frozenHourly =
                                hasFrozenHourlySettlement(
                                    completionModalOrder
                                );

                            const needsHourlyFreeze =
                                agreedHourly &&
                                !frozenHourly &&
                                !isCreator;

                            return (
<div className="cc-completion-actions">

                                        <Button
                                            fullWidth
                                            loading={completionSubmitting}
                                            disabled={
                                                completionSubmitting ||
                                                completionDocumentLoading ||
                                                (agreedHourly && !frozenHourly &&
                                                    (
                                                        isCreator ||
                                                        !completionModalOrder.workStartedAt
                                                    )) ||
                                                (!needsHourlyFreeze && isCreator &&
                                                    !completionQuality) ||
                                                (isCreator &&
                                                    completionQuality === "remarks" &&
                                                    completionRemarks.trim().length < 10) ||
                                                (!needsHourlyFreeze &&
                                                    completionModalOrder.paymentType === "cash" &&
                                                    !completionCashStatus) ||
                                                (!needsHourlyFreeze &&
                                                    completionCashStatus === "partial" &&
                                                    !completionCashAmount.trim())
                                            }
                                            onClick={() => {
                                                if (needsHourlyFreeze) {
                                                    return freezeCompletionPrice();
                                                }

                                                return completeOrderRequest(
                                                    completionElectronic &&
                                                    (
                                                        !isCreator ||
                                                        completionQuality === "accepted"
                                                    )
                                                );
                                            }}
                                        >
                                            {needsHourlyFreeze
                                                ? "Завершить работу"
                                                : isCreator
                                                    ? completionQuality === "remarks"
                                                        ? "Отправить замечания"
                                                        : completionElectronic
                                                            ? "Подписать и принять"
                                                            : "Принять и завершить"
                                                    : completionElectronic
                                                        ? "Подписать и завершить"
                                                        : "Завершить работу"}
                                        </Button>

                                        {completionElectronic &&
                                            !needsHourlyFreeze &&
                                            (
                                                !isCreator ||
                                                completionQuality === "accepted"
                                            ) && (
                                            <Button
                                                fullWidth
                                                variant="secondary"
                                                disabled={
                                                    completionSubmitting ||
                                                    (completionModalOrder.paymentType === "cash" &&
                                                        !completionCashStatus) ||
                                                    (completionCashStatus === "partial" &&
                                                        !completionCashAmount.trim())
                                                }
                                                onClick={() =>
                                                    completeOrderRequest(false)
                                                }
                                            >
                                                Завершить без подписи
                                            </Button>
                                        )}



                                    </div>
                            );
                        })()}


                    >

                        {completionModalOrder && (() => {
                            const isCreator =
                                Number(completionModalOrder.creatorId) ===
                                Number(user?.id);

                            const agreedHourly =
                                hasHourlyAgreement(completionModalOrder);

                            const frozenHourly =
                                hasFrozenHourlySettlement(
                                    completionModalOrder
                                );

                            const needsHourlyFreeze =
                                agreedHourly &&
                                !frozenHourly &&
                                !isCreator;

                            const savedPriceKopecks =
                                getDisplayedPriceKopecks(
                                    completionModalOrder
                                );

                            const agreedPrice =
                                Number.isFinite(savedPriceKopecks) &&
                                savedPriceKopecks > 0
                                    ? savedPriceKopecks / 100
                                    : 0;

                            const hourly =
                                isHourlyOrder(
                                    completionModalOrder
                                );

                            const endTime =
                                getWorkEndTime(
                                    completionModalOrder
                                ) || new Date().toISOString();

                            const durationMs =
                                getWorkDurationMs(
                                    completionModalOrder
                                        .workStartedAt,
                                    endTime
                                );

                            const details =
                                parseServiceDetails(
                                    completionModalOrder
                                        .serviceDetails
                                );

                            const firstHourPrice =
                                Number(
                                    details
                                        ?.pricingFirstHourPrice
                                );

                            const nextHourPrice =
                                Number(
                                    details
                                        ?.pricingNextHourPrice
                                );

                            const minimumHours =
                                Number(
                                    details
                                        ?.pricingMinimumHours
                                );

                            const hourlyPriceCalculation =
                                hourly &&
                                completionModalOrder.workStartedAt
                                    ? calculateHourlyCompletionPrice({
                                        durationMs,
                                        firstHourPrice,
                                        nextHourPrice,

                                        minimumHours:
                                            Number.isFinite(
                                                minimumHours
                                            ) &&
                                            minimumHours > 0
                                                ? minimumHours
                                                : 1,
                                    })
                                    : null;

                            return (
                                <div className="completion-work-modal__content">


                                    <div className="cc-completion-overview">

                                        <div className="cc-completion-order-number">
                                            Заказ №{completionModalOrder.id}
                                        </div>

                                        <div className="cc-completion-total">

                                            <span>
                                                {frozenHourly
                                                    ? "Окончательная стоимость"
                                                    : "Согласованная стоимость"}
                                            </span>

                                            <strong>
                                                {Number.isFinite(agreedPrice) &&
                                                agreedPrice > 0
                                                    ? agreedPrice.toLocaleString("ru-RU") + " ₽"
                                                    : "Не определена"}
                                            </strong>

                                        </div>

                                        <p>
                                            {needsHourlyFreeze
                                                ? "Завершите работу, чтобы сервер зафиксировал время и окончательную стоимость."
                                                : frozenHourly
                                                    ? "Стоимость зафиксирована. Укажите состояние оплаты."
                                                    : isCreator
                                                        ? "Проверьте результат работы и укажите состояние оплаты."
                                                        : "Подтвердите выполнение работы и получение оплаты."}
                                        </p>

                                    </div>

                                    {(!agreedHourly || frozenHourly) && (
                                    <div className="completion-confirmation-fields">
                                        {Number(completionModalOrder.creatorId) === Number(user?.id) && (
                                            <fieldset>
                                                <legend>Результат приёмки работ</legend>

                                                <label>
                                                    <input
                                                        type="radio"
                                                        name="completion-quality"
                                                        checked={completionQuality === "accepted"}
                                                        onChange={() => {
                                                            setCompletionQuality("accepted");
                                                        }}
                                                    />
                                                    Принимаю работу без замечаний
                                                </label>

                                                <label>
                                                    <input
                                                        type="radio"
                                                        name="completion-quality"
                                                        checked={completionQuality === "remarks"}
                                                        onChange={() => {
                                                            setCompletionQuality("remarks");
                                                        }}
                                                    />
                                                    Есть замечания к выполненной работе
                                                </label>

                                                {completionQuality === "remarks" && (
                                                    <textarea
                                                        value={completionRemarks}
                                                        onChange={(e) =>
                                                            setCompletionRemarks(e.target.value)
                                                        }
                                                        maxLength={1500}
                                                        rows={3}
                                                        placeholder="Опишите замечания"
                                                    />
                                                )}
                                            </fieldset>
                                        )}

                                        {completionModalOrder.paymentType === "cash" && (
                                            <fieldset>
                                                <legend>
                                                    {Number(completionModalOrder.creatorId) === Number(user?.id)
                                                        ? "Вы оплатили работу?"
                                                        : "Вы получили оплату за работу?"}
                                                </legend>

                                                {[
                                                    ["full", "Да, полностью"],
                                                    ["partial", "Частично"],
                                                    ["none", "Нет"],
                                                ].map(([value, label]) => (
                                                    <label key={value}>
                                                        <input
                                                            type="radio"
                                                            name="completion-cash"
                                                            checked={completionCashStatus === value}
                                                            onChange={() => setCompletionCashStatus(value)}
                                                        />
                                                        {label}
                                                    </label>
                                                ))}

                                                {completionCashStatus === "partial" && (
                                                    <input
                                                        type="text"
                                                        inputMode="decimal"
                                                        placeholder={
                                                            isCreator
                                                                ? "Оплаченная сумма, ₽"
                                                                : "Полученная сумма, ₽"
                                                        }
                                                        value={completionCashAmount}
                                                        onChange={(e) =>
                                                            setCompletionCashAmount(e.target.value)
                                                        }
                                                    />
                                                )}
                                            </fieldset>
                                        )}

                                        {completionModalOrder.paymentType === "guarantee" && (
                                            <div className="completion-guarantee-info">
                                                <strong>Гарантийная оплата</strong>

                                                <p>
                                                    Выплаты через гарантийную сделку временно
                                                    недоступны. Завершение заказа и приёмка
                                                    работ не инициируют списание или перевод денег.
                                                </p>
                                            </div>
                                        )}

                                        {completionModalOrder.paymentType === "installment" && (
                                            <p>
                                                Подтверждение завершения работ не означает
                                                полного погашения рассрочки.
                                            </p>
                                        )}
                                    </div>
                                    )}


                                    {agreedHourly ? (
                                        <div className="completion-work-summary">

                                            {completionModalOrder.workStartedAt && (
                                                <div className="completion-work-summary__row">
                                                    <span>Продолжительность</span>

                                                    <strong>
                                                        {formatWorkDurationText(
                                                            durationMs
                                                        )}
                                                    </strong>
                                                </div>
                                            )}

                                            {frozenHourly ? (
                                                <>
                                                    <div className="completion-work-summary__row">
                                                        <span>Оплачиваемое время</span>

                                                        <strong>
                                                            {completionModalOrder
                                                                .hourlySettlement
                                                                .billedHours} ч
                                                        </strong>
                                                    </div>

                                                    <div className="completion-work-summary__row">
                                                        <span>Базовая стоимость</span>

                                                        <strong>
                                                            {(completionModalOrder
                                                                .hourlySettlement
                                                                .agreedPriceKopecks / 100)
                                                                .toLocaleString("ru-RU")} ₽
                                                        </strong>
                                                    </div>

                                                    <div className="completion-work-summary__row">
                                                        <span>Дополнительное время</span>

                                                        <strong>
                                                            {completionModalOrder
                                                                .hourlySettlement
                                                                .excessHours} ч
                                                        </strong>
                                                    </div>

                                                    <div className="completion-work-summary__row">
                                                        <span>Доплата за время</span>

                                                        <strong>
                                                            {(completionModalOrder
                                                                .hourlySettlement
                                                                .excessPriceKopecks / 100)
                                                                .toLocaleString("ru-RU")} ₽
                                                        </strong>
                                                    </div>

                                                    <div
                                                        className="completion-work-summary__notice"
                                                        role="status"
                                                    >
                                                        Стоимость зафиксирована.
                                                        Время больше не начисляется.
                                                    </div>
                                                </>
                                            ) : (
                                                <div className="completion-work-summary__notice">
                                                    Окончательная стоимость
                                                    будет рассчитана сервером
                                                    при завершении работы.
                                                </div>
                                            )}
                                        </div>
                                    ) : hourly &&
                                    completionModalOrder
                                        .workStartedAt ? (
                                        <div className="completion-work-summary">
                                            <div className="completion-work-summary__row">
                            <span>
                                Работа начата
                            </span>

                                                <strong>
                                                    {new Date(
                                                        completionModalOrder
                                                            .workStartedAt
                                                    ).toLocaleString(
                                                        "ru-RU"
                                                    )}
                                                </strong>
                                            </div>

                                            <div className="completion-work-summary__row completion-work-summary__row--main">
                            <span>
                                Продолжительность
                            </span>

                                                <strong>
                                                    {formatWorkDurationText(
                                                        durationMs
                                                    )}
                                                </strong>
                                            </div>

                                            {Number.isFinite(
                                                firstHourPrice
                                            ) && (
                                                <div className="completion-work-summary__row">
                                <span>
                                    Первый час
                                </span>

                                                    <strong>
                                                        {firstHourPrice
                                                            .toLocaleString(
                                                                "ru-RU"
                                                            )}{" "}
                                                        ₽
                                                    </strong>
                                                </div>
                                            )}

                                            {Number.isFinite(
                                                nextHourPrice
                                            ) && (
                                                <div className="completion-work-summary__row">
                                <span>
                                    Следующий час
                                </span>

                                                    <strong>
                                                        {nextHourPrice
                                                            .toLocaleString(
                                                                "ru-RU"
                                                            )}{" "}
                                                        ₽/ч
                                                    </strong>
                                                </div>
                                            )}

                                            {hourlyPriceCalculation && (
                                                <>
                                                    <div className="completion-work-summary__row">
            <span>
                Оплачиваемое время
            </span>

                                                        <strong>
                                                            {hourlyPriceCalculation
                                                                .billedHours
                                                                .toLocaleString(
                                                                    "ru-RU",
                                                                    {
                                                                        minimumFractionDigits:
                                                                            hourlyPriceCalculation
                                                                                .billedHours %
                                                                            1 ===
                                                                            0
                                                                                ? 0
                                                                                : 1,

                                                                        maximumFractionDigits:
                                                                            1,
                                                                    }
                                                                )}{" "}
                                                            ч
                                                        </strong>
                                                    </div>

                                                    {hourlyPriceCalculation.extraHours >
                                                        0 && (
                                                            <div className="completion-work-summary__row">
                <span>
                    Время после первого часа
                </span>

                                                                <strong>
                                                                    {hourlyPriceCalculation
                                                                        .extraHours
                                                                        .toLocaleString(
                                                                            "ru-RU",
                                                                            {
                                                                                minimumFractionDigits:
                                                                                    hourlyPriceCalculation
                                                                                        .extraHours %
                                                                                    1 ===
                                                                                    0
                                                                                        ? 0
                                                                                        : 1,

                                                                                maximumFractionDigits:
                                                                                    1,
                                                                            }
                                                                        )}{" "}
                                                                    ч ×{" "}
                                                                    {hourlyPriceCalculation
                                                                        .nextHourPrice
                                                                        .toLocaleString(
                                                                            "ru-RU"
                                                                        )}{" "}
                                                                    ₽
                                                                </strong>
                                                            </div>
                                                        )}

                                                    {hourlyPriceCalculation.extraHours >
                                                        0 && (
                                                            <div className="completion-work-summary__row">
                <span>
                    Дополнительное время
                </span>

                                                                <strong>
                                                                    {hourlyPriceCalculation
                                                                        .extraTimePrice
                                                                        .toLocaleString(
                                                                            "ru-RU"
                                                                        )}{" "}
                                                                    ₽
                                                                </strong>
                                                            </div>
                                                        )}

                                                    <div className="completion-work-summary__row completion-work-summary__row--price-total">
            <span>
                Расчётная стоимость по времени
            </span>

                                                        <strong>
                                                            {hourlyPriceCalculation
                                                                .totalPrice
                                                                .toLocaleString(
                                                                    "ru-RU"
                                                                )}{" "}
                                                            ₽
                                                        </strong>
                                                    </div>
                                                </>
                                            )}

                                            <div className="completion-work-summary__notice">
                                                Проверьте фактическое время
                                                и согласуйте итоговую сумму
                                                со второй стороной перед
                                                подтверждением.
                                            </div>
                                        </div>
                                    ) : (
                                        <p className="completion-work-modal__text">
                                            Подтвердите, что работа
                                            выполнена. Заказ полностью
                                            завершится после подтверждения
                                            обеих сторон.
                                        </p>
                                    )}

                                    <div
        className="cc-completion-document-notice"
        role="note"
    >
        <strong>Условия завершения</strong>
        <span>
            Несогласованные изменения стоимости не применяются.
            Неподписанные документы и открытые споры сохраняются.
        </span>
    </div>

    {completionDocumentLoading && (
                                        <div
                                            className="cc-completion-document-notice"
                                            role="status"
                                        >
                                            Проверяем электронные документы…
                                        </div>
                                    )}

                                    {completionDocumentError && (
                                        <div
                                            className="cc-completion-document-notice cc-completion-document-error"
                                            role="alert"
                                        >
                                            <strong>Электронные документы</strong>
                                            <span>{completionDocumentError}</span>
                                        </div>
                                    )}

                                    {completionElectronic &&
                                        !needsHourlyFreeze && (
                                        <div className="cc-completion-document-notice">
                                            {isCreator
                                                ? "Ознакомьтесь с подтверждением приёмки и подпишите его."
                                                : "После вашей подписи заказчик получит запрос на приёмку."}
                                        </div>
                                    )}


                                </div>
                            );
                        })()}
                    </BottomSheet>


                    <BottomSheet
                        open={Boolean(correctionOrder)}
                        busy={correctionSubmitting}
                        closeOnBackdrop={false}
                        onClose={() => {
                            if (!correctionSubmitting) {
                                setCorrectionOrder(null);
                            }
                        }}
                        title={correctionOrder?.mode === "submit"
            ? "Устранение замечаний"
            : "Проверка исправлений"}
                        className="cc-active-completion-sheet"

                    >
                        {correctionOrder && (
                            <div className="completion-work-modal__content">
                                <h2 className="completion-work-modal__title">
                                    {correctionOrder.mode === "submit"
                                        ? "Устранение замечаний"
                                        : "Проверка исправлений"}
                                </h2>

                                <p>
                                    Заказ №{correctionOrder.order.id}
                                </p>

                                {correctionOrder.order.completionRemarks && (
                                    <div className="completion-remarks-box">
                                        <strong>Замечания заказчика</strong>
                                        <p>
                                            {correctionOrder.order.completionRemarks}
                                        </p>
                                    </div>
                                )}

                                {correctionOrder.mode === "review" && (
                                    <fieldset className="completion-correction-choices">
                                        <legend>Ваше решение</legend>

                                        <label>
                                            <input
                                                type="radio"
                                                name="correction-review"
                                                checked={correctionDecision === "accepted"}
                                                onChange={() =>
                                                    setCorrectionDecision("accepted")
                                                }
                                            />
                                            Исправления приняты, замечаний больше нет
                                        </label>

                                        <label>
                                            <input
                                                type="radio"
                                                name="correction-review"
                                                checked={correctionDecision === "rejected"}
                                                onChange={() =>
                                                    setCorrectionDecision("rejected")
                                                }
                                            />
                                            Остались недостатки
                                        </label>
                                    </fieldset>
                                )}

                                <textarea
                                    rows={4}
                                    maxLength={1500}
                                    value={correctionComment}
                                    onChange={(event) =>
                                        setCorrectionComment(event.target.value)
                                    }
                                    placeholder={
                                        correctionOrder.mode === "submit"
                                            ? "Расскажите, что исправлено"
                                            : correctionDecision === "rejected"
                                                ? "Какие замечания остались?"
                                                : "Комментарий (необязательно)"
                                    }
                                />

                                <div className="completion-work-modal__actions">
                                    <button
                                        type="button"
                                        className="completion-work-modal__cancel"
                                        disabled={correctionSubmitting}
                                        onClick={() => setCorrectionOrder(null)}
                                    >
                                        Отмена
                                    </button>

                                    <button
                                        type="button"
                                        className="completion-work-modal__submit"
                                        disabled={
                                            correctionSubmitting ||
                                            (
                                                correctionOrder.mode === "review" &&
                                                !correctionDecision
                                            ) ||
                                            (
                                                (
                                                    correctionOrder.mode === "submit" ||
                                                    correctionDecision === "rejected"
                                                ) &&
                                                correctionComment.trim().length < 10
                                            )
                                        }
                                        onClick={submitCorrectionModal}
                                    >
                                        {correctionSubmitting
                                            ? "Сохраняем..."
                                            : "Подтвердить"}
                                    </button>
                                </div>
                            </div>
                        )}
                    </BottomSheet>



                    <BottomSheet
                        open={Boolean(completionSigningDocument)}
                        fullHeight
                        title="Электронное подтверждение"
                        onClose={() =>
                            setCompletionSigningDocument(null)
                        }
                    >
                        {completionSigningDocument && (
                            <ElectronicDocument
                                key={completionSigningDocument.id}
                                orderId={completionSigningDocument.orderId}
                                document={completionSigningDocument}
                                signingLabel="Подписать и подтвердить"
                                onChanged={async () => {
                                    try {
                                        const response =
                                            await axiosInstance.get(
                                                `/contracts/signing/${completionSigningDocument.id}/status`
                                            );

                                        if (response.data?.mySigned) {
                                            setCompletionSigningDocument(null);
                                            await fetchActiveOrders();
                                        }
                                    } catch {
                                        await fetchActiveOrders();
                                    }
                                }}
                            />
                        )}
                    </BottomSheet>

                    <BottomSheet
                        open={Boolean(signingAct)}
                        fullHeight
                        closeOnBackdrop={false}
                        onClose={() => setSigningAct(null)}
                        title={"Акт завершения заказа"}
                        className="cc-active-completion-sheet"

                    >
                        {signingAct && (
                            <div className="completion-work-modal__content">


                                <h2 className="completion-work-modal__title">
                                    Акт завершения заказа
                                </h2>

                                <p>
                                    {signingAct.documentNumber}
                                </p>

                                <div className="completion-signing-details">
                                    <strong>Документ сформирован</strong>

                                    <p>
                                        Ознакомьтесь с PDF перед подписанием.
                                    </p>

                                    <small>
                                        SHA-256: {signingAct.documentHash}
                                    </small>
                                </div>

                                <button
                                    type="button"
                                    className="completion-work-modal__submit"
                                    onClick={async () => {
                                        try {
                                            await downloadVerifiedContract(
                                                signingAct.id,
                                                signingAct.version,
                                                "act"
                                            );
                                        } catch (error) {
                                            alert(
                                                error.message ||
                                                "Не удалось открыть PDF"
                                            );
                                        }
                                    }}
                                >
                                    Скачать и прочитать акт PDF
                                </button>

                                <SignatureAgreementPanel />

                                <ContractSigningPanel
                                    key={signingAct.id}
                                    assignment={signingAct}
                                    defaultOpened
                                    onSigned={async () => {
                                        setSigningAct(null);
                                        await fetchActiveOrders();
                                    }}
                                />

                                <button
                                    type="button"
                                    className="completion-work-modal__cancel"
                                    onClick={() => setSigningAct(null)}
                                >
                                    Закрыть
                                </button>
                            </div>
                        )}
                    </BottomSheet>



                    <BottomSheet
                        open={Boolean(activeConfirmation)}
                        title={activeConfirmation?.title}
                        busy={confirmationBusy}
                        onClose={() => {
                            if (!confirmationBusy) {
                                setActiveConfirmation(null);
                            }
                        }}
                        className="cc-active-confirmation-sheet"
                        footer={
                            <div className="cc-active-confirmation-actions">
                                <Button
                                    fullWidth
                                    variant={
                                        activeConfirmation?.danger
                                            ? "danger"
                                            : "primary"
                                    }
                                    loading={confirmationBusy}
                                    disabled={!activeConfirmation || confirmationBusy}
                                    onClick={async () => {
                                        if (!activeConfirmation || confirmationBusy) {
                                            return;
                                        }

                                        setConfirmationBusy(true);

                                        try {
                                            await activeConfirmation.action();
                                        } finally {
                                            setConfirmationBusy(false);
                                            setActiveConfirmation(null);
                                        }
                                    }}
                                >
                                    {activeConfirmation?.button}
                                </Button>

                                <Button
                                    fullWidth
                                    variant="secondary"
                                    disabled={confirmationBusy}
                                    onClick={() => setActiveConfirmation(null)}
                                >
                                    Отмена
                                </Button>
                            </div>
                        }
                    >
                        <p className="cc-active-confirmation-message">
                            {activeConfirmation?.message}
                        </p>
                    </BottomSheet>




{/* Images Modal */}
                    <Modal
                        appElement={document.getElementById("root")}
                        isOpen={isModalOpen}
                        onRequestClose={closeModal}
                        contentLabel="Full Image Modal"
                        portalClassName="cc-active-image-portal"
                        className="custom-modal"
                        overlayClassName="custom-modal-overlay cc-active-image-overlay"
                        style={{
                            overlay: {
                                zIndex: 2147483000,
                            },
                        }}
                    >
                        <div className="custom-modal-content">
                            <button onClick={closeModal} aria-label="Закрыть" className="custom-close-button">
                                <X size={20} aria-hidden="true" />
                            </button>

                            {currentImages.length > 0 && (
                                <img
                                    src={`${apiUrl}${currentImages[currentImageIndex]}`}
                                    alt="Full-size view"
                                    className="custom-modal-image"
                                />
                            )}

                            {currentImages.length > 1 && (
                                <div className="custom-image-navigation">

                                    <button
                                        type="button"
                                        onClick={prevImage}
                                        className="custom-nav-button"
                                        aria-label="Предыдущее изображение"
                                    >
                                        <ChevronLeft size={22} aria-hidden="true" />
                                    </button>

                                    <button
                                        type="button"
                                        onClick={nextImage}
                                        className="custom-nav-button"
                                        aria-label="Следующее изображение"
                                    >
                                        <ChevronRight size={22} aria-hidden="true" />
                                    </button>

                                </div>
                            )}
                        </div>
                    </Modal>
                </div>
            </div>
        </div>
    );
};

export default ActiveOrdersPage;
