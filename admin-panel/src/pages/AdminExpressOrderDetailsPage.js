import { getAdminAccessToken } from "../utils/adminSession";
import React, { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import axios from "axios";
import AdminOrderDetailsNav from "../components/AdminOrderDetailsNav";
import AdminOrderLogs from "../components/AdminOrderLogs";
import {
    OrderDataCard,
    OrderDataField,
    OrderOverview,
    OrderParticipants,
    OrderRoute,
    orderDate,
    orderValue,
} from "../components/AdminOrderData";

import "../styles/AdminExpressOrderDetailsPage.css";
import DisputeEvidenceGallery from "../components/DisputeEvidenceGallery";

const apiUrl = process.env.REACT_APP_API_URL;

function AdminExpressOrderDetailsPage() {
    const { id } = useParams();
    const token = getAdminAccessToken();

    const [order, setOrder] = useState(null);
    const [activeTab, setActiveTab] = useState("data");
    const [logs, setLogs] = useState([]);
    const [loading, setLoading] = useState(true);
    const [logsLoading, setLogsLoading] = useState(false);
    const [error, setError] = useState("");
    const [logsError, setLogsError] = useState("");
    const [disputes, setDisputes] =
        useState([]);

    const [
        disputesLoading,
        setDisputesLoading,
    ] = useState(false);

    const [
        disputesError,
        setDisputesError,
    ] = useState("");

    const [orderActionLoading, setOrderActionLoading] = useState(false);

    useEffect(() => {
        if (!token) {
            setError("Нет токена авторизации");
            setLoading(false);
            return;
        }

        axios
            .get(`${apiUrl}/api/admin/express-orders/${id}`, {
                headers: { Authorization: `Bearer ${token}` },
            })
            .then((response) => {
                setOrder(response.data);
                setLoading(false);
            })
            .catch((err) => {
                console.error("Ошибка загрузки express-заказа:", err);
                setError(err.response?.data?.message || "Ошибка загрузки express-заказа");
                setLoading(false);
            });
    }, [id, token]);

    useEffect(() => {
        if (!token || !id) {
            return;
        }

        setDisputesLoading(true);

        axios
            .get(
                `${apiUrl}/api/admin/disputes`,
                {
                    headers: {
                        Authorization:
                            `Bearer ${token}`,
                    },

                    params: {
                        orderType:
                            "express",

                        orderId:
                        id,
                    },
                }
            )
            .then((res) => {
                setDisputes(
                    Array.isArray(
                        res.data?.disputes
                    )
                        ? res.data.disputes
                        : []
                );

                setDisputesError("");
            })
            .catch((err) => {
                console.error(
                    "Ошибка загрузки споров express-заказа:",
                    err
                );

                setDisputesError(
                    err.response?.data
                        ?.message ||
                    "Ошибка загрузки споров"
                );
            })
            .finally(() => {
                setDisputesLoading(false);
            });

    }, [id, token]);

    useEffect(() => {
        if (!token) return;

        setLogsLoading(true);

        axios
            .get(`${apiUrl}/api/admin/express-orders/${id}/logs`, {
                headers: { Authorization: `Bearer ${token}` },
            })
            .then((res) => {
                setLogs(res.data?.rows || []);
                setLogsError("");
                setLogsLoading(false);
            })
            .catch((err) => {
                console.error("Ошибка загрузки логов express-заказа:", err);
                setLogsError(err.response?.data?.message || "Ошибка загрузки логов");
                setLogsLoading(false);
            });
    }, [id, token]);

    const getStatusClass = (status) => {
        switch (status) {
            case "created":
                return "status-badge pending";
            case "accepted":
                return "status-badge active";
            case "on_the_way_to_A":
                return "status-badge active";
            case "arrived_at_A":
                return "status-badge active";
            case "in_progress":
                return "status-badge active";
            case "completed":
                return "status-badge completed";
            case "cancelled":
                return "status-badge cancelled";
            default:
                return "status-badge";
        }
    };

    const getTypeLabel = (type) => {
        if (type === "taxi") return "Такси";
        if (type === "courier") return "Курьер";
        return type || "—";
    };

    const getDisputeReasonLabel = (
        reasonCode
    ) => {
        const labels = {
            work_not_done:
                "Работа не выполнена",

            poor_quality:
                "Низкое качество",

            missed_deadline:
                "Нарушены сроки",

            wrong_price:
                "Проблема со стоимостью",

            rude_behavior:
                "Некорректное поведение",

            executor_no_show:
                "Исполнитель не приехал",

            executor_late:
                "Исполнитель сильно опоздал",

            damaged_property:
                "Повреждение имущества или груза",

            service_problem:
                "Проблема с поездкой или доставкой",

            customer_no_show:
                "Заказчик не появился",

            customer_unreachable:
                "Не удаётся связаться с заказчиком",

            wrong_address:
                "Неверный адрес или маршрут",

            order_mismatch:
                "Условия заказа не соответствуют описанию",

            payment_problem:
                "Проблема с оплатой",

            unsafe_situation:
                "Небезопасная ситуация",

            other:
                "Другое",
        };

        return labels[reasonCode] ||
            reasonCode ||
            "—";
    };

    const getDisputeStatusLabel = (
        status
    ) => {
        const labels = {
            open:
                "Открыт",

            in_review:
                "В работе",

            waiting_creator:
                "Ожидается заказчик",

            waiting_executor:
                "Ожидается исполнитель",

            resolved:
                "Решён",

            closed:
                "Закрыт",
        };

        return labels[status] ||
            status ||
            "—";
    };

    const getDisputeRoleLabel = (
        role
    ) => {
        if (role === "creator") {
            return "Заказчик";
        }

        if (role === "executor") {
            return "Исполнитель";
        }

        return role || "—";
    };

    const deleteOrder = async () => {
        if (!window.confirm("Скрыть экспресс-заказ?")) return;

        try {
            setOrderActionLoading(true);

            const res = await axios.delete(
                `${apiUrl}/api/admin/express-orders/${id}`,
                {
                    headers: {
                        Authorization: `Bearer ${token}`,
                    },
                }
            );

            if (res.data?.order) {
                setOrder(res.data.order);
            }

            alert("Экспресс-заказ скрыт");
        } catch (error) {
            alert(
                error.response?.data?.message ||
                "Не удалось скрыть экспресс-заказ"
            );
        } finally {
            setOrderActionLoading(false);
        }
    };

    const restoreOrder = async () => {
        if (!window.confirm("Восстановить экспресс-заказ?")) return;

        try {
            setOrderActionLoading(true);

            const res = await axios.patch(
                `${apiUrl}/api/admin/express-orders/${id}/restore`,
                {},
                {
                    headers: {
                        Authorization: `Bearer ${token}`,
                    },
                }
            );

            if (res.data?.order) {
                setOrder(res.data.order);
            }

            alert("Экспресс-заказ восстановлен");
        } catch (error) {
            alert(
                error.response?.data?.message ||
                "Не удалось восстановить экспресс-заказ"
            );
        } finally {
            setOrderActionLoading(false);
        }
    };

    if (loading) {
        return (
            <div className="express-details-container aod-page">
                <h2>Детали экспресс-заказа</h2>
                <p className="page-message">Загрузка...</p>
            </div>
        );
    }

    if (error) {
        return (
            <div className="express-details-container aod-page">
                <h2>Детали экспресс-заказа</h2>
                <p className="page-message error">{error}</p>
            </div>
        );
    }

    if (!order) {
        return (
            <div className="express-details-container aod-page">
                <h2>Детали экспресс-заказа</h2>
                <p className="page-message">Заказ не найден</p>
            </div>
        );
    }

    const canHideOrder =
        order.status === "created" &&
        order.executorId == null;

    return (
        <div className="express-details-container aod-page">

            <AdminOrderDetailsNav
                activeTab={activeTab}
                onChange={setActiveTab}
                express
            />

            <h2>Детали экспресс-заказа #{order.id}</h2>

            <div
                className="ad-data-layout aod-panel"
                hidden={activeTab !== "data"}
            >
                <OrderOverview
                    title={getTypeLabel(order.type)}
                    status={order.status}
                    statusClass={getStatusClass(order.status)}
                    price={orderValue(order.totalPrice, " ₽")}
                    payment={order.paymentType}
                    createdAt={order.created_at || order.createdAt}
                >
                    {order.adminDeleted && (
                        <span className="ad-hidden-status">
                            Удалён админом
                        </span>
                    )}

                    {!order.adminDeleted &&
                        order.creatorHidden && (
                            <span className="ad-hidden-status">
                                Скрыт пользователем
                            </span>
                        )}
                </OrderOverview>

                <OrderParticipants order={order} />

                <OrderDataCard title="Маршрут">
                    <OrderRoute
                        from={order.fromAddress}
                        to={order.toAddress}
                    />

                    <OrderDataField label="Расстояние">
                        {orderValue(order.distanceKm, " км")}
                    </OrderDataField>

                    <OrderDataField label="Оценка времени">
                        {orderValue(order.estimatedTimeMin, " мин")}
                    </OrderDataField>
                </OrderDataCard>

                <OrderDataCard title="Финансы">
                    <OrderDataField label="Итоговая стоимость">
                        {orderValue(order.totalPrice, " ₽")}
                    </OrderDataField>

                    <OrderDataField label="Базовая цена">
                        {orderValue(order.basePrice, " ₽")}
                    </OrderDataField>

                    <OrderDataField label="Цена за км">
                        {orderValue(order.pricePerKm, " ₽")}
                    </OrderDataField>

                    <OrderDataField label="Статус сделки">
                        {order.dealStatus || "—"}
                    </OrderDataField>
                </OrderDataCard>

                <OrderDataCard title="Параметры заказа">
                    <OrderDataField label="Подкатегория">
                        {order.subcategory || "—"}
                    </OrderDataField>

                    <OrderDataField label="Описание" full>
                        {order.description || "—"}
                    </OrderDataField>
                </OrderDataCard>

                <OrderDataCard title="Время выполнения">
                    <OrderDataField label="Прибыл в А">
                        {orderDate(order.arrivedAt)}
                    </OrderDataField>

                    <OrderDataField label="Начал выполнение">
                        {orderDate(order.startedAt)}
                    </OrderDataField>

                    <OrderDataField label="Завершён">
                        {orderDate(order.completedAt)}
                    </OrderDataField>
                </OrderDataCard>

                <OrderDataCard title="Дополнительные данные">
                    <details className="ad-details">
                        <summary>Координаты маршрута</summary>

                        <OrderDataField label="Координаты точки A">
                            {order.fromLat != null &&
                             order.fromLng != null
                                ? `${order.fromLat}, ${order.fromLng}`
                                : "—"}
                        </OrderDataField>

                        <OrderDataField label="Координаты точки B">
                            {order.toLat != null &&
                             order.toLng != null
                                ? `${order.toLat}, ${order.toLng}`
                                : "—"}
                        </OrderDataField>
                    </details>
                </OrderDataCard>

                {(order.adminDeleted ||
                    order.creatorHidden ||
                    canHideOrder) && (
                    <OrderDataCard title="Управление заказом">
                        <div className="ad-actions">
                            {order.adminDeleted ||
                            order.creatorHidden ? (
                                <button
                                    className="restore-button"
                                    onClick={restoreOrder}
                                    disabled={orderActionLoading}
                                >
                                    {orderActionLoading
                                        ? "Восстанавливаем..."
                                        : "Восстановить"}
                                </button>
                            ) : canHideOrder ? (
                                <button
                                    className="delete-button"
                                    onClick={deleteOrder}
                                    disabled={orderActionLoading}
                                >
                                    {orderActionLoading
                                        ? "Скрываем..."
                                        : "Скрыть заказ"}
                                </button>
                            ) : null}
                        </div>
                    </OrderDataCard>
                )}
            </div>

            <div className="express-card aod-panel" hidden={activeTab !== "disputes"}>
                <h3>Споры и проблемы</h3>

                {disputesLoading && (
                    <p className="page-message">
                        Загрузка споров...
                    </p>
                )}

                {disputesError && (
                    <p className="page-message error">
                        {disputesError}
                    </p>
                )}

                {!disputesLoading &&
                    !disputesError &&
                    disputes.length === 0 && (
                        <p className="page-message">
                            По этому экспресс-заказу
                            споров нет
                        </p>
                    )}

                {!disputesLoading &&
                    !disputesError &&
                    disputes.map((dispute) => (
                        <div
                            key={dispute.id}
                            className="admin-dispute-box"
                        >
                            <div className="express-info-grid">

                                <div className="info-item">
                        <span className="info-label">
                            Спор
                        </span>

                                    <span className="info-value">
                            #{dispute.id}
                        </span>
                                </div>

                                <div className="info-item">
                        <span className="info-label">
                            Статус
                        </span>

                                    <span className="info-value">
                            {getDisputeStatusLabel(
                                dispute.status
                            )}
                        </span>
                                </div>

                                <div className="info-item">
                        <span className="info-label">
                            Открыл
                        </span>

                                    <span className="info-value">
                            {getDisputeRoleLabel(
                                dispute.openedByRole
                            )}

                                        {dispute.openedById
                                            ? ` #${dispute.openedById}`
                                            : ""}
                        </span>
                                </div>

                                <div className="info-item">
                        <span className="info-label">
                            Дата
                        </span>

                                    <span className="info-value">
                            {dispute.createdAt
                                ? new Date(
                                    dispute.createdAt
                                ).toLocaleString()
                                : "—"}
                        </span>
                                </div>

                                <div className="info-item info-item-full">
                        <span className="info-label">
                            Категория
                        </span>

                                    <span className="info-value">
                            {getDisputeReasonLabel(
                                dispute.reasonCode
                            )}
                        </span>
                                </div>

                                <div className="info-item info-item-full">
                        <span className="info-label">
                            Причина
                        </span>

                                    <span className="info-value">
                            {dispute.reason ||
                                "—"}
                        </span>
                                </div>

                                <div className="info-item info-item-full">
                        <span className="info-label">
                            Описание
                        </span>

                                    <span className="info-value">
                            {dispute.description ||
                                "—"}
                        </span>
                                </div>

                                {dispute.resolution && (
                                    <div className="info-item info-item-full">
                            <span className="info-label">
                                Решение
                            </span>

                                        <span className="info-value">
                                {dispute.resolution}
                            </span>
                                    </div>
                                )}
                            </div>
                            <DisputeEvidenceGallery
                                dispute={dispute}
                                token={token}
                            />
                        </div>
                    ))}
            </div>

            <div className="express-card aod-panel" hidden={activeTab !== "logs"}>
                <AdminOrderLogs
                    order={order}
                    logs={logs}
                    loading={logsLoading}
                    error={logsError}
                />
            </div>
        </div>
    );
}

export default AdminExpressOrderDetailsPage;
