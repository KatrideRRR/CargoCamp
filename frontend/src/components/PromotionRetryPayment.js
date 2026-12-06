import {
    chooseUnifiedPayment,
} from "./chooseUnifiedPayment";

import {
    unifiedPaymentService,
    prepareUnifiedPayment,
} from "../services/unifiedPaymentService";

import { openPaymentPage } from "../utils/openPaymentPage";

import { Capacitor } from "@capacitor/core";
import React, { useRef, useState } from "react";
import axiosInstance from "../utils/axiosInstance";

import "../styles/PromotionRetryPayment.css";

function safePaymentUrl(value) {
    try {
        const url = new URL(value);
        return url.protocol === "https:" ? url.href : null;
    } catch {
        return null;
    }
}

export default function PromotionRetryPayment({
                                                  order,
                                                  profile,
                                                  onUpdated,
                                                  onNotice,
                                              }) {
    const [open, setOpen] = useState(false);


    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState("");
    const [previousUrl, setPreviousUrl] = useState(null);
    const lockRef = useRef(false);

    const updateOrders = async () => {
        if (typeof onUpdated === "function") {
            await onUpdated();
        }
    };

    const handlePayment = async () => {
        if (lockRef.current) return;

        lockRef.current = true;
        setBusy(true);
        setMessage("");
        setPreviousUrl(null);

        try {
            // Сначала проверяем предыдущий платёж.
            // Новое списание здесь не создаётся.
            const preparation = await axiosInstance.post(
                "/payments/order/promotion/retry/prepare",
                { orderId: order.id }
            );

            const previous = preparation.data;

            if (!previous?.success) {
                throw new Error(
                    previous?.error || "Не удалось проверить платёж"
                );
            }

            if (previous.ready !== true) {
                const previousStatus = String(
                    previous.status || "unknown"
                );

                if (
                    previousStatus === "succeeded" ||
                    previousStatus === "CONFIRMED"
                ) {
                    const result = await axiosInstance.get(
                        "/payments/promotion/status",
                        { params: { orderId: order.id } }
                    );

                    if (result.data?.status === "succeeded") {
                        setMessage("Продвижение оплачено.");
                    } else {
                        setMessage(
                            "Платёж подтверждается. " +
                            "Новая операция не создавалась."
                        );
                    }

                    await updateOrders();
                    return;
                }

                if (
                    previous.provider === "tbank" &&
                    previous.mode === "sbp" &&
                    ["NEW", "FORM_SHOWED"].includes(previousStatus)
                ) {
                    const link = await unifiedPaymentService.getSbpLink({
                        purpose: "promotion",
                        orderId: order.id,
                        platform: Capacitor.getPlatform(),
                    });

                    const url = safePaymentUrl(link?.paymentUrl);

                    if (!link?.success || !url) {
                        throw new Error(
                            link?.error ||
                            "Не удалось восстановить ссылку СБП"
                        );
                    }

                    setPreviousUrl(url);
                    setMessage("Продолжите оплату в приложении банка.");

                    await openPaymentPage(url);
                    return;
                }

                const existingUrl =
                    safePaymentUrl(previous.confirmationUrl);

                if (
                    existingUrl &&
                    ["NEW", "FORM_SHOWED", "pending"].includes(previousStatus)
                ) {
                    setPreviousUrl(existingUrl);
                    setMessage("Продолжите предыдущую оплату.");

                    await openPaymentPage(existingUrl);
                    return;
                }

                setPreviousUrl(existingUrl);

                setMessage(
                    `Предыдущий платёж (${previousStatus}) ` +
                    "ещё не подтверждён как отменённый. " +
                    "Создание нового платежа заблокировано."
                );

                return;
            }

            const payment =
                await chooseUnifiedPayment({
                    purpose: "promotion",
                        savedCard: profile?.tbankCardBound && profile?.autoCommissionProvider === "tbank" ? {
                                mask: profile.tbankCardMask,
                            }
                            : null,

                    amount: previous.amountKopecks / 100,
                    execute: selection =>
                        prepareUnifiedPayment({
                            paymentService: unifiedPaymentService,
                            purpose: "promotion",
                            selection,
                            payload: { orderId: order.id },
                        }),
                });

            if (!payment) return;

            if (!payment?.success) {
                throw new Error(
                    payment?.error ||
                    "Не удалось создать платёж"
                );
            }

            if (
                payment.paidBySavedCard ||
                payment.paidBySavedSbp
            ) {
                if (payment.paid) {
                    onNotice?.(
                        `Продвижение оплачено. Заказ №${order.id}.`
                    );

                    await updateOrders();
                } else {
                    setMessage(
                        payment.paymentProcessing === false
                            ? "Оплата не прошла. Заказ ожидает оплаты."
                            : "Платёж обрабатывается. Повторное списание не создаётся."
                    );
                }

                return;
            }

            const paymentUrl = safePaymentUrl(
                payment.confirmationUrl
            );

            if (!paymentUrl) {
                setMessage(
                    "Платёж создан, но ссылка для оплаты недоступна. " +
                    "Не запускайте новую оплату без проверки статуса."
                );
                return;
            }

            await openPaymentPage(paymentUrl);
        } catch (error) {
            setMessage(
                error.response?.data?.error ||
                error.message ||
                "Не удалось проверить или создать платёж"
            );

            // После сетевой ошибки нельзя автоматически
            // повторять запрос на списание.
        } finally {
            lockRef.current = false;
            setBusy(false);
        }
    };

    return (
        <div className="cc-promo-retry">
            <div className="cc-promo-retry-heading">
                Продвижение не оплачено
            </div>

            {!open ? (
                <button
                    type="button"
                    className="cc-promo-retry-primary"
                    onClick={() => {
                        setOpen(true);
                        void handlePayment();
                    }}
                >
                    Оплатить
                </button>
            ) : (
                <div className="cc-promo-retry-panel">
                    <div className="cc-promo-retry-actions">
                        <button
                            type="button"
                            className="cc-promo-retry-primary"
                            disabled={busy}
                            onClick={handlePayment}
                        >
                            {busy
                                ? "Проверяем платёж…"
                                : "Продолжить оплату"}
                        </button>

                        <button
                            type="button"
                            disabled={busy}
                            onClick={() => setOpen(false)}
                        >
                            Закрыть
                        </button>
                    </div>

                    {message && (
                        <p
                            role="status"
                            className="cc-promo-retry-message"
                        >
                            {message}
                        </p>
                    )}

                    {previousUrl && (
                        <a
                            href={previousUrl}
                            onClick={async (event) => {
                                event.preventDefault();

                                try {
                                    await openPaymentPage(previousUrl);
                                } catch (error) {
                                    setMessage(error.message);
                                }
                            }}
                            className="cc-promo-retry-existing"
                        >
                            Продолжить предыдущую оплату
                        </a>
                    )}
                </div>
            )}
        </div>
    );
}
