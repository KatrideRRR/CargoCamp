"use strict";

const crypto = require("node:crypto");

const WINDOW_MS = 15 * 60 * 1000;
const MAX_ENTRIES = 10000;

const attempts = new Map();

function hash(value) {
    return crypto
        .createHash("sha256")
        .update(value)
        .digest("hex");
}

function adminMobileLoginLimiter(req, res, next) {
    const now = Date.now();

    for (const [key, entry] of attempts) {
        if (entry.expiresAt <= now) {
            attempts.delete(key);
        }
    }

    const ip = String(
        req.ip ||
        req.socket.remoteAddress ||
        "unknown"
    );

    const phone =
        typeof req.body?.phone === "string" &&
        /^\d{11}$/.test(req.body.phone)
            ? req.body.phone
            : null;

    const keys = [
        {
            key: `ip:${hash(ip)}`,
            limit: 10,
        },
        ...(phone ? [{
            key: `phone:${hash(phone)}`,
            limit: 5,
        }] : []),
    ];

    for (const item of keys) {
        const entry = attempts.get(item.key);

        if (
            entry &&
            entry.count >= item.limit
        ) {
            res.set(
                "Retry-After",
                String(
                    Math.ceil(
                        (entry.expiresAt - now) /
                        1000
                    )
                )
            );

            return res.status(429).json({
                success: false,
                message:
                    "Слишком много попыток входа. Повторите позже.",
            });
        }
    }

    if (attempts.size + keys.length > MAX_ENTRIES) {
        res.set("Retry-After", "900");

        return res.status(429).json({
            success: false,
            message:
                "Временно превышен лимит запросов",
        });
    }

    for (const item of keys) {
        const entry = attempts.get(item.key) || {
            count: 0,
            expiresAt: now + WINDOW_MS,
        };

        entry.count++;

        attempts.set(item.key, entry);
    }

    return next();
}

module.exports = {
    adminMobileLoginLimiter,

    resetForTests() {
        attempts.clear();
    },
};
