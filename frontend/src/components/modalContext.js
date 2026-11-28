import { toast } from "react-toastify";
import React, { createContext, useState, useRef, useEffect, useCallback } from "react";
import {
    useNavigate,
    useLocation,
} from "react-router-dom";
import { socket } from "../socketClient";
import axiosInstance from "../utils/axiosInstance";
import "../styles/modalContext.css";
import axios from "axios";
import ReviewModal from "../components/ReviewModal";
import PaymentProviderSelect from "../components/PaymentProviderSelect";
import {
    shouldRemindReview,
    markReminded,
    hasSubmittedReview,
    markReviewSubmitted,
} from "../utils/reviewReminder";
import InAppNotificationBanner
    from "./InAppNotificationBanner";
import {
    downloadVerifiedContract,
} from "../utils/downloadVerifiedContract";
import DebtPaymentSheet from "./DebtPaymentSheet";
import {
    Rocket,
    HardHat,
    Ban,
    Star,
    Hourglass,
    PartyPopper,
    Check,
    X,
} from "lucide-react";

export const ModalContext = createContext(null);

const formatRub = (value) => {
    const n = Number(value || 0);
    return `${n.toLocaleString("ru-RU")} ₽`;
};

const formatDuration = (start, end) => {
    if (!start || !end) return "—";

    const startDate = new Date(start);
    const endDate = new Date(end);

    if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) return "—";

    const diffMs = endDate - startDate;
    if (diffMs <= 0) return "—";

    const totalMin = Math.floor(diffMs / 60000);
    const hours = Math.floor(totalMin / 60);
    const mins = totalMin % 60;

    if (hours > 0 && mins > 0) return `${hours} ч ${mins} мин`;
    if (hours > 0) return `${hours} ч`;
    return `${mins} мин`;
};

// ✅ кто может оставлять отзыв
const canReviewOrder = ({ orderType, userId, creatorId, executorId }) => {
    if (!userId) return false;

    // для экспресс-заказа отзыв первым оставляет заказчик
    if (orderType === "express") {
        return Number(userId) === Number(creatorId);
    }

    // для обычного заказа оставляем текущую логику — участник заказа
    return (
        Number(userId) === Number(creatorId) ||
        Number(userId) === Number(executorId)
    );
};

const ORDER_REQUEST_SHOWN_STORAGE_KEY =
    "shown_order_request_notifications";

const getShownOrderRequestKeys = () => {
    try {
        const raw = localStorage.getItem(
            ORDER_REQUEST_SHOWN_STORAGE_KEY
        );

        const parsed = raw ? JSON.parse(raw) : [];

        return Array.isArray(parsed)
            ? parsed.map(String)
            : [];
    } catch (error) {
        console.warn(
            "Ошибка чтения показанных уведомлений order_request:",
            error
        );

        return [];
    }
};

const getOrderRequestNotificationKey = (notification) => {
    if (!notification) return null;

    const notificationId =
        notification.id ||
        notification.notificationId ||
        notification?.data?.notificationId ||
        notification?.data?.id;

    if (notificationId) {
        return `notification_${notificationId}`;
    }

    const orderId =
        notification.orderId ||
        notification?.data?.orderId;

    const executorId =
        notification.executorId ||
        notification.requesterId ||
        notification?.data?.executorId ||
        notification?.data?.requesterId ||
        "unknown";

    const createdAt =
        notification.createdAt ||
        notification.created_at ||
        notification?.data?.createdAt ||
        notification?.data?.created_at ||
        "unknown";

    if (!orderId) return null;

    return `order_${orderId}_executor_${executorId}_created_${createdAt}`;
};

const wasOrderRequestNotificationShown = (notification) => {
    const key = getOrderRequestNotificationKey(notification);

    if (!key) return false;

    return getShownOrderRequestKeys().includes(key);
};

const markOrderRequestNotificationShown = (notification) => {
    const key = getOrderRequestNotificationKey(notification);

    if (!key) return;

    const shownKeys = getShownOrderRequestKeys();

    if (!shownKeys.includes(key)) {
        shownKeys.push(key);
    }

    try {
        localStorage.setItem(
            ORDER_REQUEST_SHOWN_STORAGE_KEY,
            JSON.stringify(shownKeys.slice(-100))
        );
    } catch (error) {
        console.warn(
            "Ошибка сохранения показанного order_request:",
            error
        );
    }
};

const isNotificationFresh = (
    notification,
    maxAgeMs = 2 * 60 * 1000
) => {
    const rawDate =
        notification?.createdAt ||
        notification?.created_at ||
        notification?.data?.createdAt ||
        notification?.data?.created_at;

    /*
     * Не показываем модалку, если сервер не передал дату.
     * Это защищает от старых уведомлений из общего списка.
     */
    if (!rawDate) return false;

    const timestamp = new Date(rawDate).getTime();

    if (!Number.isFinite(timestamp)) return false;

    const age = Date.now() - timestamp;

    return age >= 0 && age <= maxAgeMs;
};


const getExpressAcceptedModalKey = (orderId) =>
    `express_accepted_modal_shown_${orderId}`;

const getExpressCancelledModalKey = (
    orderId,
    cancelledBy
) =>
    `express_cancelled_modal_shown_${orderId}_${
        cancelledBy || "unknown"
    }`;


export const ModalProvider = ({ children }) => {
    const navigate = useNavigate();
    const location = useLocation();

    const handledDebtReturnRef =
        useRef(null);
    const [setModalData] = useState(null);
    const [userId, setUserId] = useState(null);
    const [notificationData, setNotificationData] = useState(null);
    const [completionNotificationData, setCompletionNotificationData] = useState(null);
    const [expressAcceptedData, setExpressAcceptedData] = useState(null);
    const [expressCancelledData, setExpressCancelledData] = useState(null);

    const [showRatingModal, setShowRatingModal] = useState(false);
    const [selectedOrder, setSelectedOrder] = useState(null);
    const [rating, setRating] = useState(0);
    const [currUser, setCurrUser] = useState(null);
    const [reviewLoading, setReviewLoading] = useState(false);

    const [debtModalData, setDebtModalData] = useState(null);
    const [debtPayLoading, setDebtPayLoading] = useState(false);
    const debtPaymentRequestRef =
        useRef(false);
    const [completionSuccessData, setCompletionSuccessData] = useState(null);

    const [selectedNotificationDebtProvider, setSelectedNotificationDebtProvider] = useState("yookassa");

    const [orderRequestData, setOrderRequestData] = useState(null);

    useEffect(() => {
        if (!userId) {
            return;
        }

        const params =
            new URLSearchParams(
                location.search
            );

        const rawIntentId =
            params.get("debtIntentId");

        if (!rawIntentId) {
            return;
        }

        const intentId =
            Number(rawIntentId);

        if (
            !Number.isSafeInteger(
                intentId
            ) ||
            intentId <= 0
        ) {
            return;
        }

        const returnKey =
            `${userId}:${intentId}:${location.key}`;

        if (
            handledDebtReturnRef.current ===
            returnKey
        ) {
            return;
        }

        handledDebtReturnRef.current =
            returnKey;

        setDebtModalData({
            title:
                "Оплата задолженности",

            amount: 0,

            initialIntentId:
            intentId,

            request: null,

            returnPath:
            location.pathname,
        });

        // Удаляем только параметры оплаты.
        // Остальные параметры страницы сохраняем.

        params.delete("debtIntentId");
        params.delete("debtReturn");
        params.delete("resumeRequest");
        params.delete("provider");

        const query =
            params.toString();

        navigate(
            {
                pathname:
                location.pathname,

                search:
                    query
                        ? `?${query}`
                        : "",

                hash:
                location.hash,
            },
            {
                replace: true,
            }
        );

    }, [
        userId,
        location.key,
        location.pathname,
        location.search,
        location.hash,
        navigate,
    ]);

    useEffect(() => {
        const fetchUserData = async () => {
            try {
                const response = await axiosInstance.get("/auth/profile");
                setCurrUser(response.data);
                setUserId(response.data.id);
            } catch (error) {
                console.log("⛔️ Ошибка поймана:", error);

                if (axios.isAxiosError(error)) {
                    if (error.response?.status === 401) {
                        console.info("ℹ️ Пользователь не авторизован");
                        return;
                    }

                    console.warn(
                        "⚠️ Ответ сервера с ошибкой:",
                        error.response?.status,
                        error.response?.data
                    );
                } else {
                    console.error("❌ Неизвестная ошибка:", error);
                }
            }
        };

        fetchUserData();
    }, []);

    const openExpressAcceptedModal = useCallback((data) => {

        if (!data?.orderId) return;

        const orderId = data.orderId || data?.data?.orderId;
        const creatorId = data.creatorId || data?.data?.creatorId;
        const executorId = data.executorId || data?.data?.executorId;
        const status = data.status || data?.data?.status;
        const expressType =
            data.type ||
            data.expressType ||
            data?.data?.type ||
            data?.data?.expressType;

        if (!orderId) return;
        if (status && status !== "accepted") return;
        if (Number(creatorId) !== Number(userId)) return;

        const shownKey = getExpressAcceptedModalKey(orderId);

        // ✅ защита от повторного открытия при каждом new_notification/status update
        if (localStorage.getItem(shownKey) === "1") {
            return;
        }

        localStorage.setItem(shownKey, "1");

        setExpressAcceptedData({
            title: data.title || "Экспресс-заказ принят",
            description:
                data.message ||
                data.body ||
                `Исполнитель принял ваш экспресс-заказ №${orderId}`,
            orderId,
            creatorId,
            executorId,
            orderType: "express",
            expressType,
            status: "accepted",
        });
    }, [userId]);

    const handleExpressOrderAccepted = useCallback((data)  => {

        if (!data?.orderId) return;

        const creatorId = data.creatorId || data?.data?.creatorId;

        if (Number(creatorId) === Number(userId)) {
            openExpressAcceptedModal(data);
        }
    }, [userId, openExpressAcceptedModal]);

    const handleExpressOrderStatusChanged = (data) => {
        if (!data?.status) return;
    };

    const openReviewFromCompletion = useCallback((
        orderId,
        creatorId,
        executorId,
        orderType = "regular"
    ) => {
        if (!orderId) return;

        // ✅ если отзыв уже отправлен локально — не открываем модалку
        if (hasSubmittedReview(orderId, orderType)) {
            toast.info("Вы уже оставили отзыв по этому заказу");
            return;
        }

        setSelectedOrder({
            id: orderId,
            creatorId,
            executorId,
            orderType,
            isExpress: orderType === "express",
        });

        setCompletionNotificationData(null);
        setCompletionSuccessData(null);

        setRating(0);
        setShowRatingModal(true);
    }, []);

    const openReviewFromPushPayload = useCallback( (payload) => {
        if (!payload?.orderId) return false;

        const orderId = payload.orderId;
        const orderType = payload.orderType || "regular";

        // ВАЖНО:
        // При клике по пушу НЕ используем shouldRemindReview.
        // shouldRemindReview может заблокировать открытие на 24 часа,
        // если напоминание уже показывалось.
        // Но если пользователь сам нажал пуш — модалку надо открыть.
        if (hasSubmittedReview(orderId, orderType)) {
            toast.info("Вы уже оставили отзыв по этому заказу");
            return false;
        }

        const creatorId = payload.creatorId;
        const executorId = payload.executorId;

        if (!creatorId || !executorId) {
            console.warn("review push payload without creatorId/executorId:", payload);
            return false;
        }

        openReviewFromCompletion(
            orderId,
            creatorId,
            executorId,
            orderType
        );

        markReminded(orderId, orderType);

        return true;
    }, [openReviewFromCompletion]);

    useEffect(() => {
        if (!userId) return;

        const openPendingReview = () => {
            const raw = localStorage.getItem("pendingReviewFromPush");
            if (!raw) return;

            try {
                const payload = JSON.parse(raw);

                const opened = openReviewFromPushPayload(payload);

                // Удаляем только если реально открыли модалку
                // или если отзыв уже был отправлен.
                // Иначе не теряем payload раньше времени.
                if (opened || hasSubmittedReview(payload?.orderId, payload?.orderType || "regular")) {
                    localStorage.removeItem("pendingReviewFromPush");
                }
            } catch (e) {
                console.error("openReviewFromPush error:", e);
                localStorage.removeItem("pendingReviewFromPush");
            }
        };

        window.addEventListener("openReviewFromPush", openPendingReview);

        // на случай холодного запуска приложения по пушу
        setTimeout(openPendingReview, 500);

        return () => {
            window.removeEventListener("openReviewFromPush", openPendingReview);
        };

    }, [userId, openReviewFromPushPayload]);


    const openCompletionSuccessModal = (payload) => {
        setCompletionSuccessData(payload);
    };

    const closeCompletionSuccessModal = () => {
        setCompletionSuccessData(null);
    };

    const handleExpressAcceptedClose = () => {
        setExpressAcceptedData(null);
    };

    const openExpressCancelledModal = useCallback((data) => {
        const orderId = data?.orderId || data?.id || data?.data?.orderId;
        if (!orderId) return;

        const orderType = data?.orderType || data?.data?.orderType;
        if (orderType !== "express") return;

        const status = data?.status || data?.data?.status;
        if (status !== "cancelled") return;

        const creatorId = data?.creatorId || data?.data?.creatorId;
        const executorId = data?.executorId || data?.data?.executorId;

        const isParticipant =
            Number(userId) === Number(creatorId) ||
            Number(userId) === Number(executorId);

        if (!isParticipant) return;

        const cancelledBy = data?.cancelledBy || data?.data?.cancelledBy;
        const cancelledByRole = data?.cancelledByRole || data?.data?.cancelledByRole;

        // ✅ если нет cancelledBy — не открываем,
        // чтобы модалка не всплывала от старых/общих событий
        if (!cancelledBy) return;

        const cancelledByMe = Number(cancelledBy) === Number(userId);

        const shownKey = getExpressCancelledModalKey(orderId, cancelledBy);

        if (localStorage.getItem(shownKey) === "1") {
            return;
        }

        localStorage.setItem(shownKey, "1");

        let cancelledText = "Экспресс-заказ был отменён.";

        if (cancelledByMe) {
            cancelledText = "Вы отменили экспресс-заказ.";
        } else if (cancelledByRole === "creator") {
            cancelledText = "Заказчик отменил экспресс-заказ.";
        } else if (cancelledByRole === "executor") {
            cancelledText = "Исполнитель отменил экспресс-заказ.";
        }

        setCompletionNotificationData(null);
        setCompletionSuccessData(null);
        setExpressAcceptedData(null);

        setExpressCancelledData({
            title: data?.title || "Экспресс-заказ отменён",
            description:
                data?.message ||
                data?.body ||
                `${cancelledText} Заказ №${orderId}`,
            orderId,
            creatorId,
            executorId,
            cancelledBy,
            cancelledByRole,
            cancelledByMe,
            orderType: "express",
        });
    },[userId]);

    const handleExpressCancelledClose = () => {
        setExpressCancelledData(null);
    };

    const openReviewFromCancellation = () => {
        if (!expressCancelledData?.orderId) return;

        const {
            orderId,
            creatorId,
            executorId,
            cancelledBy,
            cancelledByMe,
        } = expressCancelledData;

        if (cancelledByMe) {
            toast.info("Вы отменили заказ сами");
            return;
        }

        if (!cancelledBy) {
            toast.error("Не удалось определить, кого оценивать");
            return;
        }

        const orderType = "express";

        if (hasSubmittedReview(orderId, orderType)) {
            toast.info("Вы уже оставили отзыв по этому заказу");
            return;
        }

        setSelectedOrder({
            id: orderId,
            creatorId,
            executorId,
            toUserId: cancelledBy, // ✅ оцениваем того, кто отменил
            orderType,
            isExpress: true,
            isCancellationReview: true,
        });

        setExpressCancelledData(null);
        setCompletionNotificationData(null);
        setCompletionSuccessData(null);

        setRating(0);
        setShowRatingModal(true);
    };

    const handleSubmitReview = async ({ rating, text }) => {
        if (!selectedOrder?.id) {
            toast.error("Заказ не выбран");
            return false;
        }

        try {
            setReviewLoading(true);

            const orderType =
                selectedOrder.orderType ||
                (selectedOrder.isExpress ? "express" : "regular");

            await axiosInstance.post(
                    "/auth/review",
                    {
                        orderId: selectedOrder.id,
                        rating,
                        text,
                        isExpress:
                            !!selectedOrder.isExpress,
                        orderType,
                        toUserId:
                            selectedOrder.toUserId ||
                            null,
                        isCancellationReview:
                            !!selectedOrder
                                .isCancellationReview,
                    }
                );


            // ✅ больше не показываем напоминание по этому заказу
            markReviewSubmitted(selectedOrder.id, orderType);

            toast.success("Отзыв отправлен");

            setShowRatingModal(false);
            setSelectedOrder(null);
            setRating(0);

            setCompletionNotificationData(null);
            setCompletionSuccessData(null);
            setExpressCancelledData(null);

            return true;
        } catch (e) {
            console.error("Ошибка отправки отзыва:", e);

            // ✅ если сервер говорит, что отзыв уже есть — тоже помечаем локально
            if (
                e.response?.status === 409 ||
                String(e.response?.data?.message || "").toLowerCase().includes("уже")
            ) {
                const orderType =
                    selectedOrder.orderType ||
                    (selectedOrder.isExpress ? "express" : "regular");

                markReviewSubmitted(selectedOrder.id, orderType);

                setShowRatingModal(false);
                setSelectedOrder(null);
                setCompletionNotificationData(null);
                setCompletionSuccessData(null);

                toast.info("Вы уже оставляли отзыв по этому заказу");
                return true;
            }

            toast.error(e.response?.data?.message || "Не удалось отправить отзыв");
            return false;
        } finally {
            setReviewLoading(false);
        }
    };

    const handleNotificationClose = () => {
        setNotificationData(null);
    };

    const handleOrderRequestClose = () => {
        setOrderRequestData(null);
    };

    const openOrderRequestPage = () => {
        if (!orderRequestData?.creatorId || !orderRequestData?.orderId) {
            setOrderRequestData(null);
            return;
        }

        const params = new URLSearchParams();

        params.set("orderId", String(orderRequestData.orderId));
        params.set("reason", "order_request");
        params.set("expand", "1");

        setOrderRequestData(null);

        window.location.href = `/my-orders/${orderRequestData.creatorId}?${params.toString()}`;
    };

    const handleCompletionNotificationClose = () => {
        setCompletionNotificationData(null);
    };

    useEffect(() => {
        if (!userId) return;

        socket.emit("register", userId);

        const handleOrderApproved = (data) => {

            if (typeof data.debt === "number") {
                setCurrUser((prev) => (prev ? { ...prev, debt: data.debt } : prev));
            }

            if (data.message?.includes("Ваш запрос")) {
                const isPremiumUser = !!data.isPremium;

                setNotificationData({
                    title: "Ваш запрос одобрен!",
                    description: `Заказ номер ${data.orderId}: ${data.message}`,
                    isPremium: isPremiumUser,
                    orderId: data.orderId,

                    debt: Number(data.debt || 0),
                    needPay: !!data.needPay,
                    paid: !!data.paid,

                    commissionKopecks: Number(data.commissionKopecks || 0),

                    autoPaymentTried: !!data.autoPaymentTried,
                    autoPaymentPaid: !!data.autoPaymentPaid,
                    autoPaymentProcessing: !!data.autoPaymentProcessing,
                    autoPaymentStatus: data.autoPaymentStatus || null,
                });
                if (data.orderId) {
                    navigate(
                        `/active-orders?view=performing&orderId=${data.orderId}&orderType=regular&reason=approved`
                    );
                }
            }
        };

        const handleExpressOrderCompleted = (data) => {

            if (!data?.orderId) return;

            const orderId = data.orderId;
            const orderType = "express";

            if (hasSubmittedReview(orderId, orderType)) {
                return;
            }

            if (!shouldRemindReview(orderId, orderType)) {
                return;
            }

            markReminded(orderId, orderType);

            setCompletionNotificationData({
                title: "Экспресс-заказ завершён",
                description: `Заказ номер ${orderId}: ${data.message || "Оцените исполнителя и оставьте отзыв"}`,
                orderId,
                creatorId: data.creatorId,
                executorId: data.executorId,
                orderType,
            });
        };

        const handleOrderCompleted = (data) => {

            /*
             * Заказ уже завершён на сервере.
             * Повторно открывать модалку с кнопкой
             * подтверждения завершения нельзя.
             */
            setCompletionNotificationData((current) => {
                if (
                    current?.orderId &&
                    Number(current.orderId) === Number(data?.orderId)
                ) {
                    return null;
                }

                return current;
            });
        };

        const handleNewNotification = (notifications) => {
            /*
             * Сервер может прислать как одно уведомление,
             * так и весь список уведомлений пользователя.
             */
            const sourceList = Array.isArray(notifications)
                ? notifications
                : [notifications];

            /*
             * order_push здесь не обрабатываем.
             * Но не прекращаем обработку всего массива,
             * а удаляем только элементы order_push.
             */
            const list = sourceList.filter((notification) => {
                const type =
                    notification?.type ||
                    notification?.data?.type;

                return type !== "order_push";
            });

            if (list.length === 0) {
                return;
            }

            /*
             * Новый отклик на обычный заказ.
             *
             * Защита:
             * 1. уведомление должно быть свежим;
             * 2. оно не должно быть показано ранее;
             * 3. должен присутствовать orderId.
             */
            const orderRequestNotification = list.find((notification) => {
                const type =
                    notification?.type ||
                    notification?.data?.type;

                const orderType =
                    notification?.orderType ||
                    notification?.data?.orderType ||
                    "regular";

                const orderId =
                    notification?.orderId ||
                    notification?.data?.orderId;

                return (
                    type === "order_request" &&
                    orderType !== "express" &&
                    Boolean(orderId) &&
                    isNotificationFresh(notification) &&
                    !wasOrderRequestNotificationShown(notification)
                );
            });

            if (orderRequestNotification) {
                const orderId =
                    orderRequestNotification?.orderId ||
                    orderRequestNotification?.data?.orderId;

                const creatorId =
                    orderRequestNotification?.creatorId ||
                    orderRequestNotification?.data?.creatorId ||
                    userId;

                const executorId =
                    orderRequestNotification?.executorId ||
                    orderRequestNotification?.requesterId ||
                    orderRequestNotification?.data?.executorId ||
                    orderRequestNotification?.data?.requesterId ||
                    "";

                /*
                 * Помечаем уведомление показанным до открытия модалки.
                 * Поэтому повторное socket-событие не откроет её снова.
                 */
                markOrderRequestNotificationShown(
                    orderRequestNotification
                );

                setOrderRequestData({
                    title:
                        orderRequestNotification?.title ||
                        "Новый отклик на заказ",

                    description:
                        orderRequestNotification?.body ||
                        orderRequestNotification?.message ||
                        `По заказу №${orderId} появился новый исполнитель`,

                    orderId,
                    creatorId,
                    executorId,

                    notificationId:
                        orderRequestNotification?.id ||
                        orderRequestNotification?.notificationId ||
                        orderRequestNotification?.data?.notificationId ||
                        null,
                });

                return;
            }

            /*
             * Отмена экспресс-заказа.
             */
            const cancelledNotification = list.find((notification) => {
                const type =
                    notification?.type ||
                    notification?.data?.type;

                const orderType =
                    notification?.orderType ||
                    notification?.data?.orderType;

                const status =
                    notification?.status ||
                    notification?.data?.status;

                const orderId =
                    notification?.orderId ||
                    notification?.data?.orderId;

                const cancelledBy =
                    notification?.cancelledBy ||
                    notification?.data?.cancelledBy;

                return (
                    orderType === "express" &&
                    type === "express_cancelled" &&
                    status === "cancelled" &&
                    Boolean(orderId) &&
                    Boolean(cancelledBy)
                );
            });

            if (
                cancelledNotification &&
                isNotificationFresh(cancelledNotification)
            ) {
                openExpressCancelledModal({
                    orderId:
                        cancelledNotification?.orderId ||
                        cancelledNotification?.data?.orderId,

                    title:
                        cancelledNotification?.title ||
                        "Экспресс-заказ отменён",

                    body:
                        cancelledNotification?.body ||
                        cancelledNotification?.data?.body,

                    message:
                        cancelledNotification?.message ||
                        cancelledNotification?.body ||
                        cancelledNotification?.data?.message,

                    creatorId:
                        cancelledNotification?.creatorId ||
                        cancelledNotification?.data?.creatorId,

                    executorId:
                        cancelledNotification?.executorId ||
                        cancelledNotification?.data?.executorId,

                    cancelledBy:
                        cancelledNotification?.cancelledBy ||
                        cancelledNotification?.data?.cancelledBy,

                    cancelledByRole:
                        cancelledNotification?.cancelledByRole ||
                        cancelledNotification?.data?.cancelledByRole,

                    status:
                        cancelledNotification?.status ||
                        cancelledNotification?.data?.status ||
                        "cancelled",

                    orderType: "express",
                    data: cancelledNotification?.data,
                });

                return;
            }

            /*
             * Просьба оставить отзыв по экспресс-заказу.
             */
            const reviewNotification = list.find((notification) => {
                const type =
                    notification?.type ||
                    notification?.data?.type;

                const orderType =
                    notification?.orderType ||
                    notification?.data?.orderType;

                const orderId =
                    notification?.orderId ||
                    notification?.data?.orderId;

                return (
                    orderType === "express" &&
                    type === "review_needed" &&
                    Boolean(orderId) &&
                    isNotificationFresh(notification)
                );
            });

            if (!reviewNotification) {
                return;
            }

            const orderId =
                reviewNotification?.orderId ||
                reviewNotification?.data?.orderId;

            const orderType = "express";

            if (hasSubmittedReview(orderId, orderType)) {
                return;
            }

            if (!shouldRemindReview(orderId, orderType)) {
                return;
            }

            markReminded(orderId, orderType);

            setCompletionNotificationData({
                title:
                    reviewNotification?.title ||
                    "Экспресс-заказ завершён",

                description:
                    reviewNotification?.body ||
                    reviewNotification?.message ||
                    `Заказ номер ${orderId}: Оставьте отзыв`,

                orderId,

                creatorId:
                    reviewNotification?.creatorId ||
                    reviewNotification?.data?.creatorId,

                executorId:
                    reviewNotification?.executorId ||
                    reviewNotification?.data?.executorId,

                orderType,
            });
        };

        const handleExpressOrderCancelled = (data) => {

            openExpressCancelledModal(data);
        };

        const handleReviewNeeded = (data) => {
            const orderId = data?.orderId;
            const orderType = data?.orderType || "regular";

            if (!orderId) return;

            if (hasSubmittedReview(orderId, orderType)) {
                return;
            }

            /*
             * Это событие просит оставить отзыв,
             * а не повторно завершить заказ.
             */
            openReviewFromCompletion(
                orderId,
                data.creatorId,
                data.executorId,
                orderType
            );
        };

        socket.on("orderApproved", handleOrderApproved);
        socket.on("orderCompleted", handleOrderCompleted);
        socket.on("expressOrderCompleted", handleExpressOrderCompleted);
        socket.on("reviewNeeded", handleReviewNeeded);
        socket.on("expressOrderAccepted", handleExpressOrderAccepted);
        socket.on("expressOrderStatusChanged", handleExpressOrderStatusChanged);
        socket.on("new_notification", handleNewNotification);
        socket.on("expressOrderCancelled", handleExpressOrderCancelled);

        return () => {
            socket.off("orderApproved", handleOrderApproved);
            socket.off("orderCompleted", handleOrderCompleted);
            socket.off("expressOrderCompleted", handleExpressOrderCompleted);
            socket.off("reviewNeeded", handleReviewNeeded);
            socket.off("expressOrderAccepted", handleExpressOrderAccepted);
            socket.off("expressOrderStatusChanged", handleExpressOrderStatusChanged);
            socket.off("new_notification", handleNewNotification);
            socket.off("expressOrderCancelled", handleExpressOrderCancelled);
        };

    }, [
        userId,
        navigate,
        handleExpressOrderAccepted,
        openExpressCancelledModal,
        openReviewFromCompletion,
    ]);


    const openDebtModal = ({
                               title,
                               description,
                               amount,
                               returnPath,
                               request = null,
                           }) => {
        setDebtModalData({
            title:
                title ||
                "Задолженность",

            description:
                description ||
                (
                    request
                        ? "После подтверждения оплаты отклик отправится автоматически."
                        : "Погасите задолженность по комиссии."
                ),

            amount:
                Number(amount || 0),

            returnPath:
                returnPath ||
                "/profile?debtReturn=1",

            request,
        });
    };

    const closeDebtModal = () => {
        if (debtPayLoading) return;
        setDebtModalData(null);
    };

    const payDebt = async ({
                               returnPath,
                               provider,
                           }) => {
        if (debtPaymentRequestRef.current) {
            return;
        }

        debtPaymentRequestRef.current = true;
        setDebtPayLoading(true);

        try {
            const endpoint =
                provider === "tbank"
                    ? "/tbank-payments/debt/create"
                    : "/payments/debt/create";

            const res =
                await axiosInstance.post(
                    endpoint,
                    {
                        returnPath:
                            returnPath ||
                            "/profile?debtReturn=1",
                    }
                );

            if (!res.data?.success) {
                toast.error(
                    res.data?.error ||
                    "Ошибка оплаты"
                );

                return;
            }

            const refreshDebt = async () => {
                const refreshed =
                    await axiosInstance.get(
                        "/auth/profile"
                    );

                const rawDebt =
                    refreshed.data?.debt;

                const freshDebt =
                    Number(rawDebt);

                if (
                    rawDebt == null ||
                    rawDebt === "" ||
                    !Number.isSafeInteger(
                        freshDebt
                    ) ||
                    freshDebt < 0
                ) {
                    throw new Error(
                        "Некорректная задолженность"
                    );
                }

                setCurrUser(
                    refreshed.data
                );

                window.dispatchEvent(
                    new Event(
                        "cargocamp:debt-updated"
                    )
                );

                setDebtModalData((prev) =>
                    prev
                        ? {
                            ...prev,
                            amount: freshDebt,
                        }
                        : prev
                );

                setNotificationData((prev) =>
                    prev
                        ? {
                            ...prev,
                            debt: freshDebt,
                            needPay: freshDebt > 0,
                        }
                        : prev
                );

                return freshDebt;
            };

            if (res.data.noDebt) {
                const freshDebt =
                    await refreshDebt();

                if (freshDebt === 0) {
                    setDebtModalData(null);
                    setNotificationData(null);

                    toast.info(
                        "Задолженности нет"
                    );
                }

                return;
            }

            if (res.data.paidBySavedCard) {
                toast.info(
                    "Проверяем подтверждение оплаты..."
                );

                for (
                    let attempt = 0;
                    attempt < 6;
                    attempt++
                ) {
                    if (attempt > 0) {
                        await new Promise(
                            (resolve) =>
                                setTimeout(
                                    resolve,
                                    2000
                                )
                        );
                    }

                    const freshDebt =
                        await refreshDebt();

                    if (freshDebt === 0) {
                        setDebtModalData(null);
                        setNotificationData(null);

                        toast.success(
                            "Комиссия оплачена"
                        );

                        return;
                    }
                }

                toast.info(
                    "Подтверждение платежа ещё не получено. Проверьте его состояние перед повторной оплатой."
                );

                return;
            }

            if (!res.data.confirmationUrl) {
                toast.error(
                    "Ссылка на оплату не получена"
                );

                return;
            }

            window.location.href =
                res.data.confirmationUrl;
        } catch (error) {
            console.error(
                "Debt payment error:",
                error.message
            );

            toast.error(
                error.response?.data?.error ||
                "Ошибка оплаты комиссии"
            );
        } finally {
            debtPaymentRequestRef.current = false;
            setDebtPayLoading(false);
        }
    };

    const handleCompleteOrder = async (orderId, creatorId, executorId, orderType = "regular") => {
        try {
            setCompletionNotificationData(null);

            if (orderType === "express") {
                // Если для express у тебя отдельный endpoint завершения,
                // лучше сюда потом поставить его.
                openReviewFromCompletion(orderId, creatorId, executorId, orderType);
                return;
            }

            const res = await axiosInstance.post(`/orders/complete/${orderId}`, {});

            const completedOrder = res.data;

            openReviewFromCompletion(
                completedOrder?.id || orderId,
                completedOrder?.creatorId || creatorId,
                completedOrder?.executorId || executorId,
                orderType
            );

            toast.success("Завершение подтверждено");
        } catch (e) {
            console.error("Ошибка подтверждения завершения:", e);
            toast.error(e.response?.data?.message || "Не удалось завершить заказ");
        }
    };

    const canReviewFromCompletionNotification = completionNotificationData
        ? canReviewOrder({
            orderType: completionNotificationData.orderType,
            userId,
            creatorId: completionNotificationData.creatorId,
            executorId: completionNotificationData.executorId,
        })
        : false;

    const canReviewFromSuccessModal = completionSuccessData
        ? canReviewOrder({
            orderType: completionSuccessData.orderType,
            userId,
            creatorId: completionSuccessData.creatorId,
            executorId: completionSuccessData.executorId,
        })
        : false;

    return (
        <ModalContext.Provider
            value={{
                openModal: setModalData,
                closeModal: () => setModalData(null),

                showRatingModal,
                setShowRatingModal,
                selectedOrder,
                setSelectedOrder,
                rating,
                setRating,

                currUser,
                setCurrUser,

                openCompletionSuccessModal,
                closeCompletionSuccessModal,
                openReviewFromCompletion,

                openDebtModal,
                closeDebtModal,
            }}
        >
            {children}

            <InAppNotificationBanner
                key={
                    userId ||
                    "anonymous"
                }

                userId={
                    userId
                }
            />

            {expressAcceptedData && (
                <div className="modal-overlay">
                    <div className="modal modal-compact">
                        <button
                            className="modal-close"
                            onClick={handleExpressAcceptedClose}
                            aria-label="Закрыть"
                            type="button"
                        >
                            <X size={18} aria-hidden="true" />
                        </button>

                        <div className="modal-icon">
                            <Rocket size={26} aria-hidden="true" />
                        </div>
                        <h2 className="modal-title">{expressAcceptedData.title}</h2>
                        <p className="modal-text">{expressAcceptedData.description}</p>

                        <div className="modal-note modal-note-success">
                            Исполнитель уже видит заказ в активных и может менять статус выполнения.
                        </div>

                        <div className="modal-actions">
                            <button
                                className="modal-btn modal-btn-primary"
                                onClick={() => {
                                    setExpressAcceptedData(null);
                                    window.location.href = "/active-orders?view=created";
                                }}
                            >
                                Открыть активный заказ
                            </button>

                            <button
                                className="modal-btn modal-btn-ghost"
                                onClick={handleExpressAcceptedClose}
                            >
                                Понятно
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {orderRequestData && (
                <div className="modal-overlay">
                    <div className="modal modal-compact">
                        <button
                            className="modal-close"
                            onClick={handleOrderRequestClose}
                            aria-label="Закрыть"
                            type="button"
                        >
                            <X size={18} aria-hidden="true" />
                        </button>

                        <div className="modal-icon">
                            <HardHat size={26} aria-hidden="true" />
                        </div>

                        <h2 className="modal-title">
                            {orderRequestData.title || "Новый отклик"}
                        </h2>

                        <p className="modal-text">
                            {orderRequestData.description ||
                                `По заказу №${orderRequestData.orderId} появился новый исполнитель`}
                        </p>

                        <div className="modal-note modal-note-success">
                            Откройте заказ, чтобы посмотреть исполнителя и одобрить его.
                        </div>

                        <div className="modal-actions">
                            <button
                                className="modal-btn modal-btn-primary"
                                onClick={openOrderRequestPage}
                            >
                                Открыть заказ
                            </button>

                            <button
                                className="modal-btn modal-btn-ghost"
                                onClick={handleOrderRequestClose}
                            >
                                Позже
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {notificationData && (
                <div className="modal-overlay">
                    <div className="modal modal-compact">
                        <button
                            className="modal-close"
                            onClick={handleNotificationClose}
                            aria-label="Закрыть"
                            type="button"
                        >
                            <X size={18} aria-hidden="true" />
                        </button>

                        <div className="modal-icon">
                            <Check size={26} aria-hidden="true" />
                        </div>
                        <h2 className="modal-title">{notificationData.title}</h2>
                        <p className="modal-text">{notificationData.description}</p>

                        {notificationData.isPremium ? (
                            <>
                                <div className="modal-note modal-note-success">
                                    У вас активен Premium — комиссия не требуется.
                                </div>

                                <div className="modal-actions">
                                    <button className="modal-btn modal-btn-primary" onClick={handleNotificationClose}>
                                        Понятно
                                    </button>
                                </div>
                            </>
                        ) : notificationData.autoPaymentPaid ? (
                            <>
                                <div className="modal-note modal-note-success">
                                    Комиссия списана с привязанной карты
                                </div>

                                <div className="modal-actions">
                                    <button className="modal-btn modal-btn-primary" onClick={handleNotificationClose}>
                                        Понятно
                                    </button>
                                </div>
                            </>
                        ) : notificationData.autoPaymentProcessing ? (
                            <>
                                <div className="modal-note">
                                    Комиссия списывается с привязанной карты. Если платёж не пройдёт, задолженность останется в профиле.
                                </div>

                                <div className="modal-actions">
                                    <button className="modal-btn modal-btn-primary" onClick={handleNotificationClose}>
                                        Понятно
                                    </button>
                                </div>
                            </>
                        ) : notificationData.debt > 0 ? (
                            <>
                                <PaymentProviderSelect
                                    selectedProvider={selectedNotificationDebtProvider}
                                    onSelect={setSelectedNotificationDebtProvider}
                                    disabled={debtPayLoading}
                                />

                                <div className="modal-note">
                                    Комиссия к оплате: <b>{Math.round(notificationData.debt / 100)} ₽</b>
                                </div>

                                <div className="modal-actions">
                                    <button
                                        className="modal-btn modal-btn-primary"
                                        onClick={() =>
                                            payDebt({
                                                returnPath: "/profile?debtReturn=1",
                                                provider: selectedNotificationDebtProvider,
                                            })
                                        }
                                        disabled={debtPayLoading}
                                    >
                                        {debtPayLoading ? "Переходим к оплате..." : "Оплатить сейчас"}
                                    </button>

                                    <button
                                        className="modal-btn modal-btn-ghost"
                                        onClick={handleNotificationClose}
                                        disabled={debtPayLoading}
                                    >
                                        Позже
                                    </button>
                                </div>
                            </>
                        ) : (
                            <div className="modal-actions">
                                <button className="modal-btn modal-btn-primary" onClick={handleNotificationClose}>
                                    Понятно
                                </button>
                            </div>
                        )}
                    </div>
                </div>
            )}

            {expressCancelledData && (
                <div className="modal-overlay">
                    <div className="modal modal-compact">
                        <button
                            className="modal-close"
                            onClick={handleExpressCancelledClose}
                            aria-label="Закрыть"
                            type="button"
                        >
                            <X size={18} aria-hidden="true" />
                        </button>

                        <div className="modal-icon">
                            <Ban size={26} aria-hidden="true" />
                        </div>

                        <h2 className="modal-title">
                            {expressCancelledData.title || "Экспресс-заказ отменён"}
                        </h2>

                        <p className="modal-text">
                            {expressCancelledData.description ||
                                `Экспресс-заказ №${expressCancelledData.orderId} отменён.`}
                        </p>

                        <div className="modal-note">
                            Заказ больше не активен. Вы можете перейти ко всем заказам и выбрать другой.
                        </div>

                        <div className="modal-actions">
                            {!expressCancelledData.cancelledByMe && expressCancelledData.cancelledBy && (
                                <button
                                    className="modal-btn modal-btn-primary"
                                    onClick={openReviewFromCancellation}
                                >
                                    Оценить участника
                                </button>
                            )}

                            <button
                                className="modal-btn modal-btn-primary"
                                onClick={() => {
                                    setExpressCancelledData(null);
                                    window.location.href = "/orders";
                                }}
                            >
                                Ко всем заказам
                            </button>

                            <button
                                className="modal-btn modal-btn-ghost"
                                onClick={handleExpressCancelledClose}
                            >
                                Понятно
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {completionNotificationData && (
                <div className="modal-overlay">
                    <div className="modal modal-compact">
                        <button
                            className="modal-close"
                            onClick={handleCompletionNotificationClose}
                            aria-label="Закрыть"
                            type="button"
                        >
                            <X size={18} aria-hidden="true" />
                        </button>

                        <div className="modal-icon">
                            {completionNotificationData.orderType === "express" ? (
                                <Star size={26} aria-hidden="true" />
                            ) : (
                                <Hourglass size={26} aria-hidden="true" />
                            )}
                        </div>

                        <h2 className="modal-title">
                            {completionNotificationData.orderType === "express"
                                ? "Экспресс-заказ завершён"
                                : completionNotificationData.title}
                        </h2>

                        <p className="modal-text">
                            {completionNotificationData.orderType === "express"
                                ? `Заказ номер ${completionNotificationData.orderId}: оцените исполнителя и оставьте отзыв`
                                : completionNotificationData.description}
                        </p>

                        <div className="modal-actions">
                            {canReviewFromCompletionNotification && (
                                <button
                                    className="modal-btn modal-btn-primary"
                                    onClick={() =>
                                        handleCompleteOrder(
                                            completionNotificationData.orderId,
                                            completionNotificationData.creatorId,
                                            completionNotificationData.executorId,
                                            completionNotificationData.orderType
                                        )
                                    }
                                >
                                    {completionNotificationData.orderType === "express"
                                        ? "Оставить отзыв"
                                        : "Завершить"}
                                </button>
                            )}

                            <button
                                className="modal-btn modal-btn-ghost"
                                onClick={handleCompletionNotificationClose}
                            >
                                {canReviewFromCompletionNotification ? "Позже" : "Закрыть"}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {completionSuccessData && (
                <div className="modal-overlay">
                    <div className="modal modal-compact modal-success">
                        <button
                            className="modal-close"
                            onClick={closeCompletionSuccessModal}
                            aria-label="Закрыть"
                            type="button"
                        >
                            <X size={18} aria-hidden="true" />
                        </button>

                        <div className="modal-icon modal-icon-party">
                            <PartyPopper size={26} aria-hidden="true" />
                        </div>
                        <h2 className="modal-title">Заказ успешно завершён</h2>
                        <p className="modal-text">{completionSuccessData.title}</p>

                        <div className="modal-summary">
                            <div className="modal-summary-row">
                                <span>Сумма заказа</span>

                                <b>
                                    {formatRub(
                                        completionSuccessData.amount
                                    )}
                                </b>
                            </div>

                            <div className="modal-summary-row">
                                <span>Время выполнения</span>
                                <b>{formatDuration(completionSuccessData.startedAt, completionSuccessData.completedAt)}</b>
                            </div>
                        </div>


                        {completionSuccessData.actId && (
                            <button
                                type="button"
                                className="modal-btn modal-btn-primary"
                                onClick={async () => {
                                    try {
                                        await downloadVerifiedContract(
                                            completionSuccessData.actId,
                                            completionSuccessData.actVersion,
                                            "act"
                                        );
                                    } catch (error) {
                                        alert(
                                            error.message ||
                                            "Не удалось скачать акт"
                                        );
                                    }
                                }}
                            >
                                Скачать акт завершения PDF
                            </button>
                        )}


                        <div className="modal-actions">
                            {canReviewFromSuccessModal && (
                                <button
                                    className="modal-btn modal-btn-primary"
                                    onClick={() =>
                                        openReviewFromCompletion(
                                            completionSuccessData.orderId,
                                            completionSuccessData.creatorId,
                                            completionSuccessData.executorId,
                                            completionSuccessData.orderType || "regular"
                                        )
                                    }
                                >
                                    Оставить отзыв
                                </button>
                            )}

                            <button
                                className="modal-btn modal-btn-ghost"
                                onClick={closeCompletionSuccessModal}
                            >
                                Закрыть
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {debtModalData && (
                <DebtPaymentSheet

                    open={true}

                    userId={userId}

                    initialIntentId={
                        debtModalData.initialIntentId ||
                        null
                    }

                    title={
                        debtModalData.title
                    }

                    description={
                        debtModalData.description
                    }
                    key={`${userId}:${debtModalData.initialIntentId || "new"}`}
                    amount={
                        debtModalData.amount
                    }

                    request={
                        debtModalData.request
                    }

                    returnPath={
                        debtModalData.returnPath
                    }

                    onClose={
                        closeDebtModal
                    }

                    onResolved={(result) => {
                        if (
                            result.paymentStatus ===
                            "succeeded"
                        ) {
                            void axiosInstance
                                .get("/auth/profile")
                                .then((response) => {
                                    if (
                                        Number(
                                            response.data?.id
                                        ) !== Number(userId)
                                    ) {
                                        return;
                                    }

                                    setCurrUser(
                                        response.data
                                    );
                                })
                                .catch((error) => {
                                    console.warn(
                                        "Debt profile refresh failed:",
                                        error?.message
                                    );
                                });
                        }
                    }}

                />
            )}

            <ReviewModal
                isOpen={showRatingModal}
                onClose={() => {
                    if (reviewLoading) return;
                    setShowRatingModal(false);
                    setSelectedOrder(null);
                }}
                onSubmit={handleSubmitReview}
                loading={reviewLoading}
                title="Оставить отзыв"
                subtitle="Оцените участника и при желании добавьте комментарий"
            />
        </ModalContext.Provider>
    );
};