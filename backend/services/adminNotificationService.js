
const {
    redactSensitiveText,
} = require("../utils/sensitiveDataRedaction");

const {
    createErrorMonitor,
} = require("./operationalErrorMonitor");

const ADMIN_PANEL_URL =
    process.env.ADMIN_PANEL_URL ||
    "https://admin.cargocamp.ru";

const ALLOWED_TOPICS = new Set([
    "support",
    "ideas",
    "disputes",
    "verification",
    "vehicles",
    "payments",
    "system",
    "account_deletion",
]);

function cleanValue(value) {
    if (value === null || value === undefined) {
        return "";
    }

    return String(value).trim();
}

function sanitizeMessage(value) {
    let text = redactSensitiveText(
        cleanValue(value)
    );

    if (text.length > 3500) {
        text =
            text.slice(0, 3500) +
            "\n\n[сообщение сокращено]";
    }

    return text;
}


async function sendAdminNotification({
    topic,
    title,
    message,
    buttonText,
    buttonUrl,
    severity = "info",
    transaction = null,
    eventKey = null,
    taskResource = null,
}) {
    if (!ALLOWED_TOPICS.has(topic)) {
        console.error(
            "[AdminNotifications] Unknown topic"
        );

        return {
            success: false,
            skipped: true,
        };
    }

    try {
        const {
            persistAdminNotification,
        } = require(
            "./adminNotificationDeliveryService"
        );

        const result =
            await persistAdminNotification({
                topic,
                title: sanitizeMessage(title),
                message: sanitizeMessage(message),
                buttonUrl,
                severity,
                ...(transaction ? { transaction } : {}),
                ...(eventKey !== null ? { eventKey } : {}),
                ...(taskResource !== null ? { taskResource } : {}),
            });

        const publishUpdate = () => {
            try {
                const { getIo } = require("../socket");
                getIo()?.to("admin_notification_updates")
                    .emit("admin_notifications_changed");
            } catch {
                // HTTP synchronization remains available.
            }
        };

        if (transaction) {
            transaction.afterCommit(publishUpdate);
        } else {
            publishUpdate();
        }

        return {
            success: true,
            notificationId: result.notificationId,
        };

    } catch (error) {
        if (transaction) {
            throw error;
        }

        console.error(
            "[AdminNotifications] persistence failed:",
            error?.code ||
            error?.name ||
            "UNKNOWN_ERROR"
        );

        return {
            success: false,
            errorCode:
                "ADMIN_NOTIFICATION_STORAGE_FAILED",
        };
    }
}

function adminUserUrl(userId) {
    return `${ADMIN_PANEL_URL}/users/${userId}`;
}

function adminUsersUrl() {
    return `${ADMIN_PANEL_URL}/users`;
}

function adminDisputeUrl(disputeId) {
    return `${ADMIN_PANEL_URL}/disputes/${disputeId}`;
}

function adminOrderUrl(orderId) {
    return `${ADMIN_PANEL_URL}/orders/${orderId}`;
}

function adminExpressOrderUrl(orderId) {
    return `${ADMIN_PANEL_URL}/express-orders/${orderId}`;
}


let incidentJournal = null;

function initializeIncidentJournal() {
    try {
        const path = require("node:path");
        const {
            createIncidentJournal,
        } = require("./operationalIncidentJournal");

        incidentJournal = createIncidentJournal({
            directory:
                process.env.OPERATIONAL_LOGS_DIR ||
                path.resolve(
                    __dirname,
                    "..",
                    "operational-logs"
                ),
        });

        try {
            const restored = operationalMonitor.restore(
                incidentJournal.loadState()
            );

            console.info(
                "[OperationalJournal] restored groups:",
                restored
            );
        } catch {
            console.error(
                "[OperationalJournal] state restore failed"
            );
        }

        console.info("[OperationalJournal] initialized");

        return true;
    } catch {
        console.error(
            "[OperationalJournal] initialization failed"
        );

        return false;
    }
}

const operationalMonitor = createErrorMonitor({
    send: sendAdminNotification,
    saveState: (groups) => {
        if (incidentJournal) {
            try {
                incidentJournal.saveState(groups);
            } catch {
                console.error(
                    "[OperationalJournal] state save failed"
                );
            }
        }
    },
    log: (event) => {
        console.error(
            "[OperationalIncident]",
            JSON.stringify(event)
        );

        if (incidentJournal) {
            try {
                incidentJournal.append(event);
            } catch {
                console.error(
                    "[OperationalJournal] write failed"
                );
            }
        }
    },
});

function notifySystemError(options = {}) {
    return operationalMonitor.record(options);
}

function flushSystemErrorSummaries() {
    return operationalMonitor.flush();
}

module.exports = {
    sendAdminNotification,
    adminUserUrl,
    adminDisputeUrl,
    adminUsersUrl,
    adminOrderUrl,
    adminExpressOrderUrl,
    notifySystemError,
    flushSystemErrorSummaries,
    initializeIncidentJournal,
};