import {
    isNativeAdmin,
    getNativeAccessToken,
    refreshNativeAdminSession,
    clearNativeAdminSession,
    logoutNativeAdmin,
} from "./nativeAdminSession";

import axios from "axios";
import { jwtDecode } from "jwt-decode";

const apiUrl =
    process.env.REACT_APP_API_URL ||
    "http://localhost:3001";

let refreshPromise = null;

export function getAdminAccessToken() {
    return isNativeAdmin
        ? getNativeAccessToken()
        : localStorage.getItem("authToken");
}

export function clearAdminSession() {
    [
        "authToken",
        "adminToken",
        "token",
        "userRole",
    ].forEach((key) => {
        localStorage.removeItem(key);
    });

    try {
        const keys = Object.keys(
            localStorage
        );

        keys.forEach((key) => {
            if (
                key.startsWith(
                    "cc:support:admin:"
                )
            ) {
                localStorage.removeItem(key);
            }
        });
    } catch (error) {
        console.warn(
            "Не удалось очистить черновики поддержки:",
            error
        );
    }
}

export function isAdminTokenValid(
    minimumRemainingMs = 0
) {
    const token = getAdminAccessToken();

    if (!token) return false;

    try {
        const payload = jwtDecode(token);

        return (
            payload.role === "admin" &&
            typeof payload.exp === "number" &&
            payload.exp * 1000 >
            Date.now() + minimumRemainingMs
        );
    } catch {
        return false;
    }
}

export async function refreshAdminSession() {
    if (isNativeAdmin) {
        return refreshNativeAdminSession();
    }

    // Несколько параллельных запросов используют
    // одно обновление сессии.
    if (refreshPromise) {
        return refreshPromise;
    }

    refreshPromise = axios
        .post(
            `${apiUrl}/api/admin/session/refresh`,
            {},
            {
                withCredentials: true,
            }
        )
        .then(({ data }) => {
            if (!data?.token) {
                throw new Error(
                    "Сервер не вернул токен доступа"
                );
            }

            localStorage.setItem(
                "authToken",
                data.token
            );

            localStorage.setItem(
                "userRole",
                "admin"
            );

            localStorage.removeItem("adminToken");
            localStorage.removeItem("token");

            return data.token;
        })
        .finally(() => {
            refreshPromise = null;
        });

    return refreshPromise;
}

export async function redirectToAdminLogin(reason = "expired") {
    const loginReason =
        reason === "access_revoked"
            ? "access_revoked"
            : "expired";

    if (isNativeAdmin) {
        try {
            await clearNativeAdminSession();
        } catch {
            window.alert(
                "Не удалось очистить защищённую сессию. Повторите выход."
            );
            return;
        }
    }

    clearAdminSession();

    if (window.location.pathname !== "/login") {
        window.location.replace(
            `/login?reason=${loginReason}`
        );
    }
}

export async function logoutAdminSession() {
    if (isNativeAdmin) {
        try {
            const {
                unregisterAdminPush,
            } = await import("./adminPushNotifications");

            try {
                await unregisterAdminPush();
            } catch {
                console.warn(
                    "Administrative push cleanup incomplete"
                );
            }

            const { serverRevoked } =
                await logoutNativeAdmin();

            clearAdminSession();

            if (!serverRevoked) {
                console.warn(
                    "Administrative session ended locally; server revocation unconfirmed"
                );
            }

            window.location.replace("/login");
        } catch {
            window.alert(
                "Не удалось завершить сессию. Проверьте интернет и повторите выход."
            );
        }

        return;
    }

    try {
        await axios.post(
            `${apiUrl}/api/admin/session/logout`,
            {},
            {
                withCredentials: true,
            }
        );
    } finally {
        clearAdminSession();
        window.location.replace("/login");
    }
}