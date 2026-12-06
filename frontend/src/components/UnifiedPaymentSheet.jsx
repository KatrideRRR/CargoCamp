import React, { useEffect, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { CardBindingAgreement } from "./AgreementModal";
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
    savedCard = null,
}) {
    const [capabilities, setCapabilities] = useState(null);
    const [selection, setSelection] = useState("redirect");
    const [saveCard, setSaveCard] = useState(false);
    const [loading, setLoading] = useState(true);
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState("");

    const submitLock = useRef(false);

    const available = capabilities?.purposes?.[purpose] || {};
    const hasCard = Boolean(available.savedCard && savedCard);
    const canSave = available.cardBinding ?? (purpose === "premium");

    const formattedAmount = amount == null
        ? null
        : Number(amount).toLocaleString("ru-RU") + " ₽";

    useEffect(() => {
        if (!open) return undefined;

        let active = true;

        setCapabilities(null);
        setSelection("redirect");
        setSaveCard(false);
        setError("");
        setLoading(true);

        paymentService.getCapabilities()
            .then(settings => {
                if (!active) return;

                if (!settings || settings.success === false) {
                    throw new Error("Не удалось загрузить оплату");
                }

                setCapabilities(settings);

                if (
                    settings.purposes?.[purpose]?.savedCard &&
                    savedCard
                ) {
                    setSelection("saved_card");
                }
            })
            .catch(error => {
                if (active) {
                    setError(
                        error.message ||
                        "Не удалось загрузить оплату"
                    );
                }
            })
            .finally(() => {
                if (active) setLoading(false);
            });

        return () => {
            active = false;
        };
    }, [open, paymentService, purpose, savedCard]);

    function choose(mode) {
        setSelection(mode);
        setSaveCard(false);
        setError("");
    }

    async function confirm() {
        if (
            submitLock.current ||
            loading ||
            !capabilities ||
            !available.card
        ) {
            return;
        }

        if (selection === "saved_card" && !hasCard) {
            setError("Привязанная карта недоступна");
            return;
        }

        submitLock.current = true;
        setSubmitting(true);
        setError("");

        try {
            const binding =
                selection === "redirect" &&
                canSave &&
                saveCard;

            await onConfirm({
                provider: "tbank",
                paymentMode: binding
                    ? "redirect_bind"
                    : selection,
                platform: Capacitor.getPlatform(),
                nspkBankId: null,
                savedPaymentMethodId: null,
                agreementConfirmed: Boolean(binding),
            });
        } catch (error) {
            setError(
                error?.response?.data?.error ||
                error.message ||
                "Не удалось начать оплату"
            );
        } finally {
            submitLock.current = false;
            setSubmitting(false);
        }
    }

    if (!open) return null;

    return (
        <BottomSheet
            open={open}
            onClose={() => {
                if (!submitting) onClose();
            }}
            busy={submitting}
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
                        disabled={submitting}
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

                    {loading && (
                        <div className="cc-payment-hint">
                            Загрузка…
                        </div>
                    )}

                    {!loading && capabilities && (
                        <>
                            {hasCard && (
                                <button
                                    type="button"
                                    disabled={submitting}
                                    className={
                                        "cc-payment-option " +
                                        (
                                            selection === "saved_card"
                                                ? "is-selected"
                                                : ""
                                        )
                                    }
                                    onClick={() => choose("saved_card")}
                                >
                                    <div>
                                        <strong>
                                            {savedCard.mask ||
                                                "Привязанная карта"}
                                        </strong>

                                        <small>Привязанная карта</small>
                                    </div>

                                    <span className="cc-payment-radio"/>
                                </button>
                            )}

                            {available.card && (
                                <button
                                    type="button"
                                    disabled={submitting}
                                    className={
                                        "cc-payment-option " +
                                        (
                                            selection === "redirect"
                                                ? "is-selected"
                                                : ""
                                        )
                                    }
                                    onClick={() => choose("redirect")}
                                >
                                    <div>
                                        <strong>
                                            {hasCard
                                                ? "Другой способ оплаты"
                                                : "Оплата через банк"}
                                        </strong>

                                        <small>
                                            На платёжной странице Т-Банка
                                        </small>
                                    </div>

                                    <span className="cc-payment-radio"/>
                                </button>
                            )}

                            {canSave &&
                                selection === "redirect" && (
                                <CardBindingAgreement
                                    checked={saveCard}
                                    onCheckedChange={setSaveCard}
                                    disabled={submitting}
                                />
                            )}
                        </>
                    )}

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
                        disabled={
                            loading ||
                            submitting ||
                            !capabilities ||
                            !available.card
                        }
                        onClick={confirm}
                    >
                        {submitting
                            ? "Подготовка оплаты…"
                            : formattedAmount
                                ? `Оплатить ${formattedAmount}`
                                : "Перейти к оплате"}
                    </button>

                    <small>
                        Безопасная оплата через Т-Банк
                    </small>
                </footer>
            </section>
        </BottomSheet>
    );
}
