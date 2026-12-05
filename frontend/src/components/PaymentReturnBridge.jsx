import React, { useState } from "react";
import { Capacitor } from "@capacitor/core";
import { useLocation } from "react-router-dom";
import { parsePaymentReturn } from "../utils/paymentReturn";

const RETURN_KEYS = [
    "bindReturn",
    "premiumReturn",
    "debtReturn",
    "promoReturn",
];

function getAppLink(pathname, search) {
    if (Capacitor.isNativePlatform()) return null;

    if (!/Android|iPhone|iPad|iPod/i.test(navigator.userAgent)) {
        return null;
    }

    const params = new URLSearchParams(search);

    if (!RETURN_KEYS.some(key =>
        ["0", "1"].includes(params.get(key))
    )) {
        return null;
    }

    params.set("target", pathname);

    const candidate =
        `cargocamp://payment-return?${params.toString()}`;

    const target = parsePaymentReturn(candidate);

    if (!target) return null;

    const url = new URL(target, "https://cargocamp.ru");
    const safeParams = new URLSearchParams(url.search);

    safeParams.set("target", url.pathname);

    return `cargocamp://payment-return?${safeParams.toString()}`;
}

export default function PaymentReturnBridge() {
    const location = useLocation();

    const [dismissed, setDismissed] = useState(null);

    const appLink = getAppLink(
        location.pathname,
        location.search
    );

    if (!appLink || dismissed === appLink) {
        return null;
    }

    return (
        <div
            role="dialog"
            aria-modal="true"
            aria-label="Возврат в CargoCamp"
            style={{
                position: "fixed",
                inset: 0,
                zIndex: 2147483647,
                background: "rgba(0,0,0,.65)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                padding: 20,
            }}
        >
            <div style={{
                width: "100%",
                maxWidth: 380,
                padding: 24,
                borderRadius: 24,
                background: "#ffffff",
                color: "#172033",
                textAlign: "center",
                boxShadow: "0 12px 50px rgba(0,0,0,.2)",
            }}>
                <h2 style={{ margin: "0 0 12px" }}>
                    CargoCamp
                </h2>

                <p style={{ margin: "0 0 20px" }}>
                    Вернитесь в приложение для проверки
                    результата банковской операции.
                </p>

                <a
                    href={appLink}
                    style={{
                        display: "block",
                        padding: 15,
                        borderRadius: 14,
                        background: "#0759D3",
                        color: "#ffffff",
                        textDecoration: "none",
                        fontWeight: 600,
                    }}
                >
                    Открыть CargoCamp
                </a>

                <button
                    type="button"
                    onClick={() => setDismissed(appLink)}
                    style={{
                        width: "100%",
                        marginTop: 10,
                        padding: 14,
                        background: "transparent",
                        border: 0,
                        color: "#64748b",
                        fontSize: 15,
                        cursor: "pointer",
                    }}
                >
                    Продолжить в браузере
                </button>
            </div>
        </div>
    );
}
