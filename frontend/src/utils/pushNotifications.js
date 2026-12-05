import { App } from "@capacitor/app";
import {
    getActiveNotificationSection,
} from "./activeOrderNotifications";

import { Capacitor } from "@capacitor/core";
import { FirebaseMessaging } from "@capacitor-firebase/messaging";
import { LocalNotifications } from "@capacitor/local-notifications";
import axiosInstance from "./axiosInstance";

let pushInitialized = false;
let pushInitializing = false;
let pushInitializedUserId = null;
let lastSavedPushKey = null;

function getPushPlatform() {
    const p = Capacitor.getPlatform();

    if (p === "ios") return "ios";
    if (p === "android") return "android";

    return "web";
}

function buildActiveOrdersUrl({
                                  view = "created",
                                  orderId = "",
                                  orderType = "regular",
                                  reason = "",
                              } = {}) {
    const params = new URLSearchParams();

    params.set("view", view);

    if (orderId) {
        params.set("orderId", String(orderId));
    }

    if (orderType) {
        params.set("orderType", String(orderType));
    }

    if (reason) {
        params.set("reason", String(reason));
    }

    return `/active-orders?${params.toString()}`;
}

function buildMyOrdersUrl({
                              userId = "",
                              orderId = "",
                              reason = "",
                              expand = true,
                          } = {}) {
    const params = new URLSearchParams();

    if (orderId) {
        params.set("orderId", String(orderId));
    }

    if (reason) {
        params.set("reason", String(reason));
    }

    if (expand) {
        params.set("expand", "1");
    }

    return `/my-orders/${userId}?${params.toString()}`;
}

function getAuthToken() {
    return localStorage.getItem("authToken");
}

function parseJwtPayload(token) {
    if (!token || typeof token !== "string") return null;

    try {
        const payload = token.split(".")[1];
        if (!payload) return null;

        const normalized = payload.replace(/-/g, "+").replace(/_/g, "/");
        const json = decodeURIComponent(
            atob(normalized)
                .split("")
                .map((c) => `%${`00${c.charCodeAt(0).toString(16)}`.slice(-2)}`)
                .join("")
        );

        return JSON.parse(json);
    } catch (e) {
        console.warn("JWT parse error:", e);
        return null;
    }
}

function getCurrentUserId() {
    const token = getAuthToken();

    const payload =
        parseJwtPayload(token);

    // Главный источник — JWT, а не сохранённый
    // объект предыдущего пользователя.
    if (payload?.id) {
        return String(payload.id);
    }

    if (payload?.userId) {
        return String(payload.userId);
    }

    return null;
}

function savePendingPushNavigation(rawData) {
    if (!rawData) return;

    try {
        localStorage.setItem(
            "pendingPushNavigation",
            JSON.stringify({
                data: rawData,
                savedAt: Date.now(),
            })
        );
    } catch (e) {
        console.warn("savePendingPushNavigation error:", e);
    }
}

export function consumePendingPushNavigation(navigate) {
    if (!navigate) return false;

    const raw = localStorage.getItem("pendingPushNavigation");
    if (!raw) return false;

    try {
        const parsed = JSON.parse(raw);

        localStorage.removeItem("pendingPushNavigation");

        if (!parsed?.data) return false;

        // защита от очень старых пушей, например старше 10 минут
        const age = Date.now() - Number(parsed.savedAt || 0);
        if (age > 10 * 60 * 1000) {
            return false;
        }

        navigateFromPush(parsed.data, navigate, {
            fromPending: true,
        });

        return true;
    } catch (e) {
        console.warn("consumePendingPushNavigation error:", e);
        localStorage.removeItem("pendingPushNavigation");
        return false;
    }
}

function normalizePushData(raw = {}) {
    const data = { ...(raw || {}) };

    if (typeof data.data === "string") {
        try {
            Object.assign(data, JSON.parse(data.data));
        } catch {}
    }

    if (data.data && typeof data.data === "object") {
        Object.assign(data, data.data);
    }

    return data;
}

function navigateFromPush(rawData, navigate, options = {}) {
    if (!rawData || !navigate) return;

    const data = normalizePushData(rawData);

    const type = data.type;
    const orderId = data.orderId || data.expressOrderId || data.expressId;
    const orderType = data.orderType || "regular";

    const authToken = getAuthToken();
    const currentUserId = getCurrentUserId();

    if (!authToken) {
        savePendingPushNavigation(data);
        navigate("/login", {
            replace: true,
            state: {
                fromPush: true,
                reason: type || "push",
            },
        });
        return;
    }

    const contractWorkflowTypes = new Set([
        "act_remarks_received",
        "act_remediation_submitted",
        "act_remediation_rejected",
        "act_revision_created",
    ]);

    if (
        contractWorkflowTypes.has(type) &&
        orderId
    ) {
        const targetUserId =
            currentUserId || data.userId;

        if (targetUserId) {
            const params = new URLSearchParams({
                orderId: String(orderId),
                reason: String(type),
            });

            navigate(
                `/orders-history/${targetUserId}?${params}`,
                { replace: true }
            );

            return;
        }
    }

    const notificationSection =
        getActiveNotificationSection(data);

    if (
        orderId &&
        orderType === "regular" &&
        ["changes", "documents"].includes(notificationSection)
    ) {
        const isExecutor =
            currentUserId &&
            Number(data.executorId) === Number(currentUserId);

        navigate(
            buildActiveOrdersUrl({
                view: isExecutor ? "performing" : "created",
                orderId,
                orderType,
                reason: type,
            }) + "&sheet=" + notificationSection,
            { replace: true }
        );

        return;
    }

    if (type === "new_message" && orderId) {
        navigate(`/messages/${orderType}/${orderId}`, { replace: true });
        return;
    }

    /*
 * Открыт спор по обычному заказу.
 *
 * Заказчик открывает вкладку созданных заказов.
 * Исполнитель открывает вкладку выполняемых заказов.
 */
    if (type === "dispute_opened" && orderId) {
        const isCurrentUserExecutor =
            currentUserId &&
            data.executorId &&
            Number(currentUserId) === Number(data.executorId);

        const targetView =
            isCurrentUserExecutor
                ? "performing"
                : "created";

        navigate(
            buildActiveOrdersUrl({
                view: targetView,
                orderId,
                orderType: "regular",
                reason: "dispute_opened",
            }),
            {
                replace: true,
            }
        );

        return;
    }

    /*
 * Пользователь получил новый отзыв.
 *
 * Заказ уже завершён, поэтому не отправляем его
 * на active-orders. Открываем страницу его отзывов.
 */
    if (type === "review_received") {
        const reviewedUserId =
            data.reviewedUserId ||
            data.toUserId ||
            data.userId ||
            currentUserId;

        const reviewId =
            data.reviewId ||
            "";

        if (reviewedUserId) {
            const params =
                new URLSearchParams();

            if (reviewId) {
                params.set(
                    "reviewId",
                    String(reviewId)
                );
            }

            if (orderId) {
                params.set(
                    "orderId",
                    String(orderId)
                );
            }

            params.set(
                "reason",
                "review_received"
            );

            const query =
                params.toString();

            navigate(
                `/complaints/${reviewedUserId}${
                    query ? `?${query}` : ""
                }`,
                {
                    replace: true,
                }
            );

            return;
        }

        /*
         * Защита на случай, если userId почему-то
         * не удалось извлечь.
         */
        navigate("/profile", {
            replace: true,
        });

        return;
    }

    if (type === "express_available_nearby") {
        const expressId = data.orderId || data.expressOrderId || data.expressId;

        if (expressId) {
            navigate(`/express-order/${expressId}`, { replace: true });
            return;
        }

        navigate("/orders", { replace: true });
        return;
    }

    if (
        type ===
        "admin_new_order" &&
        orderId
    ) {
        navigate(
            `/order/${orderId}?admin=1&fromPush=1`,
            {
                replace: true,
            }
        );

        return;
    }

    if (
        type ===
        "admin_new_express_order" &&
        orderId
    ) {
        navigate(
            `/express-order/${orderId}?admin=1&fromPush=1`,
            {
                replace: true,
            }
        );

        return;
    }

    if (type === "vehicle_verification") {
        navigate(
            "/profile?section=verification",
            {
                replace: true,
            }
        );

        return;
    }

    if (type === "order_push" && orderId) {
        if (orderType === "express") {
            navigate(`/express-order/${orderId}`, { replace: true });
            return;
        }

        navigate(`/order/${orderId}`, { replace: true });
        return;
    }

    if (type === "review_needed" && orderId) {
        localStorage.setItem(
            "pendingReviewFromPush",
            JSON.stringify({
                orderId,
                orderType,
                creatorId: data.creatorId || "",
                executorId: data.executorId || "",
                type,
                openedAt: Date.now(),
            })
        );

        const currentUserRaw = localStorage.getItem("user");
        let currentUserId = null;

        try {
            const currentUser = currentUserRaw ? JSON.parse(currentUserRaw) : null;
            currentUserId = currentUser?.id ? Number(currentUser.id) : null;
        } catch {}

        const isExecutor =
            currentUserId &&
            data.executorId &&
            Number(data.executorId) === Number(currentUserId);

        navigate(
            buildActiveOrdersUrl({
                view: isExecutor ? "performing" : "created",
                orderId,
                orderType,
                reason: "review_needed",
            }) + "&reviewFromPush=1"
            , { replace: true });

        setTimeout(() => {

            window.dispatchEvent(new CustomEvent("openReviewFromPush"));

        }, 700);

        return;
    }

    /**
     * Заказчик получает такие пуши, когда его заказ уже выполняют.
     * Нужно открыть вкладку "Мои заказы выполняют".
     */
    if (
        [
            "order_started",
            "order_completion_requested",
            "order_completion_reminder",
            "order_completed",
            "express_status_changed",
            "express_arrived",
            "express_completed",
            "express_cancelled",
        ].includes(type)
    ) {
        navigate(
            buildActiveOrdersUrl({
                view: "created",
                orderId,
                orderType,
                reason: type,
            })
            , { replace: true });

        return;
    }

    /**
     * Исполнитель получает это, когда его выбрали.
     * Нужно открыть вкладку "Я выполняю".
     */
    if (type === "order_request_approved") {
        navigate(
            buildActiveOrdersUrl({
                view: "performing",
                orderId,
                orderType,
                reason: type,
            })
        );

        return;
    }

    /**
     * Заказчик получил новый отклик.
     * Его отправляем в "Мои заказы".
     */
    if (type === "order_request") {
        const targetUserId =
            data.creatorId ||
            data.customerId ||
            data.ownerId ||
            data.userId ||
            data.targetUserId ||
            currentUserId;

        if (targetUserId) {
            navigate(
                buildMyOrdersUrl({
                    userId: targetUserId,
                    orderId,
                    reason: "order_request",
                    expand: true,
                }),
                { replace: true }
            );

            return;
        }

        /*
          Важный момент:
          Если authToken есть, но userId не нашли, НЕ отправляем на login.
          Открываем активные/мои созданные заказы.
          Так пользователь хотя бы попадёт в нужный раздел.
        */
        if (authToken) {
            navigate(
                buildActiveOrdersUrl({
                    view: "created",
                    orderId,
                    orderType,
                    reason: "order_request",
                }),
                { replace: true }
            );

            return;
        }

        savePendingPushNavigation(data);
        navigate("/login", {
            replace: true,
            state: {
                fromPush: true,
                reason: "order_request",
            },
        }, { replace: true });

        return;
    }

    if (type === "debt_created") {
        navigate("/profile", { replace: true });
        return;
    }

    /**
     * Fallback.
     * Если тип неизвестный, но это активный express/regular заказ,
     * лучше открыть active-orders, а не профиль.
     */
    if (orderId) {
        navigate(
            buildActiveOrdersUrl({
                view: "created",
                orderId,
                orderType,
                reason: type || "unknown_push",
            })
            , { replace: true });

        return;
    }

    navigate("/profile", { replace: true });
}

function getOrCreatePushDeviceId() {
    const storageKey = "cargocamp_push_device_id";

    let deviceId = localStorage.getItem(storageKey);

    if (deviceId) {
        return deviceId;
    }

    const randomPart =
        typeof crypto !== "undefined" &&
        typeof crypto.randomUUID === "function"
            ? crypto.randomUUID()
            : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;

    deviceId = `${getPushPlatform()}-${randomPart}`;

    localStorage.setItem(storageKey, deviceId);

    return deviceId;
}

async function savePushTokenToBackend(
    pushToken,
    userId = null,
    { force = false } = {}
) {
    if (!pushToken) {
        console.warn("Push token empty");
        return;
    }

    const currentUserId = String(
        userId || getCurrentUserId() || ""
    );

    if (!currentUserId) {
        console.warn(
            "Нельзя зарегистрировать push без пользователя"
        );
        return;
    }

    const registrationKey =
        `${currentUserId}:${pushToken}`;

    if (
        !force &&
        lastSavedPushKey === registrationKey
    ) {
        return;
    }

    let appVersion = null;

    try {
        if (Capacitor.isNativePlatform()) {
            const info = await App.getInfo();
            appVersion = info.version || null;
        }
    } catch {
        // Отсутствие версии не блокирует регистрацию push.
    }

    const response = await axiosInstance.post(
        "/push/register",
        {
            token: pushToken,
            platform: getPushPlatform(),
            deviceId: getOrCreatePushDeviceId(),
            appVersion,
        }
    );

    lastSavedPushKey = registrationKey;

    console.log(
        "Push registration updated:",
        {
            userId: currentUserId,
            success: response.data?.success,
        }
    );
}

export async function initPushNotifications({ navigate, userId } = {}) {
    const normalizedUserId = userId ? String(userId) : null;

    if (pushInitialized && pushInitializedUserId === normalizedUserId) {
        console.log("Push already initialized for this user, skip", {
            userId: normalizedUserId,
        });
        return;
    }

    if (pushInitializing) {
        console.log("Push already initializing, skip");
        return;
    }

    if (!Capacitor.isNativePlatform()) {
        console.info("Push: web platform, skip native push init");
        return;
    }

    const authToken = localStorage.getItem("authToken");

    if (!authToken) {
        console.info("Push: no auth token, skip");
        return;
    }

    pushInitializing = true;

    try {
        const platform = getPushPlatform();

        console.log("FirebaseMessaging init start", {
            platform,
            isNative: Capacitor.isNativePlatform(),
            hasToken: !!authToken,
            userId: normalizedUserId,
        });

        const supported = await FirebaseMessaging.isSupported();

        if (supported && supported.isSupported === false) {
            console.warn("FirebaseMessaging is not supported");
            return;
        }

        let permStatus = await FirebaseMessaging.checkPermissions();

        if (permStatus.receive !== "granted") {
            permStatus = await FirebaseMessaging.requestPermissions();
        }

        if (permStatus.receive !== "granted") {
            console.warn("FirebaseMessaging permission not granted", permStatus);
            return;
        }

        let localPerm = await LocalNotifications.checkPermissions();

        if (localPerm.display !== "granted") {
            localPerm = await LocalNotifications.requestPermissions();
        }

        await FirebaseMessaging.removeAllListeners();

        await FirebaseMessaging.addListener("tokenReceived", async (event) => {
            try {
                console.log("FirebaseMessaging tokenReceived:", {
                    tokenLen: event?.token?.length,
                    tokenStart: event?.token?.slice(0, 25),
                });

                await savePushTokenToBackend(
                    event.token,
                    getCurrentUserId()
                );
            } catch (e) {
                console.error(
                    "FirebaseMessaging tokenReceived save error:",
                    e?.response?.data || e.message || e
                );
            }
        });

        await FirebaseMessaging.addListener(
            "notificationReceived",
            (event) => {
                if (
                    document.visibilityState ===
                    "hidden"
                ) {
                    return;
                }

                const currentUserId =
                    getCurrentUserId();

                if (!currentUserId) {
                    return;
                }

                const notification =
                    event?.notification || {};

                const data =
                    normalizePushData(
                        notification.data || {}
                    );

                const recipientId =
                    data.targetUserId ||
                    data.recipientId ||
                    null;

                if (
                    recipientId &&
                    String(recipientId) !==
                    String(currentUserId)
                ) {
                    return;
                }

                // Для безопасного объединения
                // Socket.IO и push нужен общий ID.

                if (
                    !data.notificationId ||
                    !data.createdAt ||
                    !recipientId
                ) {
                    return;
                }

                window.dispatchEvent(
                    new CustomEvent(
                        "cargocamp:foreground-notification",
                        {
                            detail: {
                                id:
                                data.notificationId,

                                notificationId:
                                data.notificationId,

                                userId:
                                    String(recipientId),

                                type:
                                data.type,

                                title:
                                    notification.title ||
                                    data.title ||
                                    "CargoCamp",

                                body:
                                    notification.body ||
                                    data.body ||
                                    "",

                                orderId:
                                data.orderId,

                                orderType:
                                data.orderType,

                                messageId:
                                data.messageId,

                                createdAt:
                                data.createdAt,

                                isRead: false,

                                data,
                            },
                        }
                    )
                );
            }
        );
        await FirebaseMessaging.addListener("notificationActionPerformed", (event) => {
            console.log("FirebaseMessaging notificationActionPerformed:", event);

            const notification = event?.notification || {};
            const data = notification?.data || {};

            navigateFromPush(data, navigate);
        });

        await LocalNotifications.removeAllListeners();

        await LocalNotifications.addListener("localNotificationActionPerformed", (action) => {
            console.log("Local notification action:", action);

            const data = action?.notification?.extra || {};
            navigateFromPush(data, navigate);
        });

        if (platform === "android") {
            await FirebaseMessaging.createChannel({
                id: "cargocamp_default",
                name: "CargoCamp уведомления",
                description: "Основные уведомления CargoCamp",
                importance: 5,
                visibility: 1,
                sound: "default",
            });

            await LocalNotifications.createChannel({
                id: "cargocamp_default",
                name: "CargoCamp уведомления",
                description: "Основные уведомления CargoCamp",
                importance: 5,
                visibility: 1,
                sound: "default",
            });
        }

        const tokenResult = await FirebaseMessaging.getToken();

        console.log("FirebaseMessaging getToken result:", {
            tokenLen: tokenResult?.token?.length,
            tokenStart: tokenResult?.token?.slice(0, 25),
        });

        await savePushTokenToBackend(
            tokenResult.token,
            normalizedUserId
        );

        pushInitialized = true;
        pushInitializedUserId = normalizedUserId;
    } catch (error) {
        console.error("FirebaseMessaging init error:", error);
        pushInitialized = false;
        pushInitializedUserId = null;
    } finally {
        pushInitializing = false;
    }
}

export async function resyncPushRegistration(userId) {
    if (!Capacitor.isNativePlatform()) {
        return;
    }

    if (!userId) return;

    const authToken =
        localStorage.getItem("authToken");

    if (!authToken) return;

    const permissions =
        await FirebaseMessaging.checkPermissions();

    if (permissions.receive !== "granted") {
        return;
    }

    const result =
        await FirebaseMessaging.getToken();

    if (!result?.token) {
        return;
    }

    // Принудительно подтверждаем привязку
    // устройства к текущему пользователю.
    await savePushTokenToBackend(
        result.token,
        userId,
        { force: true }
    );
}

export async function unregisterCurrentPushToken() {
    if (!Capacitor.isNativePlatform()) {
        return;
    }

    const result =
        await FirebaseMessaging.getToken();

    if (result?.token) {
        await axiosInstance.post(
            "/push/unregister",
            {
                token: result.token,
            }
        );
    }

    resetPushRegistration();
}

export function resetPushRegistration() {
    pushInitialized = false;
    pushInitializedUserId = null;
    lastSavedPushKey = null;
}