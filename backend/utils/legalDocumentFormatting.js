"use strict";

function formatText(value, fallback = "Не указано") {
    if (value == null) return fallback;

    if (typeof value === "boolean") {
        return value ? "Да" : "Нет";
    }

    if (typeof value === "number") {
        return Number.isFinite(value)
            ? String(value).replace(".", ",")
            : fallback;
    }

    if (typeof value === "object") {
        return fallback;
    }

    const text = String(value)
        .normalize("NFC")
        .replace(
            /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g,
            ""
        )
        .trim();

    if (
        !text ||
        /^(undefined|null|NaN|Invalid Date|\[object Object\])$/i.test(text)
    ) {
        return fallback;
    }

    return text;
}

function escapeHtml(value) {
    return formatText(value)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function formatDate(value) {
    if (value == null || value === "") {
        return "Не указано";
    }

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
        return "Не указано";
    }

    return date.toLocaleString("ru-RU", {
        timeZone: "Europe/Moscow",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
    });
}

function formatMoneyRub(value) {
    if (value == null || value === "") {
        return "Не указано";
    }

    const amount = Number(value);

    if (!Number.isFinite(amount)) {
        return "Не указано";
    }

    return amount.toLocaleString("ru-RU", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    }) + " ₽";
}

function money(value) {
    if (value == null || value === "") {
        return "Не указано";
    }

    return formatMoneyRub(Number(value) / 100);
}

const PAYMENT_LABELS = Object.freeze({
    cash: "Прямая оплата исполнителю",
    guarantee: "Гарантийная оплата",
    installment: "Рассрочка",
    tbank: "Т-Банк",
    yookassa: "ЮKassa",
    sbp: "Система быстрых платежей",
    card: "Банковская карта",
});

function paymentLabel(value) {
    const key = String(value ?? "").trim().toLowerCase();

    if (Object.hasOwn(PAYMENT_LABELS, key)) {
        return PAYMENT_LABELS[key];
    }

    const text = formatText(value);

    return /[А-Яа-яЁё]/.test(text)
        ? text
        : "Не указан";
}

const STATUS_LABELS = Object.freeze({
    open: "Открыт",
    in_review: "На рассмотрении",
    waiting_creator: "Ожидается ответ заказчика",
    waiting_executor: "Ожидается ответ исполнителя",
    resolved: "Решён",
    closed: "Закрыт",

    pending: "Ожидает подтверждения",
    pending_payment: "Ожидает оплаты",
    active: "Активен",
    completed: "Завершён",
    reserved: "Забронирован",
    expired: "Срок истёк",

    new: "Создан",
    form_showed: "Открыта платёжная форма",
    authorizing: "Авторизация платежа",
    authorized: "Средства авторизованы",
    confirming: "Подтверждается",
    confirmed: "Подтверждён",
    succeeded: "Успешно выполнен",
    waiting_for_capture: "Ожидает подтверждения списания",

    cancelled: "Отменён",
    canceled: "Отменён",
    rejected: "Отклонён",
    failed: "Не выполнен",
    auth_fail: "Ошибка авторизации",
    deadline_expired: "Срок оплаты истёк",
    refunded: "Возвращён",
    partial_refunded: "Частично возвращён",
    reversed: "Списание отменено",
    partial_reversed: "Списание частично отменено",
    unknown: "Результат уточняется",

    paid: "Оплачен",
    funded: "Средства обеспечены",
    released: "Средства перечислены",
    draft: "Проект документа",
    signed: "Подписан",
    accepted: "Принято",
    remarks: "Есть замечания",
});

function statusLabel(value) {
    const key = String(value ?? "").trim().toLowerCase();

    if (Object.hasOwn(STATUS_LABELS, key)) {
        return STATUS_LABELS[key];
    }

    const text = formatText(value);

    return /[А-Яа-яЁё]/.test(text)
        ? text
        : "Статус не определён";
}

module.exports = {
    formatText,
    escapeHtml,
    formatDate,
    formatMoneyRub,
    money,
    paymentLabel,
    statusLabel,
};
