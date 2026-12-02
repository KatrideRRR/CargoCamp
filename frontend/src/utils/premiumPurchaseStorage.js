const PREFIX = "cc:premium:purchase:v1:";

export function readPremiumPurchase(userId) {
    if (!userId) return null;

    try {
        const raw = localStorage.getItem(
            PREFIX + userId
        );

        if (!raw) return null;

        const data = JSON.parse(raw);

        if (
            typeof data?.requestKey !== "string" ||
            !["tbank", "yookassa"].includes(data.provider) ||
            !["7d", "30d"].includes(data.duration) ||
            !["saved_card", "redirect", "redirect_bind"]
                .includes(data.paymentMode)
        ) {
            return null;
        }

        return data;
    } catch {
        return null;
    }
}

export function preparePremiumPurchase({
    userId,
    provider,
    duration,
    paymentMode,
}) {
    if (!userId) {
        throw new Error(
            "Не удалось установить пользователя"
        );
    }

    const existing =
        readPremiumPurchase(userId);

    if (existing) {
        return existing;
    }

    if (!window.crypto?.randomUUID) {
        throw new Error(
            "Не удалось создать идентификатор покупки"
        );
    }

    const purchase = {
        requestKey:
            window.crypto.randomUUID(),

        provider,
        duration,
        paymentMode,
    };

    // Не начинаем оплату, если не удалось
    // надёжно сохранить идентификатор.
    localStorage.setItem(
        PREFIX + userId,
        JSON.stringify(purchase)
    );

    return purchase;
}

export function clearPremiumPurchase(userId) {
    if (!userId) return;

    localStorage.removeItem(
        PREFIX + userId
    );
}
