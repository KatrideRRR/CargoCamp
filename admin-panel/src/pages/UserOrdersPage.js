import React, { useEffect, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";

import {
    FiArrowLeft, FiChevronRight, FiPlus, FiSearch,
} from "react-icons/fi";

import api from "../utils/axiosInstance";
import "../styles/AdminUserActivity.css";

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

export default function UserOrdersPage() {
    const { userId } = useParams();
    const navigate = useNavigate();

    const [user, setUser] = useState(null);
    const [orders, setOrders] = useState([]);
    const [query, setQuery] = useState("");
    const [type, setType] = useState("all");
    const [status, setStatus] = useState("all");
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");

    useEffect(() => {
        let active = true;

        setLoading(true);
        setError("");
        setOrders([]);
        setUser(null);

        api.get(`/admin/users/${userId}/orders`)
            .then(({ data }) => {
                if (!active) return;

                if (
                    !Array.isArray(data.orders) ||
                    !Array.isArray(data.expressOrders)
                ) {
                    throw new Error("Invalid orders response");
                }

                setUser(data.user);

                const combined = [
                    ...data.orders.map(order => ({
                        ...order,
                        orderType: "regular",
                    })),
                    ...data.expressOrders.map(order => ({
                        ...order,
                        orderType: "express",
                    })),
                ];

                combined.sort((a, b) =>
                    (Date.parse(b.createdAt) || 0) -
                    (Date.parse(a.createdAt) || 0)
                );

                setOrders(combined);
            })
            .catch(() => {
                if (active) {
                    setError("Не удалось загрузить заказы");
                }
            })
            .finally(() => {
                if (active) setLoading(false);
            });

        return () => {
            active = false;
        };
    }, [userId]);

    const visibleOrders = orders.filter(order => {
        if (type !== "all" && order.orderType !== type) {
            return false;
        }

        if (status !== "all" && order.status !== status) {
            return false;
        }

        return String(order.id).includes(query.trim());
    });

    return (
        <main className="aua-page">
            <button
                className="aua-back"
                onClick={() => navigate(`/users?id=${userId}`)}
            >
                <FiArrowLeft />
                К пользователю
            </button>

            <div className="aua-heading">
                <h1>Заказы пользователя</h1>

                <button
                    className="aua-create"
                    onClick={() => navigate(`/create-order/${userId}`)}
                    aria-label="Создать заказ"
                >
                    <FiPlus />
                </button>
            </div>

            <p className="aua-muted">
                {user?.username || "Пользователь"} · ID {userId}
            </p>

            {loading && <p role="status">Загрузка...</p>}

            {error && <p role="alert">{error}</p>}

            {!loading && !error && (
                <>
                    <label className="aua-search">
                        <FiSearch />
                        <input
                            type="search"
                            placeholder="Поиск по ID заказа"
                            aria-label="Поиск по ID заказа"
                            value={query}
                            onChange={event =>
                                setQuery(event.target.value)
                            }
                        />
                    </label>

                    <div className="aua-filters">
                        <select
                            aria-label="Тип заказа"
                            value={type}
                            onChange={event =>
                                setType(event.target.value)
                            }
                        >
                            <option value="all">Все заказы</option>
                            <option value="regular">Обычные</option>
                            <option value="express">Экспресс</option>
                        </select>

                        <select
                            aria-label="Статус заказа"
                            value={status}
                            onChange={event =>
                                setStatus(event.target.value)
                            }
                        >
                            <option value="all">Все статусы</option>

                            {Object.entries(statusLabels).map(
                                ([value, label]) => (
                                    <option key={value} value={value}>
                                        {label}
                                    </option>
                                )
                            )}
                        </select>
                    </div>

                    <p className="aua-muted">
                        Найдено: {visibleOrders.length} из {orders.length}
                    </p>

                    {!visibleOrders.length && (
                        <section className="aua-card aua-empty">
                            Нет заказов
                        </section>
                    )}

                    <div className="aua-order-list">
                        {visibleOrders.map(order => (
                            <button
                                key={`${order.orderType}-${order.id}`}
                                className="aua-card aua-order"
                                onClick={() => navigate(
                                    order.orderType === "express"
                                        ? `/express-orders/${order.id}`
                                        : `/orders/${order.id}`
                                )}
                            >
                                <span className="aua-order-body">
                                    <small className="aua-muted">
                                        {order.orderType === "express"
                                            ? "Экспресс"
                                            : "Обычный"}
                                        {" · №"}{order.id}
                                    </small>

                                    <strong>
                                        {order.orderType === "express"
                                            ? order.type === "taxi"
                                                ? "Такси"
                                                : order.type === "courier"
                                                    ? "Курьер"
                                                    : order.type || "Экспресс"
                                            : order.service?.name ||
                                                order.subcategory?.name ||
                                                "Заказ"}
                                    </strong>

                                    <span>
                                        {statusLabels[order.status] ||
                                            order.status}
                                    </span>

                                    <small className="aua-muted">
                                        {String(order.creatorId) === userId
                                            ? "Заказчик"
                                            : "Исполнитель"}
                                        {" · "}
                                        {order.createdAt
                                            ? new Date(order.createdAt)
                                                .toLocaleDateString("ru-RU")
                                            : "—"}
                                    </small>

                                    {order.adminDeleted && (
                                        <small className="aua-danger">
                                            Удалён админом
                                        </small>
                                    )}

                                    {order.creatorHidden && (
                                        <small className="aua-muted">
                                            Скрыт пользователем
                                        </small>
                                    )}

                                    {order.activeDispute && (
                                        <small className="aua-danger">
                                            Спор открыт
                                        </small>
                                    )}
                                </span>

                                <FiChevronRight />
                            </button>
                        ))}
                    </div>
                </>
            )}
        </main>
    );
}
