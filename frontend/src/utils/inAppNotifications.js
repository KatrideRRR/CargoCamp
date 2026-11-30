const MAX_NOTIFICATION_AGE =
    2 * 60 * 1000;

const MAX_FUTURE_OFFSET =
    60 * 1000;

export const BANNER_NOTIFICATION_TYPES =
    new Set([
        "new_message",
        "order_request",
        "order_push",
        "express_available_nearby",
        "review_received",
        "vehicle_verification",
        "debt_order_request_sent",
        "debt_order_request_failed",
    ]);

export function getNotificationSessionUserId() {
    try {
        const token =
            localStorage.getItem(
                "authToken"
            );

        if (!token) {
            return null;
        }

        const payload =
            token.split(".")[1];

        if (!payload) {
            return null;
        }

        const normalized =
            payload
                .replace(/-/g, "+")
                .replace(/_/g, "/");

        const padded =
            normalized.padEnd(
                Math.ceil(
                    normalized.length / 4
                ) * 4,
                "="
            );

        const parsed =
            JSON.parse(
                atob(padded)
            );

        const id =
            validId(
                parsed.id ||
                parsed.userId
            );

        return id
            ? String(id)
            : null;

    } catch {
        return null;
    }
}

export function normalizeInAppNotification(
    raw,
    currentUserId,
    now = Date.now()
) {
    if (
        !raw ||
        typeof raw !== "object" ||
        !currentUserId
    ) {
        return null;
    }

    let data = raw.data || {};

    if (
        typeof data === "string"
    ) {
        try {
            data = JSON.parse(data);
        } catch {
            data = {};
        }
    }

    if (
        !data ||
        typeof data !== "object" ||
        Array.isArray(data)
    ) {
        data = {};
    }

    const type = String(
        raw.type ||
        data.type ||
        ""
    );

    if (
        !BANNER_NOTIFICATION_TYPES.has(
            type
        )
    ) {
        return null;
    }

    const recipientId =
        raw.userId ||
        data.targetUserId ||
        null;

    if (
        recipientId &&
        String(recipientId) !==
        String(currentUserId)
    ) {
        return null;
    }

    if (
        raw.isRead === true ||
        raw.isRead === 1 ||
        raw.isRead === "true" ||
        raw.isRead === "1"
    ) {
        return null;
    }

    const createdAt =
        raw.createdAt ||
        raw.created_at ||
        data.createdAt ||
        null;

    const timestamp =
        new Date(createdAt).getTime();

    if (
        !createdAt ||
        !Number.isFinite(timestamp) ||
        now - timestamp >
        MAX_NOTIFICATION_AGE ||
        timestamp - now >
        MAX_FUTURE_OFFSET
    ) {
        return null;
    }

    const notificationId =
        raw.notificationId ||
        raw.id ||
        data.notificationId ||
        null;

    const orderId =
        raw.orderId ||
        data.orderId ||
        data.expressOrderId ||
        null;

    const orderType =
        (
            raw.orderType ||
            data.orderType
        ) === "express"
            ? "express"
            : "regular";

    if (type === "order_request") {
        const creatorId =
            raw.creatorId ||
            data.creatorId ||
            recipientId;

        if (
            orderType !== "regular" ||
            !validId(orderId) ||
            (
                creatorId &&
                String(creatorId) !==
                String(currentUserId)
            )
        ) {
            return null;
        }
    }

    const messageId =
        raw.messageId ||
        data.messageId ||
        null;

    const title = String(
        raw.title ||
        data.title ||
        "CargoCamp"
    ).trim().slice(0, 120);

    const body = String(
        raw.body ||
        raw.message ||
        data.body ||
        data.message ||
        "Новое уведомление"
    ).trim().slice(0, 500);

    const key =
        notificationId
            ? `notification:${notificationId}`
            : messageId
                ? `message:${orderType}:${orderId}:${messageId}`
                : [
                    type,
                    orderType,
                    orderId,
                    timestamp,
                    title,
                    body,
                ].join(":");

    return {
        key,

        notificationId,

        userId: String(
            currentUserId
        ),

        type,

        title,
        body,

        orderId,
        orderType,
        messageId,

        createdAt:
            new Date(timestamp)
                .toISOString(),

        data: {
            ...data,
            type,
            orderId,
            orderType,
            messageId,
            notificationId,
        },
    };
}

function validId(value) {
    const id = Number(value);

    return (
        Number.isSafeInteger(id) &&
        id > 0
    )
        ? id
        : null;
}

export function getInAppNotificationTarget(
    notification,
    currentUserId
) {
    if (!notification) {
        return null;
    }

    const type =
        notification.type;

    const orderId =
        validId(
            notification.orderId
        );

    const userId =
        validId(currentUserId);

    const orderType =
        notification.orderType ===
        "express"
            ? "express"
            : "regular";

    if (
        type === "new_message" &&
        orderId
    ) {
        return `/messages/${orderType}/${orderId}`;
    }

    if (
        type ===
        "express_available_nearby" &&
        orderId
    ) {
        return `/express-order/${orderId}`;
    }

    if (
        type === "order_push" &&
        orderId
    ) {
        return orderType === "express"
            ? `/express-order/${orderId}`
            : `/order/${orderId}`;
    }

    if (
        type === "order_request" &&
        orderId &&
        userId
    ) {
        const params =
            new URLSearchParams({
                orderId:
                    String(orderId),

                reason:
                    "order_request",

                expand: "1",
            });

        return `/my-orders/${userId}?${params}`;
    }

    if (
        type === "review_received" &&
        userId
    ) {
        return `/complaints/${userId}`;
    }

    if (
        type ===
        "vehicle_verification"
    ) {
        return "/profile?section=verification";
    }

    if (
        [
            "debt_order_request_sent",
            "debt_order_request_failed",
        ].includes(type)
    ) {
        return orderId
            ? `/order/${orderId}`
            : "/profile";
    }

    return null;
}

export function shouldSuppressInAppNotification(
    notification,
    pathname
) {
    if (
        !notification ||
        !pathname
    ) {
        return false;
    }

    // Не показываем баннер нового сообщения,
    // если пользователь уже находится
    // непосредственно в этом чате.

    if (
        notification.type ===
        "new_message"
    ) {
        const expectedPath =
            `/messages/${notification.orderType}/${notification.orderId}`;

        return (
            pathname.replace(
                /\/$/,
                ""
            ) === expectedPath
        );
    }

    return false;
}