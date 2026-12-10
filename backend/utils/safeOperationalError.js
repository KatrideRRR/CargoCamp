"use strict";

function safeTag(value, fallback = "UNSPECIFIED") {
    return typeof value === "string" &&
        /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(value)
        ? value
        : fallback;
}

function safeOperationalError(error) {
    return {
        name: safeTag(error?.name, "Error"),
        code: safeTag(
            error?.code ??
            error?.original?.code ??
            error?.parent?.code ??
            error?.cause?.code
        ),
    };
}

function smsProviderFailureCode(data, recipient) {
    for (const raw of [
        recipient?.status_code,
        data?.status_code,
    ]) {
        if (
            typeof raw !== "number" &&
            typeof raw !== "string"
        ) {
            continue;
        }

        if (!/^[1-9]\d{2}$/.test(String(raw))) {
            continue;
        }

        const code = Number(raw);

        if (code !== 100) {
            return `SMS_RU_${code}`;
        }
    }

    return "SMS_RU_INVALID_RESPONSE";
}

function smsTransportFailureCode(error) {
    const allowed = new Set([
        "ECONNABORTED",
        "ECONNRESET",
        "ECONNREFUSED",
        "ETIMEDOUT",
        "ENOTFOUND",
        "EAI_AGAIN",
        "ENETUNREACH",
        "EHOSTUNREACH",
        "ERR_NETWORK",
        "ERR_BAD_RESPONSE",
        "ERR_BAD_REQUEST",
    ]);

    if (allowed.has(error?.code)) {
        return error.code;
    }

    return "SMS_RU_TRANSPORT_FAILED";
}

module.exports = {
    safeOperationalError,
    smsProviderFailureCode,
    smsTransportFailureCode,
};
