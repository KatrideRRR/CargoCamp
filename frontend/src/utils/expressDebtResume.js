const MAX_AGE = 30 * 60 * 1000;

const validId = value =>
    Number.isSafeInteger(Number(value)) &&
    Number(value) > 0;

const storageKey = userId =>
    `cargocamp:express-debt-resume:${Number(userId)}`;

export function rememberExpressDebtAction({
    userId,
    action,
    payment,
}) {
    if (
        !validId(userId) ||
        !validId(action?.orderId) ||
        !validId(payment?.intentId) ||
        payment.requestStatus !== "not_required" ||
        payment.orderId != null ||
        !["accept", "reservation"].includes(action.type) ||
        (
            action.type === "reservation" &&
            !validId(action.sourceOrderId)
        ) ||
        !["creating", "pending", "unknown", "succeeded"]
            .includes(payment.paymentStatus)
    ) {
        return false;
    }

    try {
        localStorage.setItem(
            storageKey(userId),
            JSON.stringify({
                userId: Number(userId),
                intentId: Number(payment.intentId),
                type: action.type,
                orderId: Number(action.orderId),
                sourceOrderId:
                    action.type === "reservation"
                        ? Number(action.sourceOrderId)
                        : null,
                expiresAt: Date.now() + MAX_AGE,
            })
        );

        return true;
    } catch {
        return false;
    }
}

export function readExpressDebtAction(userId, intentId) {
    if (!validId(userId)) return null;

    try {
        const action = JSON.parse(
            localStorage.getItem(storageKey(userId))
        );

        if (
            !action ||
            action.userId !== Number(userId) ||
            !validId(action.intentId) ||
            !validId(action.orderId) ||
            !Number.isFinite(action.expiresAt) ||
            action.expiresAt <= Date.now() ||
            !["accept", "reservation"].includes(action.type) ||
            (
                action.type === "reservation" &&
                !validId(action.sourceOrderId)
            )
        ) {
            localStorage.removeItem(storageKey(userId));
            return null;
        }

        if (
            intentId !== undefined &&
            Number(intentId) !== action.intentId
        ) {
            return null;
        }

        return action;
    } catch {
        return null;
    }
}

export function consumeExpressDebtAction({
    userId,
    profile,
    payment,
}) {
    if (
        Number(profile?.id) !== Number(userId) ||
        Number(profile?.debt) !== 0 ||
        payment?.paymentStatus !== "succeeded" ||
        payment.requestStatus !== "not_required" ||
        payment.orderId != null ||
        !validId(payment.intentId)
    ) {
        return null;
    }

    const action = readExpressDebtAction(
        userId,
        payment.intentId
    );

    if (!action) return null;

    try {
        // Используем подтверждённое намерение
        // один раз, до отправки запроса.
        localStorage.removeItem(storageKey(userId));

        return action;
    } catch {
        return null;
    }
}
