import React, { useCallback, useEffect, useRef, useState } from "react";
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
    redirectConfirmed = false,
    redirectOnly = false,
}) {
    const [loading, setLoading] = useState(false);
    const [autoCard, setAutoCard] = useState(null);
    const [ready, setReady] = useState(false);
    const [error, setError] = useState("");
    const [fallback, setFallback] = useState(false);
    const [blocked, setBlocked] = useState(false);

    const submitLock = useRef(false);
    const fallbackResolver = useRef(null);

    const confirmFallback = useCallback(result => {
        return new Promise(resolve => {
            fallbackResolver.current = resolve;

            setError(
                result.cardChargeError ||
                "Не удалось списать оплату с выбранной карты"
            );

            setFallback(true);
            setLoading(false);
        });
    }, []);

    const resolveFallback = useCallback(accepted => {
        const resolve = fallbackResolver.current;

        if (!resolve) return;

        fallbackResolver.current = null;

        setFallback(false);
        setLoading(true);

        if (accepted) setError("");

        resolve(accepted);
    }, []);

    const confirm = useCallback(async expectedCard => {
        if (submitLock.current) return;

        submitLock.current = true;

        setLoading(true);
        setError("");

        let paymentStarted = false;

        try {
            const capabilities =
                await paymentService.getCapabilities();

            if (!capabilities || capabilities.success !== true) {
                throw new Error("Не удалось подготовить оплату");
            }

            const currentCard = redirectOnly
                ? null
                : capabilities.autoPaymentCard || null;

            const cardChanged =
                Boolean(expectedCard) !== Boolean(currentCard) ||
                (
                    expectedCard &&
                    currentCard &&
                    (
                        expectedCard.selectionKey !==
                            currentCard.selectionKey ||
                        expectedCard.mask !== currentCard.mask
                    )
                );

            if (cardChanged) {
                setAutoCard(currentCard);

                setError(
                    "Карта для автоматической оплаты изменилась. " +
                    "Проверьте способ оплаты и нажмите «Оплатить»."
                );

                return;
            }

            if (
                currentCard &&
                !/^[a-f0-9]{64}$/.test(
                    currentCard.selectionKey || ""
                )
            ) {
                throw new Error(
                    "Не удалось подтвердить выбранную карту"
                );
            }

            paymentStarted = true;

            await onConfirm({
                provider: "tbank",

                paymentMode: currentCard
                    ? "saved_card"
                    : "redirect",

                platform: Capacitor.getPlatform(),

                nspkBankId: null,
                savedPaymentMethodId: null,
                agreementConfirmed: false,

                confirmFallback,

                ...(currentCard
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

            // После неизвестного результата не запускаем
            // повторное списание из этой шторки.
            if (paymentStarted) {
                setBlocked(true);
            }

        } finally {
            submitLock.current = false;
            setLoading(false);
        }

    }, [
        paymentService,
        onConfirm,
        redirectOnly,
        confirmFallback,
    ]);

    useEffect(() => {
        if (!open) return undefined;

        let active = true;

        setReady(false);
        setError("");
        setAutoCard(null);
        setFallback(false);
        setBlocked(false);

        paymentService.getCapabilities()
            .then(result => {
                if (!active) return;

                if (!result || result.success !== true) {
                    throw new Error("Не удалось подготовить оплату");
                }

                const card = redirectOnly
                    ? null
                    : result.autoPaymentCard || null;

                setAutoCard(card);
                setReady(true);

                // При наличии выбранной карты запускаем
                // автосписание без дополнительной кнопки.
                //
                // redirectConfirmed используется только
                // после явного подтверждения ручной оплаты
                // в существующей шторке задолженности.
                if (card || redirectConfirmed) {
                    void confirm(card);
                }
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

    }, [
        open,
        paymentService,
        confirm,
        redirectConfirmed,
        redirectOnly,
    ]);

    const handleClose = () => {
        if (fallbackResolver.current) {
            resolveFallback(false);
            return;
        }

        if (!submitLock.current) {
            onClose();
        }
    };

    const formattedAmount = amount == null
        ? null
        : Number(amount).toLocaleString("ru-RU") + " ₽";

    if (!open) return null;

    return (
        <BottomSheet
            open={open}
            onClose={handleClose}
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
                        onClick={handleClose}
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
                    {loading || !ready ? (
                        <div
                            className="cc-payment-progress"
                            role="status"
                        >
                            <span
                                className="cc-payment-spinner"
                                aria-hidden="true"
                            />

                            {loading
                                ? "Выполняем оплату…"
                                : "Подготовка оплаты…"}
                        </div>
                    ) : !blocked && (
                        <button
                            type="button"
                            className="cc-payment-submit"
                            onClick={() => {
                                if (fallback) {
                                    resolveFallback(true);
                                } else {
                                    void confirm(autoCard);
                                }
                            }}
                        >
                            {fallback
                                ? "Оплатить другим способом"
                                : formattedAmount
                                    ? "Оплатить " + formattedAmount
                                    : "Оплатить"}
                        </button>
                    )}

                    <small>
                        Безопасная оплата через Т-Банк
                    </small>
                </footer>
            </section>
        </BottomSheet>
    );
}
