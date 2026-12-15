import { getAdminAccessToken } from "../utils/adminSession";
import React, { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import axios from "axios";
import "../styles/UserOrdersPage.css";
import {
    FiSearch, FiChevronRight, FiAlertCircle,
    FiClipboard, FiTruck,
} from "react-icons/fi";
import "../styles/AdminOrdersList.css";

const apiUrl = process.env.REACT_APP_API_URL;

function OrdersPage() {
    const [regularOrders, setRegularOrders] = useState([]);
    const [expressOrders, setExpressOrders] = useState([]);
    const [searchQuery, setSearchQuery] = useState("");
    const [searchParams, setSearchParams] = useSearchParams();

    const activeTab = searchParams.get("type") === "express"
        ? "express"
        : "regular";
    const [statusFilter, setStatusFilter] = useState("all");
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);

    const token = getAdminAccessToken();
    const navigate = useNavigate();

    const renderVisibilityBadge = (order) => {
        if (order.adminDeleted) {
            return (
                <span className="admin-order-visibility-badge admin-deleted">
                Удалён админом
            </span>
            );
        }

        if (order.creatorHidden) {
            return (
                <span className="admin-order-visibility-badge creator-hidden">
                Скрыт пользователем
            </span>
            );
        }

        return (
            <span className="admin-order-visibility-badge visible">
            Видимый
        </span>
        );
    };

    useEffect(() => {
        const fetchAll = async () => {
            try {
                const [regularRes, expressRes] = await Promise.all([
                    axios.get(`${apiUrl}/api/admin/orders`, {
                        headers: { Authorization: `Bearer ${token}` },
                    }),
                    axios.get(`${apiUrl}/api/admin/express-orders`, {
                        headers: { Authorization: `Bearer ${token}` },
                    }),
                ]);

                setRegularOrders(Array.isArray(regularRes.data) ? regularRes.data : []);
                setExpressOrders(Array.isArray(expressRes.data) ? expressRes.data : []);
                setLoading(false);
            } catch (error) {
                console.error("Ошибка загрузки заказов", error);
                setError("Не удалось загрузить заказы");
                setLoading(false);
            }
        };

        fetchAll();
    }, [token]);

    const filteredRegularOrders = useMemo(() => {
        if (!searchQuery.trim()) return regularOrders;
        return regularOrders.filter((order) =>
            order.id.toString().includes(searchQuery.toLowerCase())
        );
    }, [regularOrders, searchQuery]);

    const filteredExpressOrders = useMemo(() => {
        if (!searchQuery.trim()) return expressOrders;
        return expressOrders.filter((order) =>
            order.id.toString().includes(searchQuery.toLowerCase())
        );
    }, [expressOrders, searchQuery]);

    const handleSearch = (e) => {
        setSearchQuery(e.target.value);
    };

    const handleOrderDetails = (orderId) => {
        navigate(`/orders/${orderId}`);
    };

    const handleExpressOrderDetails = (orderId) => {
        navigate(`/express-orders/${orderId}`);
    };

    const renderDisputeBadge = (order) => {
        const dispute = order.activeDispute;

        if (!dispute) {
            return <span className="admin-dispute-badge none">Нет спора</span>;
        }

        return (
            <span className={`admin-dispute-badge ${dispute.status || "open"}`}>
                Спор открыт
            </span>
        );
    };

    const getStatusClass = (status) => {
        switch (status) {
            case "pending":
                return "status-badge pending";
            case "active":
                return "status-badge active";
            case "completed":
                return "status-badge completed";
            case "cancelled":
                return "status-badge cancelled";
            case "expired":
                return "status-badge expired";
            case "pending_payment":
                return "status-badge pending-payment";
            case "created":
                return "status-badge pending";
            case "accepted":
                return "status-badge active";
            case "on_the_way_to_A":
                return "status-badge active";
            case "arrived_at_A":
                return "status-badge active";
            case "waiting_at_A":
            case "picked_up":
            case "in_progress":
                return "status-badge active";
            default:
                return "status-badge";
        }
    };

    const getExpressTypeLabel = (type) => {
        if (type === "taxi") return "Такси";
        if (type === "courier") return "Курьер";
        return type || "—";
    };

    if (loading) {
        return (
            <div className="orders-container">
                <h1>Заказы</h1>
                <p className="orders-message">Загрузка...</p>
            </div>
        );
    }

    if (error) {
        return (
            <div className="orders-container">
                <h1>Заказы</h1>
                <p className="orders-message error">{error}</p>
            </div>
        );
    }

    const statusLabels = {
        pending: "Ожидает исполнителя",
        pending_payment: "Ожидает оплаты",
        active: "В работе",
        completed: "Завершён",
        cancelled: "Отменён",
        expired: "Истёк",
        created: "Создан",
        accepted: "Принят",
        on_the_way_to_A: "Едет к заказчику",
        arrived_at_A: "Прибыл",
        waiting_at_A: "Ожидает",
        picked_up: "Получен",
        in_progress: "Выполняется",
    };

    const sourceOrders = activeTab === "regular"
        ? filteredRegularOrders
        : filteredExpressOrders;

    const availableStatuses = [
        ...new Set(sourceOrders.map(order => order.status))
    ].filter(Boolean);

    const currentOrders = sourceOrders.filter(order => {
        if (statusFilter === "all") return true;
        if (statusFilter === "disputes") return !!order.activeDispute;

        return order.status === statusFilter;
    });

    function changeTab(tab) {
        setSearchParams(
            tab === "express" ? { type: "express" } : {}
        );
        setStatusFilter("all");
    }

    function formatDate(value) {
        const date = new Date(value);

        if (!value || Number.isNaN(date.getTime())) {
            return "—";
        }

        return date.toLocaleString("ru-RU", {
            day: "2-digit",
            month: "2-digit",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit",
        });
    }

    return (
        <div className="orders-container ao-page">
            <h1 className="ao-title">Заказы</h1>

            <div className="orders-tabs ao-tabs">
                <button
                    type="button"
                    className={`orders-tab-button ${
                        activeTab === "regular" ? "active" : ""
                    }`}
                    aria-pressed={activeTab === "regular"}
                    onClick={() => changeTab("regular")}
                >
                    Обычные
                </button>

                <button
                    type="button"
                    className={`orders-tab-button ${
                        activeTab === "express" ? "active" : ""
                    }`}
                    aria-pressed={activeTab === "express"}
                    onClick={() => changeTab("express")}
                >
                    Экспресс
                </button>
            </div>

            <label className="ao-search">
                <FiSearch aria-hidden="true" />

                <input
                    type="search"
                    aria-label="Поиск заказа"
                    placeholder={
                        activeTab === "regular"
                            ? "Поиск по ID обычного заказа"
                            : "Поиск по ID экспресс-заказа"
                    }
                    value={searchQuery}
                    onChange={handleSearch}
                />
            </label>

            <div className="ao-filter-row">
                <span>Найдено: {currentOrders.length}</span>

                <select
                    aria-label="Фильтр заказов"
                    value={statusFilter}
                    onChange={event =>
                        setStatusFilter(event.target.value)
                    }
                >
                    <option value="all">Все статусы</option>

                    {activeTab === "regular" && (
                        <option value="disputes">
                            Открытые споры
                        </option>
                    )}

                    {availableStatuses.map(status => (
                        <option key={status} value={status}>
                            {statusLabels[status] || status}
                        </option>
                    ))}
                </select>
            </div>

            {!currentOrders.length ? (
                <div className="ao-empty">
                    <FiClipboard aria-hidden="true" />
                    <p>Нет заказов.</p>
                </div>
            ) : (
                <div className="ao-list">
                    {currentOrders.map(order => {
                        const express = activeTab === "express";

                        const title = express
                            ? getExpressTypeLabel(order.type)
                            : order.service?.name ||
                                order.subcategory?.name ||
                                "Услуга не указана";

                        const price = express
                            ? order.totalPrice
                            : null;

                        return (
                            <button
                                key={`${activeTab}-${order.id}`}
                                type="button"
                                className="ao-order"
                                aria-label={
                                    `Открыть ${
                                        express ? "экспресс-заказ" : "заказ"
                                    } №${order.id}`
                                }
                                onClick={() => {
                                    if (express) {
                                        handleExpressOrderDetails(order.id);
                                    } else {
                                        handleOrderDetails(order.id);
                                    }
                                }}
                            >
                                <span className="ao-icon">
                                    {express
                                        ? <FiTruck />
                                        : <FiClipboard />}
                                </span>

                                <span className="ao-order-content">
                                    <span className="ao-meta">
                                        <span>№{order.id}</span>

                                        <time>
                                            {formatDate(order.createdAt)}
                                        </time>
                                    </span>

                                    <span className="ao-order-heading">
                                        <strong>{title}</strong>

                                        {price != null && (
                                            <strong>{price} ₽</strong>
                                        )}
                                    </span>

                                    {express && (
                                        <span className="ao-route">
                                            {order.fromAddress || "—"}
                                            {" → "}
                                            {order.toAddress || "—"}
                                        </span>
                                    )}

                                    <span className="ao-statuses">
                                        <span
                                            className={
                                                getStatusClass(order.status)
                                            }
                                            data-status={order.status}
                                        >
                                            {statusLabels[order.status] ||
                                                order.status || "—"}
                                        </span>

                                        {(order.adminDeleted ||
                                            order.creatorHidden) &&
                                            renderVisibilityBadge(order)}

                                        {order.activeDispute && (
                                            <span className="ao-dispute">
                                                <FiAlertCircle />
                                                {renderDisputeBadge(order)}
                                            </span>
                                        )}
                                    </span>
                                </span>

                                <FiChevronRight
                                    className="ao-chevron"
                                    aria-hidden="true"
                                />
                            </button>
                        );
                    })}
                </div>
            )}
        </div>
    );
}

export default OrdersPage;