const { adminMobileLoginLimiter } = require("../utils/adminMobileLoginLimiter");
"use strict";

const express = require("express");
const bcrypt = require("bcrypt");

const { User } = require("../models");

const {
    createAuthSession,
    refreshAuthSession,
    revokeAuthSession,
} = require("../services/authSessionService");

const router = express.Router();

const MOBILE_ORIGINS = new Set([
    "capacitor://localhost",
    "https://localhost",
]);

router.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    res.set("Pragma", "no-cache");

    const origin = req.get("Origin");

    if (!MOBILE_ORIGINS.has(origin)) {
        return res.status(403).json({
            success: false,
            message: "Недопустимый источник запроса",
        });
    }

    next();
});

function readRefreshToken(req) {
    const value = req.body?.refreshToken;

    return typeof value === "string" &&
        /^[a-f0-9]{96}$/.test(value)
        ? value
        : null;
}

function sendSession(res, session) {
    return res.json({
        success: true,
        token: session.token,
        refreshToken: session.refreshToken,
        expiresAt: session.expiresAt,
    });
}

router.post("/login", adminMobileLoginLimiter, async (req, res) => {
    const phone = req.body?.phone;
    const password = req.body?.password;

    if (
        typeof phone !== "string" ||
        !/^\d{11}$/.test(phone) ||
        typeof password !== "string" ||
        !password ||
        password.length > 256
    ) {
        return res.status(400).json({
            success: false,
            message: "Некорректные данные для входа",
        });
    }

    try {
        const user = await User.findOne({
            where: { phone },
        });

        if (
            !user ||
            user.role !== "admin" ||
            user.accountDeletionState !== "active" ||
            !await bcrypt.compare(password, user.password)
        ) {
            return res.status(401).json({
                success: false,
                message: "Неверные данные для входа",
            });
        }

        const session = await createAuthSession(
            user,
            "admin"
        );

        return sendSession(res, session);
    } catch (error) {
        console.error(
            "[AdminMobileSession] login failed",
            error.name
        );

        return res.status(500).json({
            success: false,
            message: "Не удалось выполнить вход",
        });
    }
});

router.post("/refresh", async (req, res) => {
    const refreshToken = readRefreshToken(req);

    if (!refreshToken) {
        return res.status(401).json({
            success: false,
            message: "Сессия отсутствует",
        });
    }

    try {
        const session = await refreshAuthSession(
            refreshToken,
            "admin"
        );

        return sendSession(res, session);
    } catch (error) {
        const status = [401, 403].includes(error.status)
            ? error.status
            : 500;

        return res.status(status).json({
            success: false,
            message: status === 500
                ? "Не удалось обновить сессию"
                : "Административная сессия завершена",
        });
    }
});

router.post("/logout", async (req, res) => {
    const refreshToken = readRefreshToken(req);

    if (!refreshToken) {
        return res.status(400).json({
            success: false,
            message: "Некорректная сессия",
        });
    }

    try {
        await revokeAuthSession(
            refreshToken,
            "admin"
        );

        return res.json({
            success: true,
        });
    } catch {
        return res.status(500).json({
            success: false,
            message: "Не удалось завершить сессию",
        });
    }
});

module.exports = router;
