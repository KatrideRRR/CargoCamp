"use strict";

const crypto = require("node:crypto");

function getKey() {
    const value = String(
        process.env.PAYMENT_TOKEN_ENCRYPTION_KEY || ""
    ).trim();

    if (!/^[a-f0-9]{64}$/i.test(value)) {
        throw new Error(
            "Payment token encryption key is not configured"
        );
    }

    return Buffer.from(value, "hex");
}

function getContext({ userId, methodType } = {}) {
    const id = Number(userId);

    if (
        !Number.isSafeInteger(id) ||
        id <= 0 ||
        !["card", "sbp"].includes(methodType)
    ) {
        throw new Error(
            "Invalid payment token context"
        );
    }

    return Buffer.from(
        `cargocamp:tbank:v1:${id}:${methodType}`,
        "utf8"
    );
}

function encryptPaymentToken(token, context) {
    if (
        typeof token !== "string" ||
        !token.trim() ||
        Buffer.byteLength(token, "utf8") > 8192
    ) {
        throw new Error("Invalid payment token");
    }

    const aad = getContext(context);

    const iv = crypto.randomBytes(12);

    const cipher = crypto.createCipheriv(
        "aes-256-gcm",
        getKey(),
        iv
    );

    cipher.setAAD(aad);

    const encrypted = Buffer.concat([
        cipher.update(token, "utf8"),
        cipher.final(),
    ]);

    const tag = cipher.getAuthTag();

    return [
        "v1",
        iv.toString("base64"),
        tag.toString("base64"),
        encrypted.toString("base64"),
    ].join(".");
}

function decryptPaymentToken(value, context) {
    if (typeof value !== "string") {
        throw new Error("Invalid encrypted token");
    }

    const parts = value.split(".");

    if (
        parts.length !== 4 ||
        parts[0] !== "v1"
    ) {
        throw new Error("Invalid encrypted token format");
    }

    const [, iv64, tag64, encrypted64] = parts;

    const iv = Buffer.from(iv64, "base64");
    const tag = Buffer.from(tag64, "base64");
    const encrypted = Buffer.from(encrypted64, "base64");

    if (
        iv.length !== 12 ||
        tag.length !== 16 ||
        !encrypted.length ||
        encrypted.length > 8192
    ) {
        throw new Error("Invalid encrypted token data");
    }

    const decipher = crypto.createDecipheriv(
        "aes-256-gcm",
        getKey(),
        iv
    );

    decipher.setAAD(getContext(context));
    decipher.setAuthTag(tag);

    return Buffer.concat([
        decipher.update(encrypted),
        decipher.final(),
    ]).toString("utf8");
}

function fingerprintPaymentToken(token, context) {
    if (
        typeof token !== "string" ||
        !token.trim() ||
        Buffer.byteLength(token, "utf8") > 8192
    ) {
        throw new Error("Invalid payment token");
    }

    return crypto
        .createHmac("sha256", getKey())
        .update("cargocamp:payment-token-fingerprint:v1")
        .update("\0")
        .update(getContext(context))
        .update("\0")
        .update(token, "utf8")
        .digest("hex");
}

module.exports = {
    encryptPaymentToken,
    decryptPaymentToken,
    fingerprintPaymentToken,
};
