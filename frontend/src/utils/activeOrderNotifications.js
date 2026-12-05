const CHANGE_TYPES = new Set([
    "order_change_proposed",
    "order_change_approve",
    "order_change_reject",
    "order_change_cancel",
]);

const DOCUMENT_TYPES = new Set([
    "assignment_signing_requested",
    "order_change_agreement_created",
]);

const COMPLETION_TYPES = new Set([
    "order_completion_requested",
    "order_completion_reminder",
]);

export function getActiveNotificationSection(item) {
    switch (item?.type) {
        case "new_message":
            return "messages";

        case "dispute_opened":
            return "dispute";

        default:
            break;
    }

    if (CHANGE_TYPES.has(item?.type)) {
        return "changes";
    }

    if (DOCUMENT_TYPES.has(item?.type)) {
        return "documents";
    }

    if (COMPLETION_TYPES.has(item?.type)) {
        return "completion";
    }

    return null;
}

export function getActiveNotificationId(item) {
    const id =
        item?.id ??
        item?.notificationId ??
        item?.data?.notificationId;

    return id == null ? null : String(id);
}

export function isNotificationRead(item) {
    return (
        item?.isRead === true ||
        item?.isRead === 1 ||
        item?.isRead === "1"
    );
}

export function isActiveOrderNotification(item) {
    return Boolean(
        item?.orderId &&
        getActiveNotificationSection(item)
    );
}
