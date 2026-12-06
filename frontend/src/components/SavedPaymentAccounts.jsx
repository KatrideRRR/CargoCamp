import React, {
    useCallback,
    useEffect,
    useState,
} from "react";

import {
    unifiedPaymentService,
} from "../services/unifiedPaymentService";

import "../styles/unifiedPaymentSheet.css";

export default function SavedPaymentAccounts({
    open = true,
}) {
    const [accounts, setAccounts] = useState([]);
    const [loading, setLoading] = useState(false);
    const [removing, setRemoving] = useState(null);
    const [error, setError] = useState("");

    const load = useCallback(async () => {
        setLoading(true);
        setError("");

        try {
            const result =
                await unifiedPaymentService
                    .getSavedAccounts();

            if (result?.success === false) {
                throw new Error(
                    "Не удалось получить счета"
                );
            }

            setAccounts(result.accounts || []);
        } catch {
            setError(
                "Не удалось загрузить сохранённые счета"
            );
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        if (open) void load();
    }, [open, load]);

    async function remove(id) {
        if (removing != null) return;

        setRemoving(id);
        setError("");

        try {
            const result =
                await unifiedPaymentService
                    .removeSavedAccount(id);

            if (result?.success === false) {
                throw new Error(
                    result.error ||
                    "Не удалось удалить счёт"
                );
            }

            setAccounts(previous =>
                previous.filter(
                    account =>
                        String(account.id) !== String(id)
                )
            );
        } catch {
            setError(
                "Не удалось удалить банковский счёт"
            );
        } finally {
            setRemoving(null);
        }
    }

    if (!open) return null;

    return (
        <div className="cc-saved-payment-accounts">
            <h4>Банковские счета СБП</h4>

            {loading ? (
                <p>Загрузка…</p>
            ) : accounts.length ? (
                accounts.map(account => (
                    <div
                        className="cc-payment-option"
                        key={account.id}
                    >
                        <div>
                            <strong>
                                {account.bankName ||
                                    "Банковский счёт"}
                            </strong>

                            <small>
                                Сохранённый способ оплаты
                            </small>
                        </div>

                        <button
                            type="button"
                            disabled={removing != null}
                            className="cc-payment-remove"
                            onClick={() =>
                                remove(account.id)
                            }
                        >
                            {removing === account.id
                                ? "Удаляем…"
                                : "Удалить"}
                        </button>
                    </div>
                ))
            ) : (
                <p className="cc-payment-hint">
                    Сохранённых банковских счетов нет.
                    Вы можете сохранить счёт
                    при следующей оплате через СБП.
                </p>
            )}

            {error && (
                <p
                    role="alert"
                    className="cc-payment-error"
                >
                    {error}
                </p>
            )}
        </div>
    );
}
