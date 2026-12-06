"use strict";

const HIDDEN = "[HIDDEN]";

const SENSITIVE_KEYS = new Set([
    "token",
    "accounttoken",
    "accounttokenencrypted",
    "rebillid",
    "tbankrebillid",
    "providerrebillidencrypted",
    "requestkey",
    "providerrequestkey",
    "tokenfingerprint",
    "password",
    "secret",
    "authorization",
    "apikey",
    "apitoken",
    "accesskey",
    "accesstoken",
    "refreshtoken",
    "encryptionkey",
    "paymenttokenencryptionkey",
    "cardnumber",
    "carddata",
    "cardid",
    "providercardid",
    "tbankcardid",
    "pan",
    "cvv",
    "cvc",
    "cvv2",
    "cvc2",
    "cryptogram",
    "smscode",
    "otp",
    "cookie",
    "setcookie",
    "tbankpassword",
    "cargocampnotifysecret",
]);

function normalizeKey(key) {
    return String(key)
        .toLowerCase()
        .replace(/[^a-z0-9]/g, "");
}

function isSensitiveKey(key) {
    const normalized = normalizeKey(key);

    return (
        SENSITIVE_KEYS.has(normalized) ||
        /(?:password|secret|token|apikey|encryptionkey|rebillid|requestkey|fingerprint)$/
            .test(normalized)
    );
}

function redactSensitiveText(value) {
    if (value === null || value === undefined) {
        return value;
    }

    let text = String(value);

    // JWT.
    text = text.replace(
        /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g,
        HIDDEN
    );

    // Bearer и Basic Authorization.
    text = text.replace(
        /\b(Bearer|Basic)\s+[A-Za-z0-9._+/=-]+/gi,
        "$1 " + HIDDEN
    );

    // Ищем непосредственно конфиденциальные поля,
    // не поглощая значения обычных полей.
    const sensitiveAssignment =
        /(["']?)([A-Za-z][A-Za-z0-9_.-]*)\1(\s*[:=]\s*)/g;

    const valuePattern =
        /^(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s,;&}\]]+)/;

    const replacements = [];
    let assignment;

    while (
        (assignment = sensitiveAssignment.exec(text)) !== null
    ) {
        const [, quote, key] = assignment;

        if (!isSensitiveKey(key)) {
            continue;
        }

        const valueStart =
            sensitiveAssignment.lastIndex;

        const found = valuePattern.exec(
            text.slice(valueStart)
        );

        if (!found) {
            continue;
        }

        const raw = found[0];

        const wrapped =
            raw.startsWith('"')
                ? '"' + HIDDEN + '"'
                : raw.startsWith("'")
                    ? "'" + HIDDEN + "'"
                    : HIDDEN;

        replacements.push({
            start: valueStart,
            end: valueStart + raw.length,
            value: wrapped,
        });

        sensitiveAssignment.lastIndex =
            valueStart + raw.length;
    }

    for (const item of replacements.reverse()) {
        text =
            text.slice(0, item.start) +
            item.value +
            text.slice(item.end);
    }

    // Не оставляем потенциально полные
    // номера банковских карт.
    text = text.replace(
        /(?<!\d)(?:\d[ -]?){12,18}\d(?!\d)/g,
        HIDDEN
    );

    return text;
}

function redactSensitiveData(value) {
    const seen = new WeakSet();

    function visit(current, depth) {
        if (depth > 20) {
            return "[DEPTH_LIMIT]";
        }

        if (
            current === null ||
            current === undefined
        ) {
            return current;
        }

        if (typeof current === "string") {
            return redactSensitiveText(current);
        }

        if (typeof current === "bigint") {
            return current.toString();
        }

        if (
            typeof current === "number" ||
            typeof current === "boolean"
        ) {
            return current;
        }

        if (typeof current !== "object") {
            return HIDDEN;
        }

        if (current instanceof Date) {
            return current;
        }

        if (Buffer.isBuffer(current)) {
            return HIDDEN;
        }

        if (seen.has(current)) {
            return "[CIRCULAR]";
        }

        seen.add(current);

        try {
            if (Array.isArray(current)) {
                return current.map(
                    item => visit(item, depth + 1)
                );
            }

            const result = Object.create(null);

            for (const [key, item] of
                Object.entries(current)
            ) {
                if (
                    [
                        "__proto__",
                        "constructor",
                        "prototype",
                    ].includes(key)
                ) {
                    continue;
                }

                result[key] = isSensitiveKey(key)
                    ? HIDDEN
                    : visit(item, depth + 1);
            }

            return result;

        } finally {
            seen.delete(current);
        }
    }

    return visit(value, 0);
}

module.exports = {
    redactSensitiveText,
    redactSensitiveData,
    isSensitiveKey,
};
