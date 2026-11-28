import React, { useRef, useState } from "react";
import { FileText } from "lucide-react";

import axiosInstance from "../utils/axiosInstance";
import { Button } from "./ui";

export default function EnsureCompletionActButton({
    orderId,
    onCreated,
}) {
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");

    const running = useRef(false);

    async function createAct(event) {
        event.stopPropagation();

        if (running.current || !orderId) return;

        running.current = true;
        setLoading(true);
        setError("");

        try {
            const response = await axiosInstance.post(
                `/orders/${orderId}/ensure-completion-act`,
                {}
            );

            if (!response.data?.success) {
                throw new Error(
                    "Не удалось сформировать акт"
                );
            }

            if (!response.data?.act) {
                throw new Error(
                    "Для этого заказа электронный акт пока недоступен"
                );
            }

            await onCreated?.();

        } catch (requestError) {
            setError(
                requestError.response?.data?.message ||
                requestError.message ||
                "Не удалось сформировать акт"
            );
        } finally {
            running.current = false;
            setLoading(false);
        }
    }

    return (
        <div className="cc-history-ensure-act">
            <FileText size={23} aria-hidden="true" />

            <strong>Акт завершения заказа</strong>

            <p>
                Электронный акт ещё не сформирован.
                Попробуйте сформировать документ повторно.
            </p>

            <Button
                fullWidth
                variant="secondary"
                loading={loading}
                disabled={loading}
                onClick={createAct}
            >
                Сформировать акт
            </Button>

            {error && (
                <p role="alert" className="cc-history-act-error">
                    {error}
                </p>
            )}
        </div>
    );
}
