import axios from "axios";
import { Capacitor } from "@capacitor/core";
import { SecureStoragePlugin } from "capacitor-secure-storage-plugin";
import { jwtDecode } from "jwt-decode";

export const isNativeAdmin = Capacitor.isNativePlatform();

const API_URL = process.env.REACT_APP_API_URL;
const STORAGE_KEY = "cc_admin_refresh_v1";

let accessToken = null;
let refreshPromise = null;
let logoutPromise = null;
let loginPromise = null;
let operationQueue = Promise.resolve();
let generation = 0;
let blocked = false;

const client = axios.create({
    timeout: 15000,
    withCredentials: false,
});

function serialize(operation) {
    const result = operationQueue.then(
        operation,
        operation
    );

    operationQueue = result.catch(() => {});

    return result;
}

function endpoint(action) {
    if (
        !isNativeAdmin ||
        !API_URL?.startsWith("https://")
    ) {
        throw new Error(
            "Native HTTPS API is not configured"
        );
    }

    return `${API_URL.replace(/\/+$/, "")}/api/admin/mobile/session/${action}`;
}

function sessionExpired() {
    return Object.assign(
        new Error("Административная сессия завершена"),
        { response: { status: 401 } }
    );
}

function assertGeneration(expected) {
    if (
        expected !== generation ||
        blocked
    ) {
        throw sessionExpired();
    }
}

export function getNativeAccessToken() {
    return blocked ? null : accessToken;
}

async function removeStoredToken() {
    const { value: keys } =
        await SecureStoragePlugin.keys();

    if (!keys.includes(STORAGE_KEY)) return;

    const result =
        await SecureStoragePlugin.remove({
            key: STORAGE_KEY,
        });

    if (result.value !== true) {
        throw new Error(
            "Secure storage removal failed"
        );
    }
}

async function readRefreshToken() {
    const { value: keys } =
        await SecureStoragePlugin.keys();

    if (!keys.includes(STORAGE_KEY)) {
        return null;
    }

    const { value } =
        await SecureStoragePlugin.get({
            key: STORAGE_KEY,
        });

    if (!/^[a-f0-9]{96}$/.test(value || "")) {
        await removeStoredToken();
        return null;
    }

    return value;
}

async function revokeToken(token) {
    if (!/^[a-f0-9]{96}$/.test(token || "")) {
        return;
    }

    await client.post(
        endpoint("logout"),
        { refreshToken: token }
    );
}

async function saveSession(data, expected) {
    try {
        assertGeneration(expected);

        const payload =
            jwtDecode(data?.token || "");

        if (
            payload.role !== "admin" ||
            payload.scope !== "admin" ||
            !payload.sid ||
            typeof payload.exp !== "number" ||
            payload.exp * 1000 <= Date.now() ||
            !/^[a-f0-9]{96}$/.test(
                data?.refreshToken || ""
            )
        ) {
            throw new Error(
                "Invalid administrative session"
            );
        }

        const result =
            await SecureStoragePlugin.set({
                key: STORAGE_KEY,
                value: data.refreshToken,
            });

        if (result.value !== true) {
            throw new Error(
                "Secure storage write failed"
            );
        }

        assertGeneration(expected);

        accessToken = data.token;

        return accessToken;
    } catch (error) {
        accessToken = null;

        try {
            await revokeToken(
                data?.refreshToken
            );
        } catch {
            // Local cleanup must still be attempted.
        }

        try {
            await removeStoredToken();
        } catch {
            blocked = true;
        }

        throw error;
    }
}

export async function loginNativeAdmin(
    phone,
    password
) {
    if (
        loginPromise ||
        logoutPromise ||
        refreshPromise
    ) {
        throw new Error(
            "Дождитесь завершения операции"
        );
    }

    blocked = false;

    const expected = ++generation;

    loginPromise = serialize(async () => {
        assertGeneration(expected);

        const previous =
            await readRefreshToken();

        if (previous) {
            await revokeToken(previous);
            await removeStoredToken();
        }

        assertGeneration(expected);

        const { data } =
            await client.post(
                endpoint("login"),
                { phone, password }
            );

        return saveSession(data, expected);

    }).finally(() => {
        loginPromise = null;
    });

    return loginPromise;
}

export async function refreshNativeAdminSession() {
    if (
        blocked ||
        logoutPromise
    ) {
        throw sessionExpired();
    }

    if (loginPromise) {
        return loginPromise;
    }

    if (refreshPromise) {
        return refreshPromise;
    }

    const expected = generation;

    refreshPromise = serialize(async () => {
        assertGeneration(expected);

        const refreshToken =
            await readRefreshToken();

        if (!refreshToken) {
            accessToken = null;
            throw sessionExpired();
        }

        try {
            const { data } =
                await client.post(
                    endpoint("refresh"),
                    { refreshToken }
                );

            return await saveSession(
                data,
                expected
            );
        } catch (error) {
            if (
                [401, 403].includes(
                    error.response?.status
                )
            ) {
                accessToken = null;

                await removeStoredToken();
            }

            throw error;
        }

    }).finally(() => {
        refreshPromise = null;
    });

    return refreshPromise;
}

export async function clearNativeAdminSession() {
    blocked = true;
    ++generation;
    accessToken = null;

    return serialize(async () => {
        const token =
            await readRefreshToken();

        try {
            await revokeToken(token);
        } catch {
            // Remove local credentials regardless.
        }

        await removeStoredToken();
    });
}

export async function logoutNativeAdmin() {
    if (logoutPromise) {
        return logoutPromise;
    }

    blocked = true;
    ++generation;
    accessToken = null;

    logoutPromise = serialize(async () => {
        const token =
            await readRefreshToken();

        let serverRevoked = true;

        try {
            await revokeToken(token);
        } catch {
            serverRevoked = false;
        } finally {
            await removeStoredToken();
        }

        return { serverRevoked };

    }).finally(() => {
        logoutPromise = null;
    });

    return logoutPromise;
}
