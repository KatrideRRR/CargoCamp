const ALLOWED_PARAMS = new Set([
    "bindReturn",
    "bindToken",
    "premiumReturn",
    "debtReturn",
    "debtIntentId",
    "promoReturn",
    "paymentId",
    "orderId",
    "provider",
]);

export function parsePaymentReturn(rawUrl) {
    try {
        const url = new URL(rawUrl);

        if (
            url.protocol !== "cargocamp:" ||
            url.hostname !== "payment-return" ||
            url.username ||
            url.password ||
            url.port ||
            url.hash ||
            !["", "/"].includes(url.pathname)
        ) {
            return null;
        }

        const target =
            url.searchParams.get("target") || "/profile";

        if (
            target !== "/profile" &&
            target !== "/orders" &&
            !/^\/my-orders\/[1-9]\d*$/.test(target) &&
            !/^\/order\/[1-9]\d*$/.test(target) &&
            !/^\/express-order\/[1-9]\d*$/.test(target)
        ) {
            return null;
        }

        const params = new URLSearchParams();

        for (const [key, value] of url.searchParams) {
            if (
                !ALLOWED_PARAMS.has(key) ||
                value.length > 256
            ) {
                continue;
            }

            if (
                key.endsWith("Return") &&
                !["0", "1"].includes(value)
            ) {
                continue;
            }

            if (
                key === "provider" &&
                !["tbank", "yookassa"].includes(value)
            ) {
                continue;
            }

            params.set(key, value);
        }

        const query = params.toString();

        return `${target}${query ? `?${query}` : ""}`;
    } catch {
        return null;
    }
}
