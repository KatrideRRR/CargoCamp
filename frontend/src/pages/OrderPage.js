import React, { useEffect, useMemo, useState, useContext, useCallback } from "react";
import { ModalContext } from "../components/modalContext";
import { Capacitor } from "@capacitor/core";
import { useParams, Link, useNavigate, useLocation } from "react-router-dom";
import axiosInstance from "../utils/axiosInstance";

import {
    formatOrderDisplayPrice,
} from "../utils/orderDisplayPrice";
import OrderServiceDetails from "../components/OrderServiceDetails";
import { getOrderServiceDetails } from "../utils/orderServiceDetails";
import TaxiVehicleGateModal from "../components/TaxiVehicleGateModal";
import "../styles/OrdersPage.css";
import "../styles/OrdersPageDark.css";
import Modal from "react-modal";
import {
    FaCreditCard,
    FaMoneyBillWave,
    FaQuestionCircle,
    FaUniversity,
} from "react-icons/fa";
import {
    Zap,
    Clock3,
    X,
    ChevronLeft,
    ChevronRight,
    ArrowLeft,
    MapPin,
    UserRound,
    Star,
} from "lucide-react";
import {
    fetchExecutorBusyState,
} from "../utils/executorBusyState";
import { FiAlertTriangle } from "react-icons/fi";
import { toast } from "react-toastify";
import ExpressRouteButtons from "../components/ExpressRouteButtons";
import RegularAdvanceTimeField from "../components/RegularAdvanceTimeField";

import HourlyRequestTerms from "../components/HourlyRequestTerms";

import useHourlyRequestQuote from "../hooks/useHourlyRequestQuote";
import {
    orderHasSocialDiscount,
    getSocialCommissionPreview,
} from "../utils/socialCommissionPreview";
import {
    BottomSheet,
    Button,
} from "../components/ui";

import "../styles/OrderDetailModern.css";

const apiUrl = process.env.REACT_APP_API_URL;

function normalizeBoolean(value) {
    if (
        value === true ||
        value === 1 ||
        value === "1" ||
        value === "true"
    ) {
        return true;
    }

    if (
        value === false ||
        value === 0 ||
        value === "0" ||
        value === "false"
    ) {
        return false;
    }

    return null;
}

function getOrderTiming(order) {
    const isAsap = normalizeBoolean(
        order?.isAsap ?? order?.is_asap
    );

    if (isAsap === true) {
        return {
            type: "asap",
            label: "Срок выполнения",
            value: "Как можно скорее",
        };
    }

    const rawWorkTime =
        order?.workTime ??
        order?.work_time ??
        null;

    if (!rawWorkTime) {
        return null;
    }

    const date = new Date(rawWorkTime);

    if (Number.isNaN(date.getTime())) {
        return null;
    }

    return {
        type: "scheduled",
        label: "Выполнить к",
        value: date.toLocaleString("ru-RU", {
            day: "2-digit",
            month: "2-digit",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit",
        }),
    };
}

const OrderPage = () => {
    const navigate = useNavigate();
    const location = useLocation();
    const { id } = useParams();

    const queryParams =
        useMemo(
            () =>
                new URLSearchParams(
                    location.search
                ),
            [location.search]
        );

    const isAdminPreview =
        queryParams.get("admin") === "1";

    const { openDebtModal } = useContext(ModalContext);

    const isExpressPage = location.pathname.startsWith("/express-order");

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

    const [order, setOrder] = useState(null);
    const [creator, setCreator] = useState(null);
    const [profile, setProfile] = useState(null);
    const [error, setError] = useState(null);

    const [isModalOpen, setIsModalOpen] = useState(false);
    const [currentImageIndex, setCurrentImageIndex] = useState(0);
    const [currentImages, setCurrentImages] = useState([]);

    const [acceptLoading, setAcceptLoading] = useState(false);

    const [
        vehicleGateModal,
        setVehicleGateModal,
    ] = useState(null);

    const [requestModalOpen, setRequestModalOpen] = useState(false);
    const [requestSum, setRequestSum] = useState("");
    const [requestComment, setRequestComment] = useState("");
    const [requestAvailableAt, setRequestAvailableAt] = useState("");
    const [requestSubmitting, setRequestSubmitting] = useState(false);

    const hourlyRequest = useHourlyRequestQuote({
        order: order,

        proposedSum: requestSum,

        open: requestModalOpen,
    });
    const userId = profile?.id || null;

    const normalizeExpressOrder = useCallback((e) => {
        if (!e) return null;

        return {
            ...e,

            id: e.id,
            express: true,
            expressId: e.id,

            creatorId: e.creatorId,
            executorId: e.executorId,

            createdAt: e.createdAt || e.created_at,
            status: e.status,

            expressType: e.type,
            taxi_courier: true,

            fromAddress: e.fromAddress,
            toAddress: e.toAddress,
            fromLat: e.fromLat,
            fromLng: e.fromLng,
            toLat: e.toLat,
            toLng: e.toLng,

            address: `${e.fromAddress || "Точка А"} → ${e.toAddress || "Точка Б"}`,

            description: e.description || "",
            proposedSum: Number(e.totalPrice ?? e.price ?? 0),
            paymentType: e.paymentType || "cash",

            images: Array.isArray(e.images) ? e.images : [],

            category: {
                name: e.type === "taxi" ? "Такси" : "Курьер",
            },

            subcategory: e.subcategory ? { name: e.subcategory } : null,
            service: null,

            is_highlighted: false,
            is_recommended: false,
        };
    }, []);

    const fetchProfile = useCallback(async () => {
        try {
            const response = await axiosInstance.get("/auth/profile");

            setProfile(response.data);

        } catch (err) {
            console.error("Ошибка получения профиля:", err);

            setProfile(null);
        }
    }, []);

    const fetchOrderData = useCallback(async () => {
        try {
            setError(null);
            setOrder(null);
            setCreator(null);

            let loadedOrder;

            if (isExpressPage) {
                const token =
                    localStorage.getItem(
                        "authToken"
                    );

                const endpoint =
                    isAdminPreview
                        ? `/express/express-orders/admin/${id}`
                        : `/express/express-orders/${id}`;

                const response =
                    await axiosInstance.get(
                        endpoint,
                        {
                            headers: token
                                ? {
                                    Authorization:
                                        `Bearer ${token}`,
                                }
                                : {},
                        }
                    );

                loadedOrder =
                    normalizeExpressOrder(
                        response.data?.order ||
                        response.data
                    );
            } else {
                const endpoint =
                    isAdminPreview
                        ? `/orders/admin/${id}`
                        : `/orders/${id}`;

                const response =
                    await axiosInstance.get(
                        endpoint
                    );

                loadedOrder =
                    response.data;
            }

            if (!loadedOrder) {
                setError("Заказ не найден");
                return;
            }

            setOrder(loadedOrder);

            if (loadedOrder.creatorId) {
                const userResponse = await axiosInstance.get(`/auth/${loadedOrder.creatorId}`);
                setCreator(userResponse.data);
            } else {
                setCreator({});
            }
        } catch (err) {
            console.error("Ошибка загрузки заказа:", err);
            setError(err.response?.data?.message || "Ошибка загрузки заказа");
        }
    }, [
        id,
        isExpressPage,
        isAdminPreview,
        normalizeExpressOrder,
    ]);

    useEffect(() => {
        void fetchOrderData();
        void fetchProfile();

    }, [
        fetchOrderData,
        fetchProfile,
    ]);

    useEffect(() => {
        const onPullToRefresh = async (e) => {
            try {
                await Promise.allSettled([
                    fetchOrderData(),
                    fetchProfile(),
                ]);
            } finally {
                e.detail?.done?.();
            }
        };

        window.addEventListener(
            "appPullToRefresh",
            onPullToRefresh
        );

        return () => {
            window.removeEventListener(
                "appPullToRefresh",
                onPullToRefresh
            );
        };

    }, [
        fetchOrderData,
        fetchProfile,
    ]);

    const openModal = (images) => {
        setCurrentImages(images || []);
        setCurrentImageIndex(0);
        setIsModalOpen(true);
    };

    const closeModal = () => {
        setIsModalOpen(false);
        setCurrentImageIndex(0);
        setCurrentImages([]);
    };

    const nextImage = () => {
        setCurrentImageIndex((prevIndex) => (prevIndex + 1) % currentImages.length);
    };

    const prevImage = () => {
        setCurrentImageIndex((prevIndex) => (prevIndex - 1 + currentImages.length) % currentImages.length);
    };


    const openRequestModal = () => {
        if (!order?.id) return;

        const token =
            localStorage.getItem(
                "authToken"
            );

        if (!token) {
            toast.info(
                "Войдите, чтобы запросить выполнение"
            );

            navigate("/login");
            return;
        }

        const pricing =
            getOrderServiceDetails(order);

        const suggestedSum =
            pricing.recommendedPrice ??
            Number(order.proposedSum);

        setRequestSum(
            Number.isFinite(
                Number(suggestedSum)
            ) &&
            Number(suggestedSum) > 0
                ? String(
                    Math.round(
                        Number(suggestedSum)
                    )
                )
                : ""
        );

        setRequestComment("");
        setRequestModalOpen(true);
        setRequestAvailableAt("");
    };

    const closeRequestModal = () => {
        hourlyRequest.reset();

        setRequestModalOpen(false);
        setRequestSum("");
        setRequestComment("");
        setRequestAvailableAt("");
    };

    const handleRequestSumChange = (e) => {
        const onlyDigits = e.target.value.replace(/\D/g, "");
        hourlyRequest.reset();

        setRequestSum(onlyDigits);
    };

    const submitRegularOrderRequest = useCallback(
        async ({
            orderId,
            proposedSum,
            comment,
            availableAt,
            hourlyConsent = {},
        }) => {
            const token = localStorage.getItem("authToken");

            if (!token) {
                toast.info("Войдите, чтобы запросить выполнение");
                navigate("/login");
                return false;
            }

            await axiosInstance.post(
                `/orders/${orderId}/request`,
                {
                    proposedSum,
                    comment,
                    ...hourlyConsent,

                    availableAt: availableAt
                        ? new Date(availableAt).toISOString()
                        : null,
                },
                {
                    headers: {
                        Authorization: `Bearer ${token}`,
                    },
                }
            );

            toast.success("Запрос отправлен заказчику!");
            await fetchOrderData();

            return true;
        },
        [navigate, fetchOrderData]
    );

    useEffect(() => {
        if (!userId || isExpressPage) {
            return undefined;
        }

        const refreshAfterRequest = (
            event
        ) => {
            if (
                Number(
                    event.detail?.orderId
                ) !== Number(id)
            ) {
                return;
            }

            void fetchOrderData();
        };

        window.addEventListener(
            "cargocamp:order-request-sent",
            refreshAfterRequest
        );

        return () => {
            window.removeEventListener(
                "cargocamp:order-request-sent",
                refreshAfterRequest
            );
        };

    }, [
        userId,
        id,
        isExpressPage,
        fetchOrderData,
    ]);


    const submitRequestFromModal = async () => {
        if (!order?.id) {
            toast.error("Заказ не выбран");
            return;
        }

        const token = localStorage.getItem("authToken");

        if (!token) {
            toast.info("Войдите, чтобы запросить выполнение");
            navigate("/login");
            return;
        }

        const normalizedSum = Number(requestSum);

        if (!Number.isFinite(normalizedSum) || normalizedSum <= 0) {
            toast.error("Введите сумму цифрами");
            return;
        }

        if (
            requestSubmitting ||
            hourlyRequest.loading
        ) {
            return;
        }

        if (
            hourlyRequest.enabled &&
            !hourlyRequest.quote
        ) {
            await hourlyRequest.loadQuote();

            return;
        }

        if (!hourlyRequest.ready) {
            toast.info(
                "Подтвердите условия почасовой оплаты"
            );

            return;
        }

        try {
            const hourlyConsent =
                hourlyRequest.getPayload();

            setRequestSubmitting(true);

            const busy =
                await fetchExecutorBusyState(userId);

            if (busy.hasBusyTaxi) {
                toast.info(
                    "Сначала завершите активный экспресс-заказ."
                );

                return;
            }

            if (
                busy.hasBusyRegular &&
                !requestAvailableAt
            ) {
                toast.info(
                    "Укажите, когда сможете освободиться " +
                    "от текущего заказа."
                );

                return;
            }

            const statusRes = await axiosInstance.get("/orders/me/status", {
                headers: {
                    Authorization: `Bearer ${token}`,
                },
            });

            const debt = Number(statusRes.data?.debt || 0);

            if (debt > 0) {
                const pendingRequest = {
                    orderId: order.id,
                    proposedSum: normalizedSum,
                    comment: requestComment.trim(),

                    ...hourlyConsent,

                    ...(hourlyRequest.enabled
                        ? {
                            hourlyAgreement:
                                hourlyRequest.quote.agreement,
                        }
                        : {}),
                    availableAt: requestAvailableAt
                        ? new Date(requestAvailableAt).toISOString()
                        : null,
                };

                closeRequestModal();

                openDebtModal({
                    title: "Задолженность",
                    description:
                        hourlyConsent.acceptHourlyTerms
                            ? "Погасите задолженность. После подтверждения оплаты сервер проверит согласованный тариф и автоматически отправит отклик."
                            : "Погасите задолженность. После подтверждения оплаты отклик отправится автоматически.",
                    amount: debt,
                    returnPath: `/order/${order.id}`,
                    request: pendingRequest,
                });

                return;
            }

            await submitRegularOrderRequest({
                orderId: order.id,
                proposedSum: normalizedSum,
                comment: requestComment.trim(),
                availableAt: requestAvailableAt,

                hourlyConsent,
            });

            closeRequestModal();
        } catch (e) {
            if (
                hourlyRequest.enabled &&
                e.response?.status === 409
            ) {
                hourlyRequest.reset();
            }

            console.error(e);
            toast.error(e.response?.data?.message || "Ошибка. Попробуйте позже.");
        } finally {
            setRequestSubmitting(false);
        }
    };


    const handleAcceptExpress = async () => {
        if (!order?.expressId) {
            return;
        }

        const token =
            localStorage.getItem(
                "authToken"
            );

        if (!token) {
            toast.info(
                "Войдите, чтобы принять заказ"
            );

            navigate("/login");
            return;
        }

        let busy;

        try {
            busy = await fetchExecutorBusyState(
                userId
            );
        } catch (error) {
            console.error(
                "Express busy check failed:",
                error
            );

            toast.error(
                "Не удалось проверить занятость. " +
                "Повторите попытку."
            );

            return;
        }

        if (busy.hasAnyBusy) {
            toast.info(
                "У вас уже есть активный заказ. " +
                "Сначала завершите его."
            );

            return;
        }

        const confirmed =
            window.confirm(
                `Вы уверены, что хотите взять в работу экспресс-заказ №${order.expressId}?`
            );

        if (!confirmed) {
            return;
        }

        try {
            setAcceptLoading(true);

            await axiosInstance.post(
                `/express/express-orders/${order.expressId}/accept`
            );

            toast.success(
                "Экспресс-заказ принят!"
            );

            navigate(
                "/active-orders"
            );
        } catch (error) {
            console.error(
                "Ошибка принятия express-заказа:",
                error
            );

            const code =
                error.response?.data?.code;

            if (code === "DEBT_EXISTS") {
                openDebtModal({
                    title: "Задолженность",
                    description:
                        "Погасите задолженность, чтобы принять заказ.",
                    amount: Number(
                        error.response?.data?.debtKopecks || 0
                    ),
                    returnPath: "/orders",
                    autoPayOnOpen: true,
                    expressAction: {
                        type: "accept",
                        orderId: order.expressId,
                    },
                });

                return;
            }

            if (
                [
                    "TAXI_VEHICLE_REQUIRED",
                    "TAXI_VEHICLE_PENDING",
                    "TAXI_VEHICLE_REJECTED",
                    "TAXI_VEHICLE_NOT_VERIFIED",
                ].includes(code)
            ) {
                setVehicleGateModal({
                    code,

                    message:
                        error.response?.data?.message ||
                        "Для работы в такси необходимо подтвердить автомобиль.",
                });

                return;
            }

            toast.error(
                error.response?.data?.message ||
                "Ошибка принятия заказа"
            );
        } finally {
            setAcceptLoading(false);
        }
    };

    const getPaymentIcon = (type) => {
        switch (type) {
            case "guarantee":
                return <FaUniversity title="Гарантия" />;
            case "cash":
                return <FaMoneyBillWave title="Наличные" />;
            case "installment":
            case "installments":
                return <FaCreditCard title="Рассрочка" />;
            default:
                return <FaQuestionCircle title="Неизвестно" />;
        }
    };

    const buildServiceLine = (o) => {
        if (o?.express) {
            if (o.expressType === "taxi") return "Такси";
            if (o.expressType === "courier") return "Курьер";
            return "Экспресс-заказ";
        }

        const parts = [
            o?.category?.name,
            o?.subcategory?.name,
            o?.service?.name,
        ].filter(Boolean);

        return parts.length ? parts.join(" • ") : "Не указано";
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

    const getStatusLabel = (status) => {
        const map = {
            created:
                "Ожидает исполнителя",

            pending:
                "Ожидает исполнителя",

            pending_payment:
                "Ожидает оплаты продвижения",

            active:
                "Выполняется",

            accepted:
                "Принят",

            on_the_way_to_A:
                "В пути к точке А",

            arrived_at_A:
                "На месте",

            waiting_at_A:
                "Ожидание",

            picked_up:
                "Посылка забрана",

            in_progress:
                "Выполняется",

            completed:
                "Завершён",

            expired:
                "Срок заказа истёк",

            cancelled:
                "Отменён",
        };

        return (
            map[status] ||
            status ||
            "—"
        );
    };

    if (error) {
        return <div className="error-message">Ошибка: {error}</div>;
    }

    if (!order || !creator) {
        return <div className="loading">Загрузка...</div>;
    }

    const isExpress = !!order.express;
    const displayId = isExpress ? order.expressId : order.id;

    const commissionPreview =
        getSocialCommissionPreview(order);

    const isSocialDiscountOrder =
        commissionPreview !== null &&
        orderHasSocialDiscount(order, creator);

    const orderTiming = isExpress
        ? null
        : getOrderTiming(order);

    const description =
        typeof order.description === "string"
            ? order.description.trim()
            : "";

    const hasDescription = description.length > 0;

    const titleText = isExpress ? `Экспресс №${displayId}` : `Заказ №${displayId}`;

    const canRequestRegular =
        !isExpress &&
        Number(userId) !== Number(order.creatorId) &&
        !order.executorId &&
        order.status === "pending";

    const canAcceptExpress =
        isExpress &&
        Number(userId) !== Number(order.creatorId) &&
        !order.executorId &&
        ["pending", "created"].includes(String(order.status || "pending"));

    return (
        <div className={`orders-page orders-page--${platform} order-detail-page`}>
            <div className="orders-shell">

                <header className="cc-detail-header">

                    <button
                        type="button"

                        className="cc-detail-back"

                        onClick={() =>
                            navigate(-1)
                        }

                        aria-label="Назад"
                    >
                        <ArrowLeft
                            size={24}

                            strokeWidth={1.9}
                        />
                    </button>

                    <div className="cc-detail-header__text">

                        <h1>
                            {titleText}
                        </h1>

                        <span>
            {
                new Date(
                    order.createdAt
                ).toLocaleString("ru-RU")
            }
        </span>

                    </div>

                </header>

                <ul className="orders-list">
                    <li
                        key={order.id}
                        className={[
                            "order-card",
                            "glass",

                            // обычный чужой заказ, который можно запросить — синий
                            !isExpress && canRequestRegular ? "can-take" : "",

                            // express-заказ, который можно принять — зелёный
                            isExpress && canAcceptExpress ? "express-can-take" : "",

                            // свой заказ не подсвечиваем, только можно бейджом отметить
                            Number(order.creatorId) === Number(userId) ? "my-order" : "",

                            order.is_highlighted ? "highlighted" : "",
                            order.is_recommended ? "recommended" : "",

                            // courier оставляем только если это express/detail, но зелёный can-take будет главнее
                            order.taxi_courier ? "courier" : "",

                            isExpress ? "express-detail-card" : "",
                        ].filter(Boolean).join(" ")}
                    >

                        <div className="cc-detail-intro">

    <span className="cc-detail-category">

        {isExpress
            ? order.expressType === "taxi"
                ? "Такси"
                : "Курьер"
            : buildServiceLine(order)}

    </span>

                            <div className="cc-detail-amount">

                                {isExpress
                                    ? `${Number(
                                        order.proposedSum ?? 0
                                    ).toLocaleString("ru-RU")} ₽`
                                    : formatOrderDisplayPrice(order)}

                            </div>

                            <div className="cc-detail-payment">

                                {getPaymentIcon(
                                    order.paymentType
                                )}

                                <span>
            {getPaymentLabel(
                order.paymentType
            )}
        </span>

                            </div>

                        </div>

                        <div className="order-head">
                            <div className="order-head-left">
                                <div className="order-title-row">

                                    {Number(order.creatorId) === Number(userId) && (
                                        <span className="badge badge-my-order">Мой заказ</span>
                                    )}

                                    {isAdminPreview && (
                                        <span className="badge badge-admin-preview">
        Просмотр администратора
    </span>
                                    )}

                                    {!isExpress &&
                                        order.status ===
                                        "pending_payment" && (
                                            <span className="badge badge-payment-pending">
            Ожидает оплаты продвижения
        </span>
                                        )}

                                    {!isExpress && canRequestRegular && (
                                        <span className="badge badge-can-take">Можно взять</span>
                                    )}

                                    {isSocialDiscountOrder && (
                                        <span
                                            className="badge badge-pensioner-order"
                                            title={
                                                `Комиссия исполнителя снижена с ` +
                                                `${commissionPreview.baseRubles} ₽ ` +
                                                `до ${commissionPreview.discountedRubles} ₽`
                                            }
                                        >
        Льготный заказ · комиссия −50%
    </span>
                                    )}

                                    {isExpress && canAcceptExpress && (
                                        <span className="badge badge-express-can-take">Можно принять</span>
                                    )}

                                    {isExpress && (
                                        <span className="badge badge-courier">
                                            {order.expressType === "taxi" ? "Такси" : "Курьер"}
                                        </span>
                                    )}

                                    {isExpress && (
                                        <span className="badge badge-distance">
                                            {getStatusLabel(order.status)}
                                        </span>
                                    )}

                                    {order.is_recommended && (
                                        <span className="badge badge-priority">В приоритете</span>
                                    )}

                                    {!isExpress && order.taxi_courier && (
                                        <span className="badge badge-courier">Курьер / Такси</span>
                                    )}
                                </div>
                            </div>

                        </div>

                        {!isExpress && (
                            <div className="cc-detail-info-row">

                                <MapPin
                                    size={22}

                                    strokeWidth={1.8}

                                    aria-hidden="true"
                                />

                                <div className="cc-detail-info-text">

                                    <small>
                                        Адрес выполнения
                                    </small>

                                    <strong>
                                        {order.address || "—"}
                                    </strong>

                                </div>

                            </div>
                        )}

                        {orderTiming && (
                            <div
                                className={`order-time-box ${
                                    orderTiming.type === "asap"
                                        ? "order-time-box--asap"
                                        : "order-time-box--scheduled"
                                }`}
                            >

<span className="order-time-icon" aria-hidden="true">
    {orderTiming.type === "asap" ? (
        <Zap size={20} strokeWidth={1.9} />
    ) : (
        <Clock3 size={20} strokeWidth={1.9} />
    )}
</span>


                                <div className="order-time-content">
            <span className="order-time-label">
                {orderTiming.label}
            </span>

                                    <span className="order-time-value">
                {orderTiming.value}
            </span>
                                </div>
                            </div>
                        )}

                        {isExpress && (
                            <div className="cc-detail-route">

                                <div className="cc-detail-route__point">

            <span className="cc-detail-route__letter">
                А
            </span>

                                    <div className="cc-detail-info-text">

                                        <small>
                                            Откуда
                                        </small>

                                        <strong>
                                            {order.fromAddress || "—"}
                                        </strong>

                                    </div>

                                </div>

                                <div className="cc-detail-route__line" />

                                <div className="cc-detail-route__point">

            <span className="cc-detail-route__letter cc-detail-route__letter--to">
                Б
            </span>

                                    <div className="cc-detail-info-text">

                                        <small>
                                            Куда
                                        </small>

                                        <strong>
                                            {order.toAddress || "—"}
                                        </strong>

                                    </div>

                                </div>

                            </div>
                        )}

                        {Array.isArray(order.images) && order.images.length > 0 && (
                            <div className="thumbs" onClick={() => openModal(order.images)}>
                                {order.images.slice(0, 4).map((img, idx) => (
                                    <img
                                        key={idx}
                                        className="thumb"
                                        src={`${apiUrl}${img}`}
                                        alt={`img-${idx}`}
                                    />
                                ))}

                                {order.images.length > 4 && (
                                    <div className="thumb-more">+{order.images.length - 4}</div>
                                )}
                            </div>
                        )}

                        {hasDescription && (
                            <div className="order-desc">
                                <span className="k">Описание</span>
                                <div className="v">{description}</div>
                            </div>
                        )}

                        {!isExpress && (
                            <OrderServiceDetails
                                order={order}
                            />
                        )}


                        {isSocialDiscountOrder && (
                            <div className="pensioner-order-notice">
        <span className="pensioner-order-notice__icon">
            %
        </span>

                                <div className="pensioner-order-notice__content">
            <span className="pensioner-order-notice__title">
                Льготный заказ
            </span>

                                    <span className="pensioner-order-notice__text">
                Заказ оформлен с подтверждённой
                социальной льготой. Комиссия
                исполнителя снижена вдвое:{" "}
                                        <strong>
                    {commissionPreview.discountedRubles} ₽
                                            {" "}вместо{" "}
                                            {commissionPreview.baseRubles} ₽
                </strong>.
            </span>
                                </div>
                            </div>
                        )}


                        <div className="cc-detail-customer">

                            <div className="cc-detail-customer__avatar">

                                <UserRound
                                    size={26}

                                    strokeWidth={1.7}

                                    aria-hidden="true"
                                />

                            </div>

                            <div className="cc-detail-customer__text">

                                <small>
                                    Заказчик
                                </small>

                                <strong>
                                    {creator.username ||
                                        "Пользователь"}
                                </strong>

                                <div className="cc-detail-customer__rating">

                                    <Star
                                        size={14}

                                        strokeWidth={1.9}

                                        aria-hidden="true"
                                    />

                                    <span>
                {creator.rating
                    ? Number(
                        creator.rating
                    ).toFixed(1)
                    : "Нет оценок"}
            </span>

                                </div>

                            </div>

                            <Link
                                to={`/complaints/${order.creatorId}`}

                                className="cc-detail-customer__complaints"

                                aria-label={
                                    `Жалобы (${creator.complaintsCount || 0})`
                                }
                            >
                                <FiAlertTriangle
                                    size={18}

                                    aria-hidden="true"
                                />

                                <span>
            {creator.complaintsCount || 0}
        </span>

                            </Link>

                        </div>

                        <div className="order-actions">
                            <Link
                                to={`/complaints/${order.creatorId}`}
                                className="btn btn-ghost-danger btn-inline complaint-btn"
                                aria-label={`Жалобы (${creator.complaintsCount || 0})`}
                            >
                                <FiAlertTriangle
                                    className="complaint-btn-icon"
                                    aria-hidden="true"
                                />

                                <span className="complaint-btn-count">
        {creator.complaintsCount || 0}
    </span>
                            </Link>

                            {isExpress && (
                                <ExpressRouteButtons
                                    order={order}
                                    navMode="toA"
                                    className="express-nav--detail"
                                    buttonClassName="btn btn-ghost express-nav-btn"
                                />
                            )}

                            {isExpress && Number(userId) === Number(order.creatorId) && (
                                <button
                                    className="btn btn-ghost"
                                    onClick={() => navigate("/active-orders?view=created")}
                                >
                                    Мои активные
                                </button>
                            )}
                        </div>
                    </li>
                </ul>

                {(canRequestRegular || canAcceptExpress) && (
                    <div className="cc-detail-footer">

                        <div className="cc-detail-footer__inner">

                            <div className="cc-detail-footer__price">

                                <strong>
                                    {isExpress
                                    ? `${Number(
                                        order.proposedSum ?? 0
                                    ).toLocaleString("ru-RU")} ₽`
                                    : formatOrderDisplayPrice(order)}
                                </strong>

                                <small>
                                    {getPaymentLabel(
                                        order.paymentType
                                    )}
                                </small>

                            </div>

                            {canRequestRegular && (
                                <Button
                                    fullWidth

                                    disabled={requestSubmitting}

                                    onClick={openRequestModal}
                                >
                                    Запросить выполнение
                                </Button>
                            )}

                            {canAcceptExpress && (
                                <Button
                                    fullWidth

                                    loading={acceptLoading}

                                    onClick={handleAcceptExpress}
                                >
                                    Принять
                                </Button>
                            )}

                        </div>

                    </div>
                )}

                <BottomSheet
                    open={requestModalOpen}

                    onClose={closeRequestModal}

                    title={
                hourlyRequest.quote
                    ? "Условия оплаты"
                    : "Запросить выполнение"
            }

                    busy={
                requestSubmitting ||
                hourlyRequest.loading
            }

                    dismissible={
                        !requestSubmitting &&
                        !hourlyRequest.loading
                    }

                    className="cc-order-request-sheet"

                    footer={
                        <Button
                            fullWidth

                            loading={
                                requestSubmitting ||
                                hourlyRequest.loading
                            }

                            disabled={
                                requestSubmitting ||
                                hourlyRequest.loading ||
                                !requestSum ||
                                (
                                    hourlyRequest.quote &&
                                    !hourlyRequest.ready
                                )
                            }

                            onClick={submitRequestFromModal}
                        >
                            {hourlyRequest.enabled &&
                                !hourlyRequest.quote
                                ? "Проверить тариф"
                                : "Отправить запрос"}
                        </Button>
                    }
                >
                    <div className="cc-order-request">

                        {!hourlyRequest.quote && (
                        <>
                        <label
                            className="cc-order-request__label"
                            htmlFor="detail-request-sum"
                        >
                            {hourlyRequest.enabled
                                ? "Стоимость минимального периода, ₽"
                                : "Ваша сумма, ₽"}
                        </label>

                        <div className="cc-order-request__price">

                            <input
                                id="detail-request-sum"

                                type="text"

                                inputMode="numeric"

                                pattern="[0-9]*"

                                value={requestSum}

                                onChange={handleRequestSumChange}

                                placeholder="0"

                                className="request-order-input"
                            />

                            <span>
                ₽
            </span>

                        </div>

                        <textarea
                            aria-label="Комментарий заказчику"

                            value={requestComment}

                            onChange={(event) =>
                                setRequestComment(
                                    event.target.value
                                )
                            }

                            placeholder="Комментарий заказчику (необязательно)"

                            className="request-order-textarea"

                            rows={2}

                            maxLength={500}
                        />

                        <RegularAdvanceTimeField
                            value={requestAvailableAt}

                            onChange={setRequestAvailableAt}
                        />

                        </>
                        )}

                        {hourlyRequest.quote && (
                            <div className="cc-hourly-request-step">
                                <HourlyRequestTerms
                                    agreement={
                                        hourlyRequest.quote.agreement
                                    }

                                    accepted={
                                        hourlyRequest.accepted
                                    }

                                    onAcceptedChange={
                                        hourlyRequest.setAccepted
                                    }

                                    disabled={
                                        requestSubmitting ||
                                        hourlyRequest.loading
                                    }
                                />

                                <button
                                    type="button"

                                    className="cc-hourly-request-back"

                                    disabled={requestSubmitting}

                                    onClick={hourlyRequest.reset}
                                >
                                    Изменить сумму
                                </button>
                            </div>
                        )}

                        {hourlyRequest.error && (
                            <p
                                role="alert"

                                className="cc-hourly-request-error"
                            >
                                {hourlyRequest.error}
                            </p>
                        )}


                    </div>

                </BottomSheet>

                <Modal
                    appElement={document.getElementById("root")}
                    isOpen={isModalOpen}
                    onRequestClose={closeModal}
                    contentLabel="Full Image Modal"
                    className="custom-modal order-photo-modal"
                    overlayClassName="custom-modal-overlay order-photo-overlay"
                    parentSelector={() => document.body}
                >
                    <div className="custom-modal-content">

                        <button
                            type="button"
                            onClick={closeModal}
                            className="custom-close-button"
                            aria-label="Закрыть фотографии"
                        >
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
            <TaxiVehicleGateModal
                data={vehicleGateModal}

                onClose={() =>
                    setVehicleGateModal(null)
                }

                onGoToProfile={() => {
                    setVehicleGateModal(null);

                    navigate(
                        "/profile?section=verification"
                    );
                }}
            />
        </div>
    );
};

export default OrderPage;