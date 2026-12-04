import {
    ElectronicDocument,
} from "./ActiveOrderDocuments";

import React, {
    useCallback,
    useEffect,
    useState,
} from "react";

import {
    FilePenLine,
    PlusCircle,
    ChevronRight,
    ChevronLeft,
    Info,
} from "lucide-react";

import axiosInstance from "../utils/axiosInstance";
import { socket } from "../socketClient";

const ACTIVE_STATUSES = [
    "pending",
    "approved_pending_agreement",
];

function money(kopecks) {
    return (Number(kopecks || 0) / 100)
        .toLocaleString("ru-RU", {
            maximumFractionDigits: 2,
        }) + " ₽";
}

export default function OrderChangePanel({
    order,
    userId,
    onViewed,
    onOpenDocuments,
}) {
    const [changes, setChanges] = useState([]);
    const [requiresSignature, setRequiresSignature] =
        useState(false);
    const [screen, setScreen] = useState("main");
    const [description, setDescription] = useState("");
    const [price, setPrice] = useState("");
    const [busy, setBusy] = useState(false);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [blockedReason, setBlockedReason] = useState("");

    const load = useCallback(async () => {
        try {
            const response = await axiosInstance.get(
                `/order-changes/order/${order.id}`
            );

            setChanges(response.data?.changes || []);

            setRequiresSignature(
                response.data?.requiresSignature === true
            );
            setBlockedReason(
                response.data?.blockedReason || ""
            );
            setError("");

        } catch (requestError) {
            setError(
                requestError.response?.data?.message ||
                "Не удалось загрузить изменения заказа"
            );
        } finally {
            setLoading(false);
        }
    }, [order.id]);

    useEffect(() => {
        load();

        const refresh = (payload) => {
            if (
                !payload?.orderId ||
                Number(payload.orderId) === Number(order.id)
            ) {
                load();
            }
        };

        socket.on("activeOrdersUpdated", refresh);
        socket.on("new_notification", refresh);

        return () => {
            socket.off("activeOrdersUpdated", refresh);
            socket.off("new_notification", refresh);
        };

    }, [load, order.id]);

    const currentPrice =
        Number(order.finalPriceKopecks) > 0
            ? Number(order.finalPriceKopecks)
            : Math.round(
                Number(order.proposedSum || 0) * 100
            );

    const activeChange = changes.find(
        item => ACTIVE_STATUSES.includes(item.status)
    );

    const isAuthor =
        Number(activeChange?.proposedById) ===
        Number(userId);

    const normalizedPrice =
        String(price).trim().replace(",", ".");

    const validPrice =
        /^(0|[1-9]\d{0,7})(\.\d{1,2})?$/
            .test(normalizedPrice);

    const enteredKopecks = validPrice
        ? Math.round(Number(normalizedPrice) * 100)
        : 0;

    const totalPrice =
        screen === "add"
            ? currentPrice + enteredKopecks
            : enteredKopecks;

    const canSubmit =
        description.trim().length >= 10 &&
        validPrice &&
        enteredKopecks >= 100 &&
        totalPrice <= 1000000000;

    const unavailable =
        blockedReason ||
        (
            order.paymentType !== "cash"
                ? "Изменения пока доступны для наличной оплаты."
                : order.status !== "active"
                    ? "Заказ уже недоступен для изменений."
                    : Array.isArray(order.completedBy) &&
                      order.completedBy.length > 0
                        ? "Уже началось завершение заказа."
                        : ""
        );

    useEffect(() => {
        if (loading || error || unavailable) return;

        if (typeof onViewed === "function") {
            onViewed();
        }
    }, [
        loading,
        error,
        unavailable,
        changes,
        onViewed,
    ]);

    const openForm = (type) => {
        setDescription("");
        setError("");
        setPrice(
            type === "edit"
                ? String(currentPrice / 100)
                : ""
        );
        setScreen(type);
    };

    const run = async (action) => {
        if (busy) return;

        try {
            setBusy(true);
            setError("");
            await action();
            await load();

        } catch (requestError) {
            await load();

            setError(
                requestError.response?.data?.message ||
                "Не удалось выполнить действие"
            );

        } finally {
            setBusy(false);
        }
    };

    const submit = (event) => {
        event.preventDefault();

        if (!canSubmit || unavailable || activeChange) {
            return;
        }

        return run(async () => {
            const response = await axiosInstance.post(
                `/order-changes/order/${order.id}`,
                {
                    additionalWork:
                        screen === "add"
                            ? "Дополнительная работа: " +
                              description.trim()
                            : "Изменение условий работы: " +
                              description.trim(),

                    newPriceRub:
                        (totalPrice / 100).toFixed(2),

                    changeType: screen,
                }
            );

            if (response.data?.requiresSignature) {
                await axiosInstance.post(
                    `/order-changes/${response.data.change.id}/agreement`
                );
            }

            setScreen("main");
            setDescription("");
            setPrice("");
        });
    };

    const respond = (decision) => run(async () => {
        if (!activeChange) return;

        await axiosInstance.post(
            `/order-changes/${activeChange.id}/respond`,
            { decision }
        );

        if (decision === "approve") {
            await axiosInstance.post(
                `/order-changes/${activeChange.id}/agreement`
            );
        }
    });

    return (
        <section className="cc-change-panel">

            <div className="cc-change-price">
                <small>Согласованная стоимость</small>
                <strong>{money(currentPrice)}</strong>
            </div>

            {loading ? (
                <small>Загружаем условия заказа…</small>
            ) : unavailable ? (
                <div className="cc-change-notice">
                    <Info size={20} />
                    <div>
                        <strong>
                            Изменения временно недоступны
                        </strong>
                        <p>{unavailable}</p>
                    </div>
                </div>
            ) : activeChange ? (
                <div className="cc-change-card">

                    <strong>
                        {activeChange.status === "pending"
                            ? "Ожидается согласование"
                            : "Оформление соглашения"}
                    </strong>

                    <p className="cc-change-description">
                        {activeChange.additionalWork}
                    </p>

                    <div className="cc-change-total-row">
                        <span>Прежняя стоимость</span>
                        <strong>
                            {money(activeChange.basePriceKopecks)}
                        </strong>
                    </div>

                    <div className="cc-change-total-row">
                        <span>Новая стоимость</span>
                        <strong>
                            {money(activeChange.proposedPriceKopecks)}
                        </strong>
                    </div>

                    {activeChange.status === "pending" &&
                        activeChange.agreement?.type ===
                            "verified_addendum" ? (
                        <>
                            <ElectronicDocument
                                key={activeChange.agreement.id}
                                orderId={order.id}
                                document={activeChange.agreement}
                                onChanged={load}
                                signingLabel={
                                    isAuthor
                                        ? "Подписать и отправить"
                                        : "Согласиться и подписать"
                                }
                            />

                            <button
                                type="button"
                                className="cc-change-secondary"
                                disabled={busy}
                                onClick={() =>
                                    respond(
                                        isAuthor
                                            ? "cancel"
                                            : "reject"
                                    )
                                }
                            >
                                {isAuthor
                                    ? "Отменить предложение"
                                    : "Отклонить предложение"}
                            </button>

                            <small>
                                Стоимость изменится только
                                после подписания обеими сторонами.
                            </small>
                        </>
                    ) : activeChange.status === "pending" &&
                        requiresSignature &&
                        isAuthor ? (
                        <>
                            <button
                                type="button"
                                className="cc-change-primary"
                                disabled={busy}
                                onClick={() => run(() =>
                                    axiosInstance.post(
                                        `/order-changes/${activeChange.id}/agreement`
                                    )
                                )}
                            >
                                Подготовить документ к подписанию
                            </button>

                            <button
                                type="button"
                                className="cc-change-secondary"
                                disabled={busy}
                                onClick={() => respond("cancel")}
                            >
                                Отменить предложение
                            </button>
                        </>
                    ) : activeChange.status === "pending" ? (
                        isAuthor ? (
                            <>
                                <small>
                                    Ожидается ответ второй стороны.
                                </small>

                                <button
                                    type="button"
                                    className="cc-change-secondary"
                                    disabled={busy}
                                    onClick={() => respond("cancel")}
                                >
                                    Отменить предложение
                                </button>
                            </>
                        ) : (
                            <>
                                <button
                                    type="button"
                                    className="cc-change-primary"
                                    disabled={busy}
                                    onClick={() => respond("approve")}
                                >
                                    {requiresSignature
                                        ? "Согласиться и перейти к подписанию"
                                        : "Согласиться"}
                                </button>

                                <button
                                    type="button"
                                    className="cc-change-secondary"
                                    disabled={busy}
                                    onClick={() => respond("reject")}
                                >
                                    Отклонить
                                </button>
                            </>
                        )
                    ) : activeChange.agreement ? (
                        <>
                            {activeChange.agreement.type ===
                                "verified_addendum" ? (
                                <ElectronicDocument
                                    key={activeChange.agreement.id}
                                    orderId={order.id}
                                    document={activeChange.agreement}
                                    onChanged={load}
                                />
                            ) : (
                                <button
                                    type="button"
                                    className="cc-change-secondary"
                                    onClick={onOpenDocuments}
                                >
                                    Просмотреть соглашение
                                </button>
                            )}

                            <small>
                                До подписания сохраняется прежняя
                                согласованная стоимость.
                            </small>
                        </>
                    ) : (
                        <>
                            <small>
                                Предложение согласовано.
                                Необходимо завершить оформление.
                            </small>

                            <button
                                type="button"
                                className="cc-change-secondary"
                                disabled={busy}
                                onClick={() => run(() =>
                                    axiosInstance.post(
                                        `/order-changes/${activeChange.id}/agreement`
                                    )
                                )}
                            >
                                Завершить оформление
                            </button>
                        </>
                    )}

                </div>
            ) : screen === "main" ? (
                <>
                    <button
                        type="button"
                        className="cc-change-option"
                        onClick={() => openForm("edit")}
                    >
                        <FilePenLine size={24} />

                        <span>
                            <strong>
                                Изменить условия работы
                            </strong>
                            <small>
                                Объём, стоимость или сроки
                                текущей работы
                            </small>
                        </span>

                        <ChevronRight size={18} />
                    </button>

                    <button
                        type="button"
                        className="cc-change-option"
                        onClick={() => openForm("add")}
                    >
                        <PlusCircle size={24} />

                        <span>
                            <strong>Добавить работу</strong>
                            <small>
                                Дополнительная работа
                                к текущему заказу
                            </small>
                        </span>

                        <ChevronRight size={18} />
                    </button>
                </>
            ) : (
                <form
                    className="cc-change-form"
                    onSubmit={submit}
                >
                    <button
                        type="button"
                        className="cc-change-back"
                        onClick={() => setScreen("main")}
                    >
                        <ChevronLeft size={18} />
                        Назад
                    </button>

                    <strong>
                        {screen === "add"
                            ? "Добавить работу"
                            : "Изменить условия работы"}
                    </strong>

                    <label>
                        {screen === "add"
                            ? "Дополнительная работа"
                            : "Что необходимо изменить?"}

                        <textarea
                            required
                            minLength={10}
                            maxLength={1970}
                            rows={4}
                            value={description}
                            onChange={event =>
                                setDescription(event.target.value)
                            }
                            placeholder={
                                screen === "add"
                                    ? "Опишите дополнительную работу"
                                    : "Укажите причину и новые условия"
                            }
                        />
                    </label>

                    <label>
                        {screen === "add"
                            ? "Стоимость дополнительной работы, ₽"
                            : "Новая общая стоимость, ₽"}

                        <input
                            required
                            inputMode="decimal"
                            value={price}
                            onChange={event =>
                                setPrice(event.target.value)
                            }
                            placeholder="0"
                        />
                    </label>

                    <div className="cc-change-card">

                        <div className="cc-change-total-row">
                            <span>Текущая стоимость</span>
                            <strong>{money(currentPrice)}</strong>
                        </div>

                        <div className="cc-change-total-row">
                            <span>Изменение</span>
                            <strong>
                                {validPrice
                                    ? money(totalPrice - currentPrice)
                                    : "—"}
                            </strong>
                        </div>

                        <div className="cc-change-total-row">
                            <span>Новая стоимость</span>
                            <strong>
                                {validPrice
                                    ? money(totalPrice)
                                    : "—"}
                            </strong>
                        </div>

                    </div>

                    <small>
                        Изменения вступят в силу после
                        согласования обеими сторонами.
                    </small>

                    <button
                        type="submit"
                        className="cc-change-primary"
                        disabled={!canSubmit || busy}
                    >
                        {busy
                            ? "Отправляем…"
                            : requiresSignature
                                ? "Подготовить и подписать"
                                : "Отправить предложение"}
                    </button>

                </form>
            )}

            {error && (
                <p className="cc-change-error" role="alert">
                    {error}
                </p>
            )}

        </section>
    );
}
