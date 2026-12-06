import OrderDocumentArchive from "../components/OrderDocumentArchive";
import OrderContractPreview from "../components/OrderContractPreview";
import {
    downloadOriginalContract,
} from "../utils/downloadOriginalContract";

import React, {useCallback, useEffect, useMemo, useState,} from "react";
import { Capacitor } from "@capacitor/core";
import { useParams } from "react-router-dom";
import axiosInstance from "../utils/axiosInstance";

import {
    getDisplayedPriceKopecks,
} from "../utils/orderDisplayPrice";
import OrderServiceDetails from "../components/OrderServiceDetails";
import "../styles/OrderHistotyPage.css";
import "../styles/OrderHistoryPageDark.css";
import "../styles/OrderHistoryModern.css";
import { BottomSheet, Button } from "../components/ui";
import { ChevronRight } from "lucide-react";

import {FiCheckCircle, FiFileText, FiNavigation, FiPackage, FiStar,} from "react-icons/fi";
import {FaCarSide, FaRegMoneyBillAlt,} from "react-icons/fa";
import {downloadLegacyContract,} from "../utils/downloadLegacyContract";
import useVerifiedAssignments from "../hooks/useVerifiedAssignments";
import VerifiedAssignmentCard from "../components/VerifiedAssignmentCard";
import VerifiedCompletionActCard from "../components/VerifiedCompletionActCard";
import EnsureCompletionActButton from "../components/EnsureCompletionActButton";


function formatCompletedDate(value) {
    if (!value) {
        return "Не указана";
    }

    const parsedDate =
        new Date(value);

    if (
        Number.isNaN(
            parsedDate.getTime()
        )
    ) {
        return "Не указана";
    }

    return parsedDate.toLocaleDateString(
        "ru-RU"
    );
}

function getCompletedTimestamp(order) {
    const timestamp =
        new Date(
            order.completedAt ||
            order.updatedAt ||
            order.createdAt ||
            0
        ).getTime();

    return Number.isFinite(timestamp)
        ? timestamp
        : 0;
}

function getReviewKey(order) {
    return `${order.orderType}:${order.id}`;
}

const OrderHistoryPage = () => {
    const { userId } = useParams();

    const platform = useMemo(() => {
        const params =
            new URLSearchParams(
                window.location.search
            );

        const forcedPlatform =
            params.get("platform");

        if (
            forcedPlatform === "ios"
        ) {
            return "ios";
        }

        if (
            forcedPlatform === "android"
        ) {
            return "android";
        }

        if (
            forcedPlatform === "web"
        ) {
            return "web";
        }

        const currentPlatform =
            Capacitor.getPlatform();

        if (
            currentPlatform === "ios"
        ) {
            return "ios";
        }

        if (
            currentPlatform === "android"
        ) {
            return "android";
        }

        return "web";
    }, []);

    const [selectedHistoryKey, setSelectedHistoryKey] =
        useState(null);

    const [regularOrders, setRegularOrders] =
        useState([]);

    const [expressOrders, setExpressOrders] =
        useState([]);

    const [
        myReviewedOrderKeys,
        setMyReviewedOrderKeys,
    ] = useState(
        () => new Set()
    );

    const [loading, setLoading] =
        useState(true);

    const [error, setError] =
        useState(null);

    const [
        reviewModalOpen,
        setReviewModalOpen,
    ] = useState(false);

    const [
        reviewOrder,
        setReviewOrder,
    ] = useState(null);

    const [
        reviewRating,
        setReviewRating,
    ] = useState(0);

    const [
        reviewText,
        setReviewText,
    ] = useState("");

    const [
        reviewSending,
        setReviewSending,
    ] = useState(false);



    const fetchCompletedOrders =
        useCallback(async () => {
            const [
                regularResult,
                expressResult,
            ] = await Promise.allSettled([
                axiosInstance.get(
                    `/orders/completed/${userId}`
                ),

                axiosInstance.get(
                    "/express/express-orders/me",
                    {
                        params: {
                            mode: "history",
                        },
                    }
                )
            ]);

            let regularError = null;
            let expressError = null;

            if (
                regularResult.status ===
                "fulfilled"
            ) {
                const loadedRegularOrders =
                    Array.isArray(
                        regularResult.value.data
                    )
                        ? regularResult.value.data
                        : [];

                setRegularOrders(
                    loadedRegularOrders.map(
                        (order) => ({
                            ...order,

                            orderType:
                                "regular",

                            completedAtRaw:
                            order.completedAt,

                            completedAtFormatted:
                                formatCompletedDate(
                                    order.completedAt
                                ),
                        })
                    )
                );
            } else {
                console.error(
                    "Ошибка загрузки обычной истории:",
                    regularResult.reason
                );

                regularError =
                    regularResult.reason;

                setRegularOrders([]);
            }

            if (
                expressResult.status ===
                "fulfilled"
            ) {
                const responseData =
                    expressResult.value.data;

                const loadedExpressOrders =
                    Array.isArray(
                        responseData?.orders
                    )
                        ? responseData.orders
                        : [];

                setExpressOrders(
                    loadedExpressOrders
                        .filter(
                            (order) =>
                                order.status ===
                                "completed"
                        )
                        .map(
                            (order) => ({
                                ...order,

                                orderType:
                                    "express",

                                completedAtRaw:
                                order.completedAt,

                                completedAtFormatted:
                                    formatCompletedDate(
                                        order.completedAt
                                    ),
                            })
                        )
                );
            } else {
                console.error(
                    "Ошибка загрузки истории экспресс-заказов:",
                    expressResult.reason
                );

                expressError =
                    expressResult.reason;

                setExpressOrders([]);
            }

            /*
             * Показываем общую ошибку только тогда,
             * когда не загрузился ни один тип заказов.
             */
            if (
                regularError &&
                expressError
            ) {
                throw (
                    regularError ||
                    expressError
                );
            }
        }, [userId]);

    const fetchMyReviews =
        useCallback(async () => {
            try {
                const response =
                    await axiosInstance.get(
                        "/auth/reviews/my"
                    );

                const reviews =
                    Array.isArray(
                        response.data?.reviews
                    )
                        ? response.data.reviews
                        : [];

                const reviewKeys =
                    new Set(
                        reviews.map(
                            (review) => {
                                const reviewOrderType =
                                    review.orderType ===
                                    "express"
                                        ? "express"
                                        : "regular";

                                return `${reviewOrderType}:${review.orderId}`;
                            }
                        )
                    );

                setMyReviewedOrderKeys(
                    reviewKeys
                );
            } catch (reviewError) {
                console.error(
                    "fetchMyReviews error:",
                    reviewError
                );
            }
        }, []);

    const loadHistory =
        useCallback(async () => {
            try {
                setLoading(true);
                setError(null);

                await Promise.all([
                    fetchCompletedOrders(),
                    fetchMyReviews(),
                ]);
            } catch (loadError) {
                console.error(
                    "Ошибка загрузки истории:",
                    loadError
                );

                setError(
                    loadError.response?.data
                        ?.message ||
                    "Не удалось загрузить историю заказов"
                );
            } finally {
                setLoading(false);
            }
        }, [
            fetchCompletedOrders,
            fetchMyReviews,
        ]);

    useEffect(() => {
        loadHistory();
    }, [loadHistory]);

    useEffect(() => {
        const onPullToRefresh =
            async (event) => {
                try {
                    setError(null);

                    await Promise.allSettled([
                        fetchCompletedOrders(),
                        fetchMyReviews(),
                    ]);
                } finally {
                    event.detail?.done?.();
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
        fetchCompletedOrders,
        fetchMyReviews,
    ]);

    const sortedOrders =
        useMemo(() => {
            return [
                ...regularOrders,
                ...expressOrders,
            ].sort(
                (firstOrder, secondOrder) =>
                    getCompletedTimestamp(
                        secondOrder
                    ) -
                    getCompletedTimestamp(
                        firstOrder
                    )
            );
        }, [
            regularOrders,
            expressOrders,
        ]);

    const {
        byOrderId: verifiedAssignments,
        actsByOrderId: verifiedActs,
        error: assignmentsError,
        refresh: refreshAssignments,
        loading: assignmentsLoading,
    } = useVerifiedAssignments(
        regularOrders
    );



    const canReview = (order) => {
        /*
         * Пока используем существующий review endpoint
         * только для обычных заказов.
         *
         * Для express понадобится убедиться, что
         * POST /auth/review принимает orderType:
         * "express" и ищет ExpressOrder.
         */
        if (
            order.orderType !== "regular"
        ) {
            return false;
        }

        return (
            order.status === "completed" &&
            Boolean(order.executorId) &&
            !myReviewedOrderKeys.has(
                getReviewKey(order)
            )
        );
    };

    const submitReview =
        async () => {
            if (!reviewOrder) {
                return;
            }

            if (
                reviewRating < 1 ||
                reviewRating > 5
            ) {
                alert(
                    "Поставьте оценку от 1 до 5"
                );

                return;
            }

            try {
                setReviewSending(true);

                await axiosInstance.post(
                    "/auth/review",
                    {
                        orderId:
                        reviewOrder.id,

                        rating:
                        reviewRating,

                        text:
                        reviewText,

                        orderType:
                        reviewOrder.orderType,
                    }
                );

                setMyReviewedOrderKeys(
                    (previousKeys) => {
                        const nextKeys =
                            new Set(
                                previousKeys
                            );

                        nextKeys.add(
                            getReviewKey(
                                reviewOrder
                            )
                        );

                        return nextKeys;
                    }
                );

                setReviewModalOpen(false);
                setReviewOrder(null);
                setReviewRating(0);
                setReviewText("");

                alert("Отзыв сохранён");
            } catch (submitError) {
                console.error(
                    "submitReview error:",
                    submitError
                );

                alert(
                    submitError.response
                        ?.data?.message ||
                    "Не удалось отправить отзыв"
                );
            } finally {
                setReviewSending(false);
            }
        };

    if (loading) {
        return (
            <div className="oh-state">
                Загрузка истории заказов…
            </div>
        );
    }

    if (error) {
        return (
            <div className="oh-state oh-state--error">
                Ошибка: {error}
            </div>
        );
    }

    return (
        <div
            className={[
                "oh-page",
                "cc-history-modern",
                `oh-page--${platform}`,
                "order-history-page",
                `order-history-page--${platform}`,
            ].join(" ")}
        >
            <div className="oh-shell">
                <div className="oh-header glass">
                    <div className="oh-title-row">
                        <h1 className="oh-title">
                            История заказов
                        </h1>

                        <span className="oh-count">
                            {sortedOrders.length}
                        </span>
                    </div>


                </div>

                {sortedOrders.length >
                0 ? (
                    <ul className="oh-list">
                        {sortedOrders.map(
                            (order) => {
                                const isExpress =
                                    order.orderType ===
                                    "express";

                                const orderKey =
                                    `${order.orderType}-${order.id}`;

                                const description =
                                    typeof order.description ===
                                    "string"
                                        ? order.description.trim()
                                        : "";

                                const hasDescription =
                                    description.length >
                                    0;

                                const hasContract =
                                    Boolean(order.contractPath);

                                const verifiedAssignment =
                                    !isExpress
                                        ? verifiedAssignments[
                                        String(order.id)
                                        ] || null
                                        : null;

                                const verifiedAct =
                                    !isExpress
                                        ? verifiedActs[
                                        String(order.id)
                                        ] || null
                                        : null;

                                const expressTitle =
                                    order.type ===
                                    "taxi"
                                        ? "Такси"
                                        : "Курьер";

                                const expressPrice =
                                    Number(
                                        order.totalPrice ||
                                        0
                                    );

                                const regularPriceKopecks =
                                    getDisplayedPriceKopecks(
                                        order
                                    );

                                const regularPrice =
                                    regularPriceKopecks == null
                                        ? null
                                        : regularPriceKopecks / 100;

                                const displayedPrice =
                                    isExpress
                                        ? expressPrice
                                        : regularPrice;

                                return (
                                    <li
                                        key={
                                            orderKey
                                        }
                                        className={[
                                            "oh-card",
                                            "glass",

                                            isExpress
                                                ? "oh-card--express"
                                                : "oh-card--regular",
                                        ].join(
                                            " "
                                        )}
                                    >
                                        <button
        type="button"
        className="cc-history-compact-button"
        aria-label={
            `${isExpress ? "Экспресс-заказ" : "Заказ"} №${order.id}, подробности`
        }
        onClick={() =>
            setSelectedHistoryKey(orderKey)
        }
    >
        <span className="cc-history-compact-icon">
            {isExpress
                ? order.type === "taxi"
                    ? <FaCarSide />
                    : <FiPackage />
                : <FiFileText />}
        </span>

        <span className="cc-history-compact-main">

            <span className="cc-history-compact-number">
                {isExpress ? "Экспресс-заказ" : "Заказ"}
                {" №"}{order.id}
            </span>

            <span className="cc-history-compact-description">
                {isExpress
                    ? expressTitle
                    : description ||
                        order.service?.name ||
                        order.subcategory?.name ||
                        order.category?.name ||
                        "Обычный заказ"}
            </span>

            <span className="cc-history-compact-meta">
                <span>
                    {Number(order.executorId) === Number(userId)
                        ? "Вы выполняли"
                        : Number(order.creatorId) === Number(userId)
                            ? "Вы заказывали"
                            : "Участник заказа"}
                </span>

                <span className="cc-history-meta-dot">
                    ·
                </span>

                <span>
                    {order.completedAtFormatted}
                </span>
            </span>

        </span>

        <span className="cc-history-compact-right">

            <strong>
                {displayedPrice == null
                    ? "—"
                    : `${displayedPrice.toLocaleString("ru-RU")} ₽`}
            </strong>

            <ChevronRight
                size={17}
                aria-hidden="true"
            />

        </span>

    </button>

    {selectedHistoryKey === orderKey && (
        <BottomSheet
            open={selectedHistoryKey === orderKey &&
                !reviewModalOpen}
            onClose={() => setSelectedHistoryKey(null)}
            title={
                `${isExpress ? "Экспресс-заказ" : "Заказ"} №${order.id}`
            }
            fullHeight
            nativeKeyboardLayout
            className="cc-history-order-sheet"
        >
            <div className="oh-page cc-history-modern cc-history-detail-theme">
                <div className="cc-history-detail-content">

                    <div className="cc-history-detail-role">
                        {Number(order.executorId) === Number(userId)
                            ? "Вы выполняли"
                            : Number(order.creatorId) === Number(userId)
                                ? "Вы заказывали"
                                : "Участник заказа"}
                    </div>

                    <div className="oh-card-head">
                                            <div className="oh-card-head-left">
                                                <div className="oh-order-title-line">


                                                    <span
                                                        className={[
                                                            "oh-order-type-badge",

                                                            isExpress
                                                                ? "oh-order-type-badge--express"
                                                                : "oh-order-type-badge--regular",
                                                        ].join(
                                                            " "
                                                        )}
                                                    >
                                                        {isExpress ? (
                                                            order.type ===
                                                            "taxi" ? (
                                                                <FaCarSide />
                                                            ) : (
                                                                <FiPackage />
                                                            )
                                                        ) : (
                                                            <FiFileText />
                                                        )}

                                                        {isExpress
                                                            ? expressTitle
                                                            : "Обычный"}
                                                    </span>
                                                </div>

                                                <div className="oh-meta">
                                                    <span className="oh-pill oh-pill--done">
                                                        <FiCheckCircle />

                                                        Завершён
                                                    </span>

                                                    <span className="oh-dot">
                                                        •
                                                    </span>

                                                    <span className="oh-muted">
                                                        Дата:{" "}
                                                        {
                                                            order.completedAtFormatted
                                                        }
                                                    </span>
                                                </div>
                                            </div>

                                            <div className="oh-price">
                                                <FaRegMoneyBillAlt />

                                                <span className="oh-price-val">
                                                    {
                                                        displayedPrice
                                                    }{" "}
                                                    ₽
                                                </span>
                                            </div>
                                        </div>

                                        {isExpress ? (
                                            <div className="oh-express-route">
                                                <div className="oh-route-point">
                                                    <div className="oh-route-point__icon oh-route-point__icon--from">
                                                        A
                                                    </div>

                                                    <div className="oh-route-point__content">
                                                        <span className="oh-k">
                                                            Откуда
                                                        </span>

                                                        <span className="oh-v">
                                                            {order.fromAddress ||
                                                                "—"}
                                                        </span>
                                                    </div>
                                                </div>

                                                <div className="oh-route-divider">
                                                    <FiNavigation />
                                                </div>

                                                <div className="oh-route-point">
                                                    <div className="oh-route-point__icon oh-route-point__icon--to">
                                                        B
                                                    </div>

                                                    <div className="oh-route-point__content">
                                                        <span className="oh-k">
                                                            Куда
                                                        </span>

                                                        <span className="oh-v">
                                                            {order.toAddress ||
                                                                "—"}
                                                        </span>
                                                    </div>
                                                </div>
                                            </div>
                                        ) : (
                                            <div className="oh-grid">
                                                <div className="oh-kv">
                                                    <span className="oh-k">
                                                        Категория
                                                        /
                                                        услуга
                                                    </span>

                                                    <span className="oh-v">
                                                        {[
                                                                order
                                                                    .category
                                                                    ?.name,

                                                                order
                                                                    .subcategory
                                                                    ?.name,

                                                                order
                                                                    .service
                                                                    ?.name,
                                                            ]
                                                                .filter(
                                                                    Boolean
                                                                )
                                                                .join(
                                                                    " • "
                                                                ) ||
                                                            "—"}
                                                    </span>
                                                </div>

                                                <div className="oh-kv">
                                                    <span className="oh-k">
                                                        Адрес
                                                    </span>

                                                    <span className="oh-v">
                                                        {order.address ||
                                                            "—"}
                                                    </span>
                                                </div>
                                            </div>
                                        )}

                                        {isExpress && (
                                            <div className="oh-grid oh-grid--express-meta">
                                                <div className="oh-kv">
                                                    <span className="oh-k">
                                                        Тип
                                                        заказа
                                                    </span>

                                                    <span className="oh-v">
                                                        {expressTitle}
                                                    </span>
                                                </div>

                                                <div className="oh-kv">
                                                    <span className="oh-k">
                                                        Способ
                                                        оплаты
                                                    </span>

                                                    <span className="oh-v">
                                                        {order.paymentType ===
                                                        "cash"
                                                            ? "Наличные"
                                                            : order.paymentType ===
                                                            "guarantee"
                                                                ? "Безопасная оплата"
                                                                : "—"}
                                                    </span>
                                                </div>

                                                {order.distanceKm !=
                                                    null && (
                                                        <div className="oh-kv">
                                                        <span className="oh-k">
                                                            Расстояние
                                                        </span>

                                                            <span className="oh-v">
                                                            {
                                                                order.distanceKm
                                                            }{" "}
                                                                км
                                                        </span>
                                                        </div>
                                                    )}

                                                {order.estimatedTimeMin !=
                                                    null && (
                                                        <div className="oh-kv">
                                                        <span className="oh-k">
                                                            Время
                                                            в
                                                            пути
                                                        </span>

                                                            <span className="oh-v">
                                                            {
                                                                order.estimatedTimeMin
                                                            }{" "}
                                                                мин.
                                                        </span>
                                                        </div>
                                                    )}
                                            </div>
                                        )}

                                        {hasDescription && (
                                            <div className="oh-kv oh-kv--wide oh-description-box">
                                                <div className="oh-desc-head">
                                                    <span className="oh-k">
                                                        Описание
                                                    </span>


                                                </div>

                                                <span
                                                    className="oh-v oh-desc"
                                                >
                                                    {
                                                        description
                                                    }
                                                </span>
                                            </div>
                                        )}

                                        {!isExpress && (
        <div className="oh-kv">
            <span className="oh-k">
                Способ оплаты
            </span>

            <span className="oh-v">
                {order.paymentType === "cash"
                    ? "Наличные"
                    : order.paymentType === "guarantee"
                        ? "Безопасная оплата"
                        : order.paymentType === "installments"
                            ? "Рассрочка"
                            : "—"}
            </span>
        </div>
    )}

    <div className="oh-grid oh-participants-grid">
                                            <div className="oh-kv">
                                                <span className="oh-k">
                                                    ID
                                                    заказчика
                                                </span>

                                                <span className="oh-v">
                                                    {order.creatorId ||
                                                        "—"}
                                                </span>
                                            </div>

                                            <div className="oh-kv">
                                                <span className="oh-k">
                                                    ID
                                                    исполнителя
                                                </span>

                                                <span className="oh-v">
                                                    {order.executorId ||
                                                        "—"}
                                                </span>
                                            </div>
                                        </div>

                                        {!isExpress && (
                                            <OrderServiceDetails order={order} />
                                        )}


{!isExpress &&
    (hasContract || verifiedAssignment || verifiedAct ||
        order.status === "completed") && (

    <details className="cc-history-documents">

        <summary>

            <span className="cc-history-documents-icon">
                <FiFileText
                    size={21}
                    aria-hidden="true"
                />
            </span>

            <span className="cc-history-documents-text">

                <strong>
                    Документы заказа
                </strong>

                <small>
                    Договоры, соглашения, акты и подтверждения
                </small>

            </span>

            <span
                className="cc-history-documents-chevron"
                aria-hidden="true"
            />

        </summary>

        <div className="cc-history-documents-content">

            {hasContract && (
                <OrderContractPreview
                    orderId={order.id}
                    available
                    title="Договор по заказу"
                />
            )}

            {hasContract && verifiedAssignment && (
                <OrderContractPreview
                    orderId={order.id}
                    available
                    title="Первоначальный договор"
                    documentPath={`/api/orders/${order.id}/original-contract-file`}
                    filename={`original_contract_${order.id}.pdf`}
                />
            )}



            <VerifiedAssignmentCard
                assignment={verifiedAssignment}
                onSigned={refreshAssignments}
            />

            <VerifiedCompletionActCard
                act={verifiedAct}
                onRevision={refreshAssignments}
            />

            <OrderDocumentArchive
                orderId={order.id}
                excludeIds={[
                    verifiedAssignment?.id,
                    verifiedAct?.id,
                ]}
            />

            {!verifiedAct &&
                !assignmentsLoading &&
                !assignmentsError &&
                order.status === "completed" &&
                verifiedAssignment?.status === "fully_signed" &&
                verifiedAssignment?.fullySignedAt && (
                    <EnsureCompletionActButton
                        orderId={order.id}
                        onCreated={refreshAssignments}
                    />
                )}


        </div>

    </details>
)}


                                        <div className="oh-actions">
                                            {!isExpress &&
                                                hasContract &&
                                                !assignmentsLoading && (
                                                    <>
                                                        <button
                                                            type="button"
                                                            className="btn btn-ghost"
                                                            onClick={async (event) => {
                                                                event.stopPropagation();

                                                                try {
                                                                    await downloadLegacyContract(
                                                                        order.id
                                                                    );
                                                                } catch (error) {
                                                                    window.alert(
                                                                        error.message ||
                                                                        "Не удалось скачать договор"
                                                                    );
                                                                }
                                                            }}
                                                        >
                                                            <FiFileText />
                                                            Скачать договор (PDF)
                                                        </button>

                                                        {verifiedAssignment && (
                                                            <button
                                                                type="button"
                                                                className="btn btn-ghost"
                                                                onClick={async (event) => {
                                                                    event.stopPropagation();

                                                                    try {
                                                                        await downloadOriginalContract(
                                                                            order.id
                                                                        );
                                                                    } catch (error) {
                                                                        window.alert(
                                                                            error.message ||
                                                                            "Не удалось скачать первоначальный договор"
                                                                        );
                                                                    }
                                                                }}
                                                            >
                                                                <FiFileText />
                                                                Скачать первоначальный договор (PDF)
                                                            </button>
                                                        )}
                                                    </>
                                                )}

                                            {canReview(
                                                order
                                            ) ? (
                                                <button
                                                    type="button"
                                                    className="btn btn-primary"
                                                    onClick={() => {
                                                        setReviewOrder(
                                                            order
                                                        );

                                                        setReviewRating(
                                                            0
                                                        );

                                                        setReviewText(
                                                            ""
                                                        );

                                                        setReviewModalOpen(
                                                            true
                                                        );
                                                    }}
                                                >
                                                    <FiStar />

                                                    Оставить
                                                    отзыв
                                                </button>
                                            ) : (
                                                <span className="oh-pill oh-pill--muted">
                                                    <FiCheckCircle />

                                                    {isExpress
                                                        ? "Экспресс-заказ завершён"
                                                        : "Отзыв сохранён"}
                                                </span>
                                            )}
                                        </div>
                                                    </div>
            </div>
        </BottomSheet>
    )}
</li>
                                );
                            }
                        )}
                    </ul>
                ) : (
                    <div className="oh-empty glass">
                        <div className="oh-empty-title">
                            Пока пусто
                        </div>

                        <div className="oh-empty-sub">
                            Завершённых обычных и
                            экспресс-заказов ещё нет.
                        </div>
                    </div>
                )}
            </div>

            {assignmentsError && (
                <div
                    className="cc-verified-contracts-alert"
                    role="alert"
                >
        <span>
            Не удалось загрузить сведения
            о подтверждённых договорах.
        </span>

                    <button
                        type="button"
                        onClick={refreshAssignments}
                    >
                        Повторить
                    </button>
                </div>
            )}


<BottomSheet
    open={reviewModalOpen && Boolean(reviewOrder)}

    onClose={() => {
        if (!reviewSending) {
            setReviewModalOpen(false);
        }
    }}

    title={
        reviewOrder
            ? `Отзыв по заказу №${reviewOrder.id}`
            : "Отзыв по заказу"
    }

    busy={reviewSending}

    className="cc-history-review-sheet"

    footer={
        <Button
            fullWidth

            loading={reviewSending}

            disabled={
                reviewSending ||
                reviewRating === 0
            }

            onClick={submitReview}
        >
            {reviewSending
                ? "Отправляем…"
                : "Отправить отзыв"}
        </Button>
    }
>
    <div className="cc-history-review">

        <h3>
            Как прошёл заказ?
        </h3>

        <div className="oh-stars">

            {[1, 2, 3, 4, 5].map((star) => (
                <button
                    key={star}

                    type="button"

                    className={[
                        "oh-star",
                        star <= reviewRating
                            ? "selected"
                            : "",
                    ].filter(Boolean).join(" ")}

                    onClick={() =>
                        setReviewRating(star)
                    }

                    aria-label={`Поставить ${star}`}

                    aria-pressed={reviewRating === star}

                    disabled={reviewSending}
                >
                    <FiStar aria-hidden="true" />
                </button>
            ))}

        </div>

        <div className="cc-history-rating-label">

            {[
                "Выберите оценку",
                "Очень плохо",
                "Плохо",
                "Удовлетворительно",
                "Хорошо",
                "Отлично",
            ][reviewRating]}

        </div>

        <textarea
            className="oh-textarea"

            value={reviewText}

            onChange={(event) =>
                setReviewText(event.target.value)
            }

            rows={4}

            placeholder="Комментарий (необязательно)"

            aria-label="Комментарий к отзыву"

            disabled={reviewSending}
        />

        <button
            type="button"

            className="cc-history-review-clear"

            onClick={() =>
                setReviewText("")
            }

            disabled={reviewSending}
        >
            Очистить
        </button>

    </div>
</BottomSheet>

        </div>
    );
};

export default OrderHistoryPage;
