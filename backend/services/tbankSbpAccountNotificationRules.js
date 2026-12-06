"use strict";

const {
    validateBindingRequestKey,
} = require("./tbankSbpBindingRules");

function isSbpAccountNotification(body) {
    return Boolean(
        body &&
        typeof body === "object" &&
        !Array.isArray(body) &&
        body.NotificationType !== "LINKCARD" &&
        (
            body.Status === "ACTIVE" ||
            body.Status === "INACTIVE"
        ) &&
        (
            Object.hasOwn(body, "AccountToken") ||
            Object.hasOwn(body, "RequestKey")
        )
    );
}

function normalizeSbpAccountNotification(body) {
    if (!isSbpAccountNotification(body)) {
        throw new Error(
            "Invalid SBP account notification"
        );
    }

    const rawKey = body.RequestKey;

    if (
        typeof rawKey !== "string" &&
        (
            typeof rawKey !== "number" ||
            !Number.isSafeInteger(rawKey)
        )
    ) {
        throw new Error(
            "Invalid SBP binding identifier"
        );
    }

    const requestKey =
        validateBindingRequestKey(
            String(rawKey)
        );

    const accountToken = body.AccountToken;

    if (
        typeof accountToken !== "string" ||
        !accountToken.trim() ||
        Buffer.byteLength(
            accountToken,
            "utf8"
        ) > 8192
    ) {
        throw new Error(
            "Invalid SBP account token"
        );
    }

    if (
        body.Status === "ACTIVE" &&
        body.Success !== true
    ) {
        throw new Error(
            "SBP binding is not confirmed"
        );
    }

    return {
        requestKey,
        accountToken,
        status: body.Status,
    };
}

module.exports = {
    isSbpAccountNotification,
    normalizeSbpAccountNotification,
};
