import React, { useEffect, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import BottomSheet from "./ui/BottomSheet";

import "../styles/unifiedPaymentSheet.css";

const PURPOSE_TITLES = {
    premium: "Оплата Premium",
    debt: "Погашение задолженности",
    promotion: "Продвижение заказа",
    commission: "Оплата комиссии",
};

export default function UnifiedPaymentSheet({
    open,
    onClose,
    onConfirm,
    purpose,
    amount,
    paymentService,
}) {
    const [loading, setLoading] = useState(false);
    const [autoCard, setAutoCard] = useState(null);
    const [ready, setReady] = useState(false);
    const [error, setError] = useState("");
    const submitLock = useRef(false);

    useEffect(() => {
        if (!open) return undefined;

        let active = true;

        setReady(false);
        setError("");
        setAutoCard(null);

        paymentService.getCapabilities()
            .then(result => {
                if (!active) return;

                if (!result || result.success !== true) {
                    throw new Error("Не удалось подготовить оплату");
                }

                setAutoCard(result.autoPaymentCard || null);
                setReady(true);
            })
            .catch(error => {
                if (active) {
                    setError(
                        error?.response?.data?.error ||
                        error.message ||
                        "Не удалось загрузить оплату"
                    );
                }
            });

        return () => {
            active = false;
        };
    }, [open, paymentService]);

    const formattedAmount = amount == null
        ? null
        : Number(amount).toLocaleString("ru-RU") + " ₽";

    async function confirm() {
        if (submitLock.current || !ready) return;

        submitLock.current = true;
        setLoading(true);
        setError("");

        try {
            const capabilities =
                await paymentService.getCapabilities();

            if (!capabilities || capabilities.success === false) {
                throw new Error("Не удалось подготовить оплату");
            }

            const currentCard =
                capabilities.autoPaymentCard || null;

            const cardChanged =
                Boolean(autoCard) !== Boolean(currentCard) ||
                (
                    autoCard &&
                    currentCard &&
                    (
                        autoCard.selectionKey !==
                            currentCard.selectionKey ||
                        autoCard.mask !== currentCard.mask
                    )
                );

            if (cardChanged) {
                setAutoCard(currentCard);

                setError(
                    "Карта для автоматической оплаты изменилась. " +
                    "Проверьте способ оплаты и нажмите «Оплатить» ещё раз."
                );

                return;
            }

            await onConfirm({
                provider: "tbank",

                paymentMode: currentCard
                    ? "saved_card"
                    : "redirect",

                platform: Capacitor.getPlatform(),

                nspkBankId: null,
                savedPaymentMethodId: null,
                agreementConfirmed: false,

                ...(currentCard?.selectionKey
                    ? {
                        expectedCardSelection:
                            currentCard.selectionKey,
                    }
                    : {}),
            });
        } catch (error) {
            setError(
                error?.response?.data?.error ||
                error.message ||
                "Не удалось выполнить оплату"
            );
        } finally {
            submitLock.current = false;
            setLoading(false);
        }
    }

    if (!open) return null;

    return (
        <BottomSheet
            open={open}
            onClose={() => {
                if (!loading) onClose();
            }}
            busy={loading}
            showCloseButton={false}
            className="cc-unified-payment-panel"
            ariaLabel="Оплата"
        >
            <section className="cc-payment-sheet">
                <header className="cc-payment-header">
                    <h2>Оплата</h2>

                    <button
                        type="button"
                        className="cc-payment-close"
                        disabled={loading}
                        onClick={onClose}
                        aria-label="Закрыть"
                    >
                        ×
                    </button>
                </header>

                <div className="cc-payment-content">
                    <div className="cc-payment-total">
                        <span>
                            {PURPOSE_TITLES[purpose] || "К оплате"}
                        </span>

                        {formattedAmount && (
                            <strong>{formattedAmount}</strong>
                        )}
                    </div>

                    <div className="cc-payment-option">
                        <div>
                            <strong>
                                {autoCard
                                    ? autoCard.mask || "Привязанная карта"
                                    : ready
                                        ? "Оплата через Т-Банк"
                                        : "Подготовка оплаты…"}
                            </strong>

                            <small>
                                {autoCard
                                    ? "Карта для автоматической оплаты"
                                    : "СБП или карта любого поддерживаемого банка"}
                            </small>
                        </div>
                    </div>

                    {error && (
                        <div
                            className="cc-payment-error"
                            role="alert"
                        >
                            {error}
                        </div>
                    )}
                </div>

                <footer className="cc-payment-footer">
                    <button
                        type="button"
                        className="cc-payment-submit"
                        disabled={loading || !ready}
                        onClick={confirm}
                    >
                        {loading
                            ? "Выполняем оплату…"
                            : !ready
                                ? "Подготовка оплаты…"
                            : formattedAmount
                                ? "Оплатить " + formattedAmount
                                : "Оплатить"}
                    </button>

                    <small>
                        Безопасная оплата через Т-Банк
                    </small>
                </footer>
            </section>
        </BottomSheet>
    );
}
