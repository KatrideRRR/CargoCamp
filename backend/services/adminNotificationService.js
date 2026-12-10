const axios = require("axios");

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
                                     }) {
    try {
        // Читаем настройки в момент отправки.
        // Это исключает проблему раннего импорта.
        const notifyUrl =
            process.env.CARGOCAMP_NOTIFY_URL ||
            "https://notify.cargocamp.ru/notify";

        const notifySecret =
            process.env.CARGOCAMP_NOTIFY_SECRET;

        if (!notifySecret) {
            console.error(
                "[adminNotification] CARGOCAMP_NOTIFY_SECRET is not configured"
            );

            return {
                success: false,
                skipped: true,
            };
        }

        if (!ALLOWED_TOPICS.has(topic)) {
            console.error(
                "[adminNotification] Unknown topic"
            );

            return {
                success: false,
                skipped: true,
            };
        }

        const response = await axios.post(
            notifyUrl,
            {
                topic,

                title: sanitizeMessage(title),
                message: sanitizeMessage(message),


                ...(buttonText && buttonUrl
                    ? {

                        buttonText:
                            sanitizeMessage(buttonText),


                        buttonUrl:
                            cleanValue(buttonUrl),
                    }
                    : {}),
            },
            {
                headers: {
                    Authorization:
                        `Bearer ${notifySecret}`,

                    "Content-Type":
                        "application/json",
                },

                timeout: 8000,
            }
        );

        return {
            success: true,
            data: response.data,
        };

    } catch (error) {
        // Не выводим Axios config, headers
        // и тело запроса с секретами.
        console.error(
            "[adminNotification] send failed:",
            error?.code ||
            error?.response?.status ||
            "NOTIFY_UNAVAILABLE"
        );

        return {
            success: false,
            errorCode: "NOTIFY_UNAVAILABLE",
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