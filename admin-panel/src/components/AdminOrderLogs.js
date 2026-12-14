import React from "react";

const ACTION_LABELS = {
    order_create: "Заказ создан",
    admin_order_create: "Заказ создан администратором",
    order_restore: "Заказ восстановлен",
    order_request_create: "Исполнитель отправил отклик",
    order_executor_approved: "Заказчик выбрал исполнителя",
    order_executor_requests_cleaned: "Другие отклики исполнителя сняты",
    order_work_started: "Работа начата",
    order_complete: "Заказ завершён",
    order_completed: "Заказ завершён",
    executor_before_photos_uploaded: "Загружены фотографии до работы",
    executor_after_photos_uploaded: "Загружены фотографии после работы",
    order_hidden_by_creator: "Заказ скрыт заказчиком",
    order_hide_denied: "Скрытие заказа отклонено",
    order_hide_failed: "Не удалось скрыть заказ",
    admin_order_soft_deleted: "Заказ скрыт администратором",
    admin_order_delete_failed: "Администратору не удалось скрыть заказ",
    admin_order_restored: "Заказ восстановлен администратором",

    express_order_create: "Экспресс-заказ создан",
    admin_express_order_create: "Экспресс-заказ создан администратором",
    express_order_accept: "Исполнитель принял заказ",
    express_order_complete: "Экспресс-заказ завершён",
    express_order_cancel: "Экспресс-заказ отменён",
    express_order_hidden_by_creator: "Заказ скрыт заказчиком",
    admin_express_order_soft_deleted: "Заказ скрыт администратором",
    admin_express_order_restored: "Заказ восстановлен администратором",

    express_reservation_requested: "Исполнитель запросил бронирование",
    express_reservation_approved: "Заказчик подтвердил бронирование",
    express_reservation_rejected: "Бронирование отклонено заказчиком",
    express_reservation_withdrawn: "Исполнитель отозвал бронирование",
    express_reservation_activated: "Забронированный заказ активирован",
    express_reservation_activation_skipped: "Бронирование не активировано",
    express_reservation_cancelled: "Бронирование отменено",
    express_reservation_released: "Бронирование освобождено системой",

    express_push_sent_to_nearby: "Уведомления отправлены ближайшим исполнителям",
    express_push_failed: "Не удалось отправить уведомления",
    express_push_no_nearby: "Поблизости нет подходящих исполнителей",
    express_push_no_profession_users: "Нет исполнителей нужной профессии",
    express_push_no_profession_category: "Не определена категория исполнителей",

    payment_create: "Создан платёж",
    promotion_paid: "Продвижение заказа оплачено",
    message_sent: "Отправлено сообщение",
    contract_downloaded: "Договор скачан",
    verified_contract_signed: "Документ подписан электронной подписью",
    verified_contract_evidence_exported: "Администратор выгрузил доказательства подписания",
    admin_contract_pdf_accessed: "Администратор получил оригинал документа",
    debt_payment_succeeded: "Задолженность оплачена",
    debt_payment_canceled: "Оплата задолженности отменена",
    tbank_confirmed: "Банк подтвердил оплату",
    tbank_authorized: "Банк авторизовал платёж",
    tbank_rejected: "Банк отклонил платёж",
    tbank_canceled: "Платёж отменён",
    tbank_refunded: "Выполнен возврат оплаты",
    tbank_deadline_expired: "Истёк срок оплаты",
    yookassa_refund_succeeded: "Выполнен возврат оплаты",
};

const STATUS_LABELS = {
    pending: "Ожидает исполнителя",
    pending_payment: "Ожидает оплаты",
    active: "В работе",
    created: "Создан",
    accepted: "Принят исполнителем",
    on_the_way_to_A: "Исполнитель едет к точке А",
    arrived_at_A: "Исполнитель прибыл к точке А",
    waiting_at_A: "Исполнитель ожидает",
    picked_up: "Посылка получена",
    in_progress: "Выполнение заказа начато",
    completed: "Завершён",
    cancelled: "Отменён",
    expired: "Истёк",
};

const TRANSITION_LABELS = {
    accepted: "Исполнитель принял заказ",
    on_the_way_to_A: "Исполнитель выехал к точке А",
    arrived_at_A: "Исполнитель прибыл к точке А",
    waiting_at_A: "Исполнитель начал ожидание",
    picked_up: "Курьер получил посылку",
    in_progress: "Исполнитель начал выполнение заказа",
    completed: "Заказ завершён",
    cancelled: "Заказ отменён",
};

const REASON_LABELS = {
    not_creator: "Действие доступно только заказчику",
    status_not_allowed: "Действие недоступно при текущем статусе",
    TARGET_ORDER_HIDDEN_OR_DELETED: "Заказ скрыт или удалён",
    SOURCE_ORDER_UNAVAILABLE: "Предыдущий заказ недоступен",
};

function eventTime(value) {
    const time = Date.parse(value);

    return Number.isFinite(time)
        ? time
        : Number.MAX_SAFE_INTEGER;
}

function formatDate(value) {
    if (!value) return "Дата не указана";

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
        return "Дата не указана";
    }

    return date.toLocaleString("ru-RU", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
    });
}

function getMeta(log) {
    if (
        log.meta &&
        typeof log.meta === "object" &&
        !Array.isArray(log.meta)
    ) {
        return log.meta;
    }

    return {};
}

function getActionLabel(log) {
    const type = String(
        log.actionType || ""
    ).toLowerCase();

    const meta = getMeta(log);

    if (type === "express_status_change") {
        return TRANSITION_LABELS[meta.to] ||
            "Изменён статус экспресс-заказа";
    }

    if (type === "api_mutation") {
        // HTTP-ответ не доказывает конкретное
        // изменение состояния заказа.
        return "API подтвердил выполнение запроса";
    }

    if (type === "express_order_complete") {
        return "Экспресс-заказ завершён";
    }

    if (type === "express_order_cancel") {
        if (meta.cancelledByRole === "creator") {
            return "Заказ отменён заказчиком";
        }

        if (meta.cancelledByRole === "executor") {
            return "Заказ отменён исполнителем";
        }
    }

    if (ACTION_LABELS[type]) {
        return ACTION_LABELS[type];
    }

    if (type.startsWith("tbank_")) {
        return "Получено событие от платёжной системы Т-Банка";
    }

    if (type.startsWith("yookassa_")) {
        return "Получено событие от платёжной системы ЮKassa";
    }

    return "Другое событие заказа";
}

function getActorLabel(log, order) {
    const role = log.actorRole;
    const id = log.actorUserId;

    let label;

    if (role === "admin") {
        label = "Администратор";
    } else if (role === "system") {
        label = "Система";
    } else if (role === "webhook") {
        label = "Платёжная система / внешний сервис";
    } else if (
        role === "creator" ||
        role === "customer"
    ) {
        label = "Заказчик";
    } else if (role === "executor") {
        label = "Исполнитель";
    } else if (
        id != null &&
        order?.creatorId != null &&
        String(id) === String(order.creatorId)
    ) {
        label = "Заказчик";
    } else if (
        id != null &&
        order?.executorId != null &&
        String(id) === String(order.executorId)
    ) {
        label = "Исполнитель";
    } else if (role === "user") {
        label = "Пользователь";
    } else {
        label = "Участник не указан";
    }

    return id != null
        ? `${label} · ID ${id}`
        : label;
}

function getStatusLabel(value) {
    return STATUS_LABELS[value] ||
        "Неизвестный статус";
}

function getDescription(log) {
    const meta = getMeta(log);
    const type = String(
        log.actionType || ""
    ).toLowerCase();

    if (meta.from && meta.to) {
        return `${getStatusLabel(meta.from)} → ${getStatusLabel(meta.to)}`;
    }

    if (
        type === "order_request_create" &&
        meta.proposedSum != null
    ) {
        return `Предложенная стоимость: ${meta.proposedSum} ₽`;
    }

    if (
        type === "express_order_create" &&
        meta.offeredPrice != null
    ) {
        return `Стоимость заказа: ${meta.offeredPrice} ₽`;
    }

    if (
        type === "order_executor_approved" &&
        meta.executorId != null
    ) {
        return `Выбран исполнитель ID ${meta.executorId}`;
    }

    if (
        type === "executor_after_photos_uploaded" &&
        meta.count != null
    ) {
        return `Фотографий: ${meta.count}`;
    }

    if (
        type === "api_mutation" &&
        meta.httpStatus != null
    ) {
        return `Запрос обработан сервером`;
    }

    return null;
}

function getReason(log) {
    const meta = getMeta(log);

    const reason =
        log.reason ||
        meta.reason ||
        null;

    if (!reason) return null;

    return REASON_LABELS[reason] ||
        String(reason);
}

export default function AdminOrderLogs({
    logs = [],
    loading,
    error,
    order,
}) {
    const entries = Array.isArray(logs)
        ? [...logs].sort((a, b) => {
            const difference =
                eventTime(a.ts) - eventTime(b.ts);

            if (difference) return difference;

            return String(a.id || "").localeCompare(
                String(b.id || ""),
                undefined,
                { numeric: true }
            );
        })
        : [];

    // Служебные HTTP-записи остаются
    // доступными в полном техническом журнале.
    const businessEntries = entries.filter(log =>
        String(log.actionType || "").toLowerCase() !==
        "api_mutation"
    );

    const technicalCount =
        entries.length - businessEntries.length;

    return (
        <section className="aod-log-section aod-readable-logs">
            <div className="aod-log-title">
                <h3>История действий</h3>

                {!loading && !error && (
                    <span>
                        Событий: {businessEntries.length}
                    </span>
                )}
            </div>

            {loading && (
                <p role="status">Загрузка логов...</p>
            )}

            {error && (
                <p role="alert" className="page-message error">
                    {error}
                </p>
            )}

            {!loading && !error && (
                <>
                    {!businessEntries.length && (
                        <p className="aod-empty-logs">
                            {entries.length
                                ? "Есть только служебные записи"
                                : "Логов пока нет"}
                        </p>
                    )}

                    <ol className="aod-readable-list">
                        {businessEntries.map((log, index) => {
                            const description =
                                getDescription(log);

                            const reason =
                                getReason(log);

                            const success =
                                log.success === true ||
                                log.success === 1;

                            const failed =
                                log.success === false ||
                                log.success === 0;

                            return (
                                <li
                                    key={log.id ?? index}
                                    className="aod-readable-event"
                                >
                                    <div className="aod-event-heading">
                                        <strong className="log-type">
                                            {getActionLabel(log)}
                                        </strong>

                                        <span className={
                                            `log-status ${
                                                success
                                                    ? "ok"
                                                    : failed
                                                        ? "fail"
                                                        : "unknown"
                                            }`
                                        }>
                                            {success
                                                ? "OK"
                                                : failed
                                                    ? "Ошибка"
                                                    : "—"}
                                        </span>
                                    </div>

                                    {description && (
                                        <p className="aod-event-description">
                                            {description}
                                        </p>
                                    )}

                                    {reason && (
                                        <p className="log-reason">
                                            Причина: {reason}
                                        </p>
                                    )}

                                    <span className="log-actor">
                                        {getActorLabel(log, order)}
                                    </span>

                                    <time className="log-time">
                                        {formatDate(log.ts)}
                                    </time>
                                </li>
                            );
                        })}
                    </ol>

                    {entries.length > 0 && (
                        <details className="aod-technical-journal">
                            <summary>
                                Технический журнал · {entries.length}
                            </summary>

                            {technicalCount > 0 && (
                                <p>
                                    Служебных HTTP-записей: {technicalCount}
                                </p>
                            )}

                            {entries.map((log, index) => (
                                <div
                                    key={log.id ?? index}
                                    className="aod-technical-entry"
                                >
                                    <strong>
                                        {log.actionType || "Событие"}
                                    </strong>

                                    <small>
                                        {formatDate(log.ts)}
                                    </small>

                                    <pre>
                                        {JSON.stringify({
                                            id: log.id,
                                            actorUserId: log.actorUserId,
                                            actorRole: log.actorRole,
                                            actionType: log.actionType,
                                            success: log.success,
                                            severity: log.severity,
                                            reason: log.reason,
                                            meta: log.meta,
                                        }, null, 2)}
                                    </pre>
                                </div>
                            ))}
                        </details>
                    )}
                </>
            )}
        </section>
    );
}
