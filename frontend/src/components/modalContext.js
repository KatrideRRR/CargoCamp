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
import {
    shouldRemindReview,
    markReminded,
    hasSubmittedReview,
    markReviewSubmitted,
} from "../utils/reviewReminder";
import ActionSheet from "./ui/ActionSheet";
import Button from "./ui/Button";
import InAppNotificationBanner
    from "./InAppNotificationBanner";
import {
    downloadVerifiedContract,
} from "../utils/downloadVerifiedContract";
import DebtPaymentSheet from "./DebtPaymentSheet";

import {
    readExpressDebtAction,
    consumeExpressDebtAction,
} from "../utils/expressDebtResume";

import {
    requestNextExpressOrder,
    getCurrentReservationLocation,
} from "../utils/expressReservationApi";
import {
    Rocket,
    Ban,
    Star,
    Hourglass,
    PartyPopper,
    Check,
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

    const handledExpressDebtRestoreRef =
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
    const [completionSuccessData, setCompletionSuccessData] = useState(null);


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
            const restored = location.pathname === "/orders"
                ? readExpressDebtAction(userId)
                : null;

            if (
                restored &&
                handledExpressDebtRestoreRef.current !==
                    restored.intentId
            ) {
                handledExpressDebtRestoreRef.current =
                    restored.intentId;

                setDebtModalData({
                    title: "Оплата задолженности",
                    amount: 0,
                    initialIntentId: restored.intentId,
                    request: null,
                    expressAction: restored,
                    returnPath: "/orders",
                });
            }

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

        handledExpressDebtRestoreRef.current =
            intentId;

        setDebtModalData({
            title:
                "Оплата задолженности",

            amount: 0,

            initialIntentId:
            intentId,

            request: null,

            expressAction:
                readExpressDebtAction(userId, intentId),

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
                               autoPayOnOpen = false,
                               expressAction = null,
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
            autoPayOnOpen,
            expressAction,
        });
    };

    const closeDebtModal = () => {
        setDebtModalData(null);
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
                <ActionSheet
                    open={true}
                    onClose={handleExpressAcceptedClose}
                    title={expressAcceptedData.title}
                    description={expressAcceptedData.description}
                    icon={<Rocket size={28} />}
                    tone="success"
                    actions={[
                        {
                            key: "open",

                            label:
                                "Открыть активный заказ",

                            onClick: () => {
                                setExpressAcceptedData(null);

                                navigate(
                                    "/active-orders?view=created"
                                );
                            },
                        },
                        {
                            key: "close",
                            label: "Понятно",
                            variant: "ghost",
                            onClick: handleExpressAcceptedClose,
                        },
                    ]}
                >
                    <div className="cc-action-sheet__note cc-action-sheet__note--success">
                        Исполнитель уже видит заказ в активных
                        и может менять статус выполнения.
                    </div>
                </ActionSheet>
            )}

            {notificationData && (
                <ActionSheet
                    open={true}
                    onClose={handleNotificationClose}
                    title={notificationData.title}
                    description={notificationData.description}
                    icon={<Check size={28} />}
                    tone="success"
                                actions={
                        !notificationData.isPremium &&
                        !notificationData.autoPaymentPaid &&
                        !notificationData.autoPaymentProcessing &&
                        Number(notificationData.debt) > 0
                            ? [
                                {
                                    key: "pay",

                                    label: "Оплатить сейчас",

                                    onClick: () => {
                                        const amount =
                                            Number(
                                                notificationData.debt
                                            );

                                        setNotificationData(null);

                                        openDebtModal({
                                            title:
                                                "Задолженность по комиссии",

                                            description:
                                                "Оплатите задолженность, чтобы продолжить работу с заказами.",

                                            amount,

                                            returnPath:
                                                "/profile",

                                            request: null,
                                        });
                                    },
                                },

                                {
                                    key: "later",

                                    label: "Позже",

                                    variant: "ghost",

                                    onClick:
                                    handleNotificationClose,
                                },
                            ]
                            : [
                                {
                                    key: "close",

                                    label: "Понятно",

                                    onClick:
                                    handleNotificationClose,
                                },
                            ]
                    }
                >
                    {notificationData.isPremium ? (
                        <div className="cc-action-sheet__note cc-action-sheet__note--success">
                            У вас активен Premium —
                            комиссия не требуется.
                        </div>

                    ) : notificationData.autoPaymentPaid ? (
                        <div className="cc-action-sheet__note cc-action-sheet__note--success">
                            Комиссия списана
                            с привязанной карты.
                        </div>

                    ) : notificationData.autoPaymentProcessing ? (
                        <div className="cc-action-sheet__note">
                            Комиссия списывается
                            с привязанной карты.
                            Если платёж не пройдёт,
                            задолженность останется
                            в профиле.
                        </div>

                    ) : Number(notificationData.debt) > 0 ? (
                        <>
                            <div className="cc-action-sheet__amount">
                                {(
                                    Number(notificationData.debt) / 100
                                ).toLocaleString("ru-RU", {
                                    maximumFractionDigits: 2,
                                })} ₽
                            </div>

                            <div className="cc-action-sheet__note">
                                Комиссия за выполнение заказа.
                                Вы можете оплатить её сейчас
                                или позже через профиль.
                            </div>
                        </>
                    ) : null}
                </ActionSheet>
            )}

            {expressCancelledData && (
                <ActionSheet
                    open={true}
                    onClose={handleExpressCancelledClose}
                    title={
                        expressCancelledData.title ||
                        "Экспресс-заказ отменён"
                    }
                    description={
                        expressCancelledData.description ||
                        `Экспресс-заказ №${expressCancelledData.orderId} отменён.`
                    }
                    icon={<Ban size={28} />}
                    tone="warning"
                    actions={[
                        ...(
                            !expressCancelledData.cancelledByMe &&
                            expressCancelledData.cancelledBy
                                ? [
                                    {
                                        key: "review",

                                        label:
                                            "Оценить участника",

                                        onClick:
                                        openReviewFromCancellation,
                                    },
                                ]
                                : []
                        ),

                        {
                            key: "orders",

                            label: "Ко всем заказам",

                            variant:
                                !expressCancelledData.cancelledByMe &&
                                expressCancelledData.cancelledBy
                                    ? "secondary"
                                    : "primary",

                            onClick: () => {
                                setExpressCancelledData(null);

                                navigate("/orders");
                            },
                        },

                        {
                            key: "close",

                            label: "Понятно",

                            variant: "ghost",

                            onClick:
                            handleExpressCancelledClose,
                        },
                    ]}
                >
                    <div className="cc-action-sheet__note">
                        Заказ больше не активен.
                        Вы можете перейти ко всем
                        заказам и выбрать другой.
                    </div>
                </ActionSheet>
            )}

            {completionNotificationData && (
                <ActionSheet
                    open={true}
                    onClose={
                        handleCompletionNotificationClose
                    }
                    title={
                        completionNotificationData.orderType ===
                        "express"
                            ? "Экспресс-заказ завершён"
                            : completionNotificationData.title
                    }
                    description={
                        completionNotificationData.orderType ===
                        "express"
                            ? `Заказ №${completionNotificationData.orderId}: оцените исполнителя и оставьте отзыв.`
                            : completionNotificationData.description
                    }
                    icon={
                        completionNotificationData.orderType ===
                        "express"
                            ? <Star size={28} />
                            : <Hourglass size={28} />
                    }
                    tone="info"
                    actions={[
                        ...(
                            canReviewFromCompletionNotification
                                ? [
                                    {
                                        key: "complete",

                                        label:
                                            completionNotificationData.orderType ===
                                            "express"
                                                ? "Оставить отзыв"
                                                : "Завершить",

                                        onClick: () =>
                                            handleCompleteOrder(
                                                completionNotificationData.orderId,

                                                completionNotificationData.creatorId,

                                                completionNotificationData.executorId,

                                                completionNotificationData.orderType
                                            ),
                                    },
                                ]
                                : []
                        ),

                        {
                            key: "close",

                            label:
                                canReviewFromCompletionNotification
                                    ? "Позже"
                                    : "Закрыть",

                            variant:
                                canReviewFromCompletionNotification
                                    ? "ghost"
                                    : "primary",

                            onClick:
                            handleCompletionNotificationClose,
                        },
                    ]}
                />
            )}

            {completionSuccessData && (
                <ActionSheet
                    open={true}
                    onClose={
                        closeCompletionSuccessModal
                    }
                    title="Заказ успешно завершён"
                    description={
                        completionSuccessData.title
                    }
                    icon={<PartyPopper size={28} />}
                    tone="success"
                    actions={[
                        ...(
                            canReviewFromSuccessModal
                                ? [
                                    {
                                        key: "review",

                                        label:
                                            "Оставить отзыв",

                                        onClick: () =>
                                            openReviewFromCompletion(
                                                completionSuccessData.orderId,

                                                completionSuccessData.creatorId,

                                                completionSuccessData.executorId,

                                                completionSuccessData.orderType ||
                                                "regular"
                                            ),
                                    },
                                ]
                                : []
                        ),

                        {
                            key: "close",

                            label: "Закрыть",

                            variant:
                                canReviewFromSuccessModal
                                    ? "ghost"
                                    : "primary",

                            onClick:
                            closeCompletionSuccessModal,
                        },
                    ]}
                >
                    <div className="cc-action-sheet__summary">

                        <div className="cc-action-sheet__summary-row">
                            <span>Сумма заказа</span>

                            <strong>
                                {formatRub(
                                    completionSuccessData.amount
                                )}
                            </strong>
                        </div>

                        <div className="cc-action-sheet__summary-row">
                            <span>Время выполнения</span>

                            <strong>
                                {formatDuration(
                                    completionSuccessData.startedAt,

                                    completionSuccessData.completedAt
                                )}
                            </strong>
                        </div>

                    </div>

                    {completionSuccessData.actId && (
                        <Button
                            fullWidth
                            variant="secondary"
                            onClick={async () => {
                                try {
                                    await downloadVerifiedContract(
                                        completionSuccessData.actId,

                                        completionSuccessData.actVersion,

                                        "act"
                                    );

                                } catch (error) {
                                    toast.error(
                                        error.message ||
                                        "Не удалось скачать акт"
                                    );
                                }
                            }}
                        >
                            Скачать акт завершения PDF
                        </Button>
                    )}

                </ActionSheet>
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

                    autoPayOnOpen={
                        debtModalData.autoPayOnOpen === true
                    }

                    expressAction={
                        debtModalData.expressAction || null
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

                                    const action =
                                        consumeExpressDebtAction({
                                            userId,
                                            profile: response.data,
                                            payment: result,
                                        });

                                    if (!action) return;

                                    void (async () => {
                                        try {
                                            if (action.type === "reservation") {
                                                const position =
                                                    await getCurrentReservationLocation();

                                                const reservation =
                                                    await requestNextExpressOrder({
                                                        orderId: action.orderId,
                                                        sourceOrderId: action.sourceOrderId,
                                                        expectedExecutorId: action.userId,
                                                        ...position,
                                                    });

                                                if (
                                                    reservation?.success !== true ||
                                                    !reservation.requestId
                                                ) {
                                                    throw new Error(
                                                        "Запрос не подтверждён"
                                                    );
                                                }

                                                window.dispatchEvent(
                                                    new Event(
                                                        "cargocamp:express-reservation-resumed"
                                                    )
                                                );

                                                toast.success(
                                                    "Предложение отправлено заказчику"
                                                );

                                            } else {
                                                const accepted =
                                                    await axiosInstance.post(
                                                        `/express/express-orders/${action.orderId}/accept`,
                                                        {
                                                            expectedExecutorId:
                                                                action.userId,
                                                        }
                                                    );

                                                if (
                                                    accepted.data?.success !== true
                                                ) {
                                                    throw new Error(
                                                        "Заказ не подтверждён"
                                                    );
                                                }

                                                toast.success("Заказ принят!");
                                                navigate("/active-orders");
                                            }

                                            setDebtModalData(previous =>
                                                previous === debtModalData
                                                    ? null
                                                    : previous
                                            );

                                        } catch (error) {
                                            toast.info(
                                                "Долг погашен. " +
                                                (
                                                    error.response?.data?.message ||
                                                    error.message ||
                                                    "Запросите заказ повторно."
                                                )
                                            );
                                        }
                                    })();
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