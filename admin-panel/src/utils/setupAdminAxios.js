import {
    isNativeAdmin,
} from "./nativeAdminSession";

import {
    getAdminAccessToken,
    isAdminTokenValid,
    refreshAdminSession,
} from "./adminSession";

import axios from "axios";
import axiosInstance from "./axiosInstance";
import { redirectToAdminLogin } from "./adminSession";

function isAdminApiRequest(config) {
    const requestUrl =
        `${config?.baseURL || ""}${config?.url || ""}`;

    const isAdminEndpoint =
        /\/(?:api\/)?admin(?:\/|$)/.test(requestUrl);

    const isLoginEndpoint =
        /\/admin\/login(?:[?#]|$)/.test(requestUrl);

    return isAdminEndpoint && !isLoginEndpoint;
}

function handleAdminAuthError(error) {
    const status = error.response?.status;
    const message = error.response?.data?.message;

    if (!isAdminApiRequest(error.config)) {
        return Promise.reject(error);
    }

    const sessionExpired = status === 401;

    const accessRevoked =
        status === 403 &&
        ["Доступ запрещен", "Доступ запрещён"].includes(message);

    if (sessionExpired || accessRevoked) {
        redirectToAdminLogin(
            accessRevoked ? "access_revoked" : "expired"
        );
    }

    return Promise.reject(error);
}

// Для обычного axios, который используют большинство страниц
axios.interceptors.response.use(
    (response) => response,
    handleAdminAuthError
);

// Для отдельного экземпляра, который используется в поддержке
axiosInstance.interceptors.response.use(
    (response) => response,
    handleAdminAuthError
);

async function prepareNativeAdminRequest(config) {
    if (!isNativeAdmin || !isAdminApiRequest(config)) {
        return config;
    }

    const url = new URL(
        axios.getUri(config),
        process.env.REACT_APP_API_URL
    );

    const apiOrigin = new URL(
        process.env.REACT_APP_API_URL
    ).origin;

    if (url.origin !== apiOrigin) {
        return config;
    }

    if (
        url.pathname.startsWith(
            "/api/admin/mobile/session/"
        ) ||
        url.pathname.startsWith(
            "/api/admin/session/"
        )
    ) {
        return config;
    }

    const token = isAdminTokenValid(60000)
        ? getAdminAccessToken()
        : await refreshAdminSession();

    config.headers = config.headers || {};
    config.headers.Authorization = `Bearer ${token}`;

    return config;
}

axios.interceptors.request.use(
    prepareNativeAdminRequest
);

axiosInstance.interceptors.request.use(
    prepareNativeAdminRequest
);
