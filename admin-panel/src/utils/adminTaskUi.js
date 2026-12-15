import { jwtDecode } from "jwt-decode";
import { getAdminAccessToken } from "./adminSession";

export function getCurrentAdminId() {
    try {
        const token = getAdminAccessToken();

        if (!token) return null;

        const payload = jwtDecode(token);

        if (
            payload.scope !== "admin" ||
            payload.role !== "admin" ||
            !payload.sid
        ) {
            return null;
        }

        return String(payload.id);

    } catch {
        return null;
    }
}

export const TASK_LABELS = {
    support: "Поддержка",
    ideas: "Предложения",
    identity: "Проверка личности",
    benefits: "Проверка льгот",
    vehicle: "Проверка автомобиля",
    dispute: "Спор",
    account_deletion: "Удаление аккаунта",
    payment: "Платежи",
    system: "Системная задача",
};

export const TASK_STATUS = {
    open: "Ожидает администратора",
    in_progress: "В работе",
    completed: "Завершена",
    cancelled: "Отменена",
};

export function taskActionLabel(type) {
    return {
        support: "Ответить на сообщение",
        ideas: "Рассмотреть предложение",
        identity: "Проверить документы",
        benefits: "Проверить льготу",
        vehicle: "Проверить автомобиль",
        dispute: "Взять спор в работу",
        account_deletion: "Взять заявление в работу",
    }[type] || "Взять в работу";
}

export function taskTarget(task, notification) {
    const id = String(task?.resource_id || "");

    if (!/^[1-9]\d{0,19}$/.test(id)) {
        return null;
    }

    switch (task.task_type) {
        case "support":
        case "ideas":
            return `/support?userId=${id}`;

        case "identity":
            return `/identity?applicationId=${id}`;

        case "benefits":
            return `/benefits?applicationId=${id}`;

        case "vehicle":
            return `/users?id=${id}`;

        case "account_deletion":
            return `/account-deletion?applicationId=${id}`;

        case "dispute": {
            const path = notification?.target_path;

            return /^\/(?:orders|express-orders)\/[1-9]\d*$/
                .test(path || "")
                ? path
                : "/orders";
        }

        default:
            return null;
    }
}

export function notifyTaskChange() {
    window.dispatchEvent(
        new Event("admin-notification-received")
    );
}
