import React from "react";
import { Link } from "react-router-dom";
import {
    FiUser,
    FiChevronRight,
} from "react-icons/fi";

import "../styles/AdminOrderData.css";

const STATUS_LABELS = {
    pending: "Ожидает исполнителя",
    pending_payment: "Ожидает оплаты",
    active: "В работе",
    created: "Создан",
    accepted: "Принят исполнителем",
    on_the_way_to_A: "Едет к точке А",
    arrived_at_A: "Прибыл к точке А",
    waiting_at_A: "Ожидает",
    picked_up: "Посылка получена",
    in_progress: "Выполняется",
    completed: "Завершён",
    cancelled: "Отменён",
    expired: "Истёк",
};

const PAYMENT_LABELS = {
    cash: "Наличными",
    guarantee: "Гарантия",
    card: "Банковская карта",
};

export function orderStatusLabel(value) {
    return STATUS_LABELS[value] ||
        value ||
        "Не указан";
}

export function orderPaymentLabel(value) {
    return PAYMENT_LABELS[value] ||
        value ||
        "Не указан";
}

export function orderDate(value) {
    if (!value) return "—";

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
        return "—";
    }

    return date.toLocaleString("ru-RU");
}

export function orderValue(value, suffix = "") {
    return value == null || value === ""
        ? "—"
        : `${value}${suffix}`;
}

export function OrderDataCard({
    title,
    children,
    className = "",
}) {
    return (
        <section
            className={`ad-data-card ${className}`}
        >
            {title && <h3>{title}</h3>}
            {children}
        </section>
    );
}

export function OrderDataField({
    label,
    children,
    full = false,
}) {
    return (
        <div className={
            `ad-field ${full ? "ad-field-full" : ""}`
        }>
            <span className="ad-field-label">
                {label}
            </span>

            <div className="ad-field-value">
                {children ?? "—"}
            </div>
        </div>
    );
}

export function OrderOverview({
    title,
    status,
    statusClass,
    price,
    payment,
    createdAt,
    children,
}) {
    return (
        <section className="ad-overview">
            <div className="ad-overview-top">
                <strong>{title}</strong>

                <span
                    className={statusClass}
                    data-status={status}
                >
                    {orderStatusLabel(status)}
                </span>
            </div>

            <div className="ad-overview-price">
                {price}
            </div>

            <div className="ad-overview-meta">
                <span>
                    {orderPaymentLabel(payment)}
                </span>

                <time>
                    {orderDate(createdAt)}
                </time>
            </div>

            {children}
        </section>
    );
}

function Participant({
    label,
    id,
    user,
}) {
    const validId =
        id != null &&
        /^[1-9][0-9]*$/.test(String(id));

    const name =
        user?.username ||
        (validId
            ? `Пользователь №${id}`
            : "Не назначен");

    const content = (
        <>
            <span className="ad-person-icon">
                <FiUser aria-hidden="true" />
            </span>

            <span className="ad-person-info">
                <small>{label}</small>
                <strong>{name}</strong>

                {validId && user?.username && (
                    <small>ID: {id}</small>
                )}
            </span>

            {validId && (
                <FiChevronRight
                    className="ad-person-chevron"
                    aria-hidden="true"
                />
            )}
        </>
    );

    if (!validId) {
        return (
            <div className="ad-person">
                {content}
            </div>
        );
    }

    return (
        <Link
            className="ad-person"
            to={`/users?id=${id}`}
            aria-label={`${label}: пользователь ${id}`}
        >
            {content}
        </Link>
    );
}

export function OrderParticipants({ order }) {
    return (
        <OrderDataCard title="Участники">
            <Participant
                label="Заказчик"
                id={order.creatorId}
                user={order.creator}
            />

            <Participant
                label="Исполнитель"
                id={order.executorId}
                user={order.executor}
            />
        </OrderDataCard>
    );
}

export function OrderRoute({ from, to }) {
    return (
        <div className="ad-route">
            <div className="ad-route-point">
                <span className="ad-route-marker">A</span>

                <div>
                    <small>Откуда</small>
                    <strong>{from || "—"}</strong>
                </div>
            </div>

            <div className="ad-route-point">
                <span className="ad-route-marker">B</span>

                <div>
                    <small>Куда</small>
                    <strong>{to || "—"}</strong>
                </div>
            </div>
        </div>
    );
}
