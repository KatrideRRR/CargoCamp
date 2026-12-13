import { Capacitor } from "@capacitor/core";
import { FirebaseMessaging } from "@capacitor-firebase/messaging";
import { jwtDecode } from "jwt-decode";

import axiosInstance from "./axiosInstance";
import { getAdminAccessToken } from "./adminSession";

let registrationPromise = null;
let registeredToken = null;
let registeredSession = null;
let generation = 0;
let suspended = false;

function getSessionId() {
    try {
        const payload = jwtDecode(
            getAdminAccessToken() || ""
        );

        return payload.role === "admin" &&
            payload.scope === "admin" &&
            payload.sid
            ? String(payload.sid)
            : null;
    } catch {
        return null;
    }
}

export function isAdminPushAvailable() {
    return Capacitor.isNativePlatform();
}

export async function registerAdminPush() {
    if (!isAdminPushAvailable() || suspended) {
        return false;
    }

    const sessionId = getSessionId();

    if (!sessionId) return false;

    if (registrationPromise) {
        return registrationPromise;
    }

    const currentGeneration = generation;

    registrationPromise = (async () => {
        let permission =
            await FirebaseMessaging.checkPermissions();

        if (permission.receive === "prompt") {
            permission =
                await FirebaseMessaging.requestPermissions();
        }

        if (permission.receive !== "granted") {
            return false;
        }

        const { token } =
            await FirebaseMessaging.getToken();

        if (
            !token ||
            suspended ||
            generation !== currentGeneration ||
            getSessionId() !== sessionId
        ) {
            return false;
        }

        if (
            registeredToken === token &&
            registeredSession === sessionId
        ) {
            return true;
        }

        await axiosInstance.post(
            "/admin/notifications/push/register",
            {
                token,
                platform: Capacitor.getPlatform(),
            },
            { timeout: 10000 }
        );

        if (
            generation !== currentGeneration ||
            suspended ||
            getSessionId() !== sessionId
        ) {
            return false;
        }

        registeredToken = token;
        registeredSession = sessionId;

        return true;
    })().finally(() => {
        registrationPromise = null;
    });

    return registrationPromise;
}

export function resumeAdminPush() {
    suspended = false;
}

export async function unregisterAdminPush() {
    suspended = true;
    ++generation;

    if (registrationPromise) {
        try {
            await registrationPromise;
        } catch {
            // Continue with device cleanup.
        }
    }

    if (!isAdminPushAvailable()) return;

    try {
        if (registeredToken && getSessionId()) {
            await axiosInstance.post(
                "/admin/notifications/push/unregister",
                {
                    token: registeredToken,
                },
                { timeout: 10000 }
            );
        }
    } finally {
        registeredToken = null;
        registeredSession = null;

        await FirebaseMessaging.deleteToken();
    }
}

export async function refreshAdminPushRegistration() {
    if (suspended) return false;

    if (registrationPromise) {
        try {
            await registrationPromise;
        } catch {
            // Retry registration below.
        }
    }

    registeredToken = null;

    return registerAdminPush();
}
