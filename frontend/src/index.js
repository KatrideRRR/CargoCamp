import React, { Suspense, lazy, useEffect, useRef } from 'react';
import ReactDOM from 'react-dom/client';
import {
    BrowserRouter as Router,
    Routes,
    Route,
    useNavigate,
    useLocation,
} from "react-router-dom";
import {
    getOrderComposerBackground,
} from "./components/OrderWizard";
import Modal from "react-modal";
import { useAuth } from "./utils/authContext";
import {initPushNotifications, consumePendingPushNavigation,} from "./utils/pushNotifications";
import PullToRefresh from "./components/PullToRefresh";
import { socket, connectSocket } from "./socketClient";
import { ToastContainer, toast } from "react-toastify";
import "react-toastify/dist/ReactToastify.css";
import { runAppVersionMigration } from "./utils/appVersionMigration";
import { AuthProvider } from "./utils/authContext";
import { UserProvider } from './utils/userContext';
import { ModalProvider } from './components/modalContext';
import { App as CapacitorApp } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import { Browser } from "@capacitor/browser";
import { parsePaymentReturn } from "./utils/paymentReturn";
import PaymentReturnBridge from "./components/PaymentReturnBridge";
import { ensureUserAccessToken } from "./utils/userSession";
import {resyncPushRegistration,} from "./utils/pushNotifications";
import { disconnectSocket } from "./socketClient";
import "./utils/axiosInstance";

import "./styles/designTokens.css";
import "./styles/global.css";
import "./styles/darkTheme.css";
import "./styles/NotificationsDark.css";
import "./styles/ui.css";
import "./styles/VerifiedAssignmentCard.css";
import "./styles/SignatureAgreementPanel.css";
import "./styles/ContractSigningPanel.css";
import "./styles/OrderServiceDetails.css";
import "./styles/OrderCardSummary.css";
import "./styles/PdfDocumentViewer.css";
import "./styles/CompletionModern.css";
import "./styles/SupportPhoneLink.css";
import "./styles/InfoPage.css";
import "./styles/InfoPageDark.css";

import PublicOfferGate from "./components/PublicOfferGate";
import LoadingState from "./components/ui/LoadingState";

Modal.setAppElement('#root');

const OrdersPage = lazy(() => import('./pages/OrdersPage'));
const CreateOrderPage = lazy(() => import('./pages/CreateOrderPage'));
const LoginPage = lazy(() => import('./pages/LoginPage'));
const RegisterPage = lazy(() => import('./pages/RegisterPage'));
const ProfilePage = lazy(() => import('./pages/ProfilePage'));
const ActiveOrdersPage = lazy(() => import('./pages/ActiveOrdersPage'));
const BottomMenu = lazy(() => import('./components/BottomMenu'));
const ChatPage = lazy(() => import('./pages/ChatPage'));
const UserReviewsPage = lazy(() => import('./pages/UserReviewsPage'));
const OrderHistoryPage = lazy(() => import('./pages/OrderHistoryPage'));
const OrderPage = lazy(() => import('./pages/OrderPage'));
const MyOrdersPage = lazy(() => import('./pages/MyOrdersPage'));
const StartPage = lazy(() => import('./pages/StartPage'));
const CreateExpressOrder = lazy(() => import('./pages/CreateExpressOrder'));
const ServiceInfoPage = lazy(() => import('./pages/ServiceInfoPage'));
const InfoPage = lazy(() => import('./pages/InfoPage'));
const SupportChatPage = React.lazy(() => import("./pages/SupportChatPage"));

const getNotificationCreatedAtMs = (n) => {
    const raw =
        n?.createdAt ||
        n?.created_at ||
        n?.data?.createdAt ||
        n?.data?.created_at;

    if (!raw) return null;

    const ts = new Date(raw).getTime();

    return Number.isFinite(ts) ? ts : null;
};

const isFreshNotification = (n, maxAgeMs = 2 * 60 * 1000) => {
    const createdAtMs = getNotificationCreatedAtMs(n);

    // Если даты нет, лучше не показывать toast как "новый",
    // иначе старые события без createdAt будут всплывать бесконечно.
    if (!createdAtMs) return false;

    return Date.now() - createdAtMs <= maxAgeMs;
};

function AuthBootGate({ children }) {
    const {
        loading,
        authError,
        restore,
    } = useAuth();

    if (loading) {
        return (
            <LoadingState
                fullPage
                title="Восстанавливаем сессию CargoCamp..."
            />
        );
    }

    if (authError) {
        return (
            <div
                className="app-loading"
                style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: 16,
                    alignItems: "center",
                    padding: 24,
                    textAlign: "center",
                }}
            >
                <p>{authError}</p>

                <button onClick={restore}>
                    Повторить подключение
                </button>
            </div>
        );
    }

    return children;
}

function SocketBootstrap() {
    const { user } = useAuth();

    useEffect(() => {
        if (!user?.id) return;

        connectSocket(user.id);

        return () => {
            disconnectSocket();
        };
    }, [user?.id]);

    return null;
}

function PushBootstrap() {
    const { user } = useAuth();
    const navigate = useNavigate();

    useEffect(() => {
        if (!user?.id) {
            return;
        }

        initPushNotifications({
            navigate,
            userId: user.id,
        }).catch((error) => {
            console.error(
                "Ошибка запуска push:",
                error
            );
        });

        consumePendingPushNavigation(navigate);
    }, [user?.id, navigate]);

    return null;
}

function SessionLifecycle() {
    const { user, restore } = useAuth();
    const navigate = useNavigate();

    useEffect(() => {
        if (!user?.id) return;

        let active = true;

        const onResume = async () => {
            if (!active) return;

            try {
                await ensureUserAccessToken();

                await initPushNotifications({
                    navigate,
                    userId: user.id,
                });

                await resyncPushRegistration(
                    user.id
                );
            } catch (error) {
                const status =
                    error.response?.status;

                if (
                    status === 401 ||
                    status === 403
                ) {
                    await restore();
                } else {
                    console.warn(
                        "Сессия будет проверена повторно:",
                        error.message
                    );
                }
            }
        };

        const onVisibilityChange = () => {
            if (!document.hidden) {
                onResume();
            }
        };

        document.addEventListener(
            "visibilitychange",
            onVisibilityChange
        );

        let nativeListener = null;

        if (Capacitor.isNativePlatform()) {
            CapacitorApp.addListener(
                "appStateChange",
                ({ isActive }) => {
                    if (isActive) {
                        onResume();
                    }
                }
            ).then((handle) => {
                if (active) {
                    nativeListener = handle;
                } else {
                    handle.remove();
                }
            });
        }

        return () => {
            active = false;

            document.removeEventListener(
                "visibilitychange",
                onVisibilityChange
            );

            nativeListener?.remove();
        };
    }, [user?.id, restore, navigate]);

    return null;
}

function PaymentReturnLifecycle() {
    const navigate = useNavigate();
    const navigateRef = useRef(navigate);

    useEffect(() => {
        navigateRef.current = navigate;
    }, [navigate]);

    useEffect(() => {
        if (!Capacitor.isNativePlatform()) {
            return;
        }

        let disposed = false;
        let listener = null;
        let lastHandledUrl = null;
        let lastHandledAt = 0;

        const handleReturn = async (rawUrl) => {
            if (disposed || !rawUrl) return;

            const target = parsePaymentReturn(rawUrl);

            if (!target) return;

            const now = Date.now();

            if (
                lastHandledUrl === rawUrl &&
                now - lastHandledAt < 2000
            ) {
                return;
            }

            lastHandledUrl = rawUrl;
            lastHandledAt = now;

            try {
                await Browser.close();
            } catch {
                // На Android закрытие окна может
                // не поддерживаться этим методом.
            }

            if (disposed) return;

            navigateRef.current(
                target,
                { replace: true }
            );

            window.dispatchEvent(new Event("focus"));
        };

        const initialize = async () => {
            try {
                const handle =
                    await CapacitorApp.addListener(
                        "appUrlOpen",
                        ({ url }) => {
                            void handleReturn(url);
                        }
                    );

                if (disposed) {
                    await handle.remove();
                    return;
                }

                listener = handle;

                const launch =
                    await CapacitorApp.getLaunchUrl();

                if (launch?.url && !disposed) {
                    await handleReturn(launch.url);
                }
            } catch (error) {
                console.warn(
                    "Payment return listener:",
                    error.message
                );
            }
        };

        void initialize();

        return () => {
            disposed = true;

            if (listener) {
                void listener.remove();
            }
        };
    }, []);

    return null;
}

function App() {
    const navigate = useNavigate();

    const location = useLocation();

    const orderComposerBackground =
        getOrderComposerBackground(location);
    const shownToastKeysRef = useRef(new Map());

    const getOrderTargetPath = (payload = {}) => {
        const type = payload.type || payload?.data?.type;
        const orderType = payload.orderType || payload?.data?.orderType;
        const orderId =
            payload.orderId ||
            payload.expressOrderId ||
            payload.expressId ||
            payload?.data?.orderId ||
            payload?.data?.expressOrderId ||
            payload?.data?.expressId;

        if (!orderId) return null;

        const isExpress =
            orderType === "express" ||
            type === "express_available_nearby" ||
            type === "express_status_changed" ||
            type === "express_arrived" ||
            type === "express_completed" ||
            type === "express_cancelled" ||
            String(payload.expressType || payload?.data?.expressType || "").length > 0;

        return isExpress ? `/express-order/${orderId}` : `/order/${orderId}`;
    };

    useEffect(() => {
        const handlePush = (payload) => {
            if (!payload) return;

            const type = payload.type || payload?.data?.type;

            const isOrderPush =
                type === "order_push" ||
                type === "express_available_nearby";

            if (!isOrderPush) return;

            const orderType =
                payload.orderType ||
                payload?.data?.orderType ||
                (type === "express_available_nearby" ? "express" : "regular");

            const orderId =
                payload.orderId ||
                payload.expressOrderId ||
                payload.expressId ||
                payload?.data?.orderId ||
                payload?.data?.expressOrderId ||
                payload?.data?.expressId;

            const open = window.confirm(
                `${payload.title || "Уведомление"}\n${payload.message || payload.body || ""}\nОткрыть заказ?`
            );

            if (!open || !orderId) return;

            if (orderType === "express") {
                navigate(`/express-order/${orderId}`);
                return;
            }

            navigate(`/order/${orderId}`);
        };

        socket.on("push_notification", handlePush);

        return () => {
            socket.off("push_notification", handlePush);
        };
    }, [navigate]);

    useEffect(() => {
        const handleExpressNearby = (payload) => {
            const text =
                payload?.body ||
                payload?.message ||
                "Рядом появился новый экспресс-заказ";

            const targetPath = getOrderTargetPath({
                ...payload,
                type: payload?.type || "express_available_nearby",
                orderType: "express",
            });

            const open = window.confirm(
                `${payload?.title || "Новый экспресс-заказ"}\n${text}\nОткрыть заказ?`
            );

            if (open && targetPath) {
                navigate(targetPath);
                return;
            }

            if (open) {
                navigate("/orders");
            }
        };

        socket.on("expressOrderNearby", handleExpressNearby);

        return () => {
            socket.off("expressOrderNearby", handleExpressNearby);
        };
    }, [navigate]);

    const getNotificationId = (n) => {
        return n?.id || n?.data?.notificationId || null;
    };

    const wasToastShown = (notificationId) => {
        if (!notificationId) return false;

        return localStorage.getItem(`toast_shown_notification_${notificationId}`) === "1";
    };

    const markToastShown = (notificationId) => {
        if (!notificationId) return;

        localStorage.setItem(`toast_shown_notification_${notificationId}`, "1");
    };

    useEffect(() => {
        const handleNewNotification = (notifications = []) => {
            const list = Array.isArray(notifications) ? notifications : [notifications];

            if (!list.length) return;

            const freshList = list.filter((n) => {
                if (!n?.id && !n?.data?.notificationId) return false;

                const type = n.type || n?.data?.type;

                // express_available_nearby обрабатывается отдельно
                if (type === "express_available_nearby") return false;

                // express_cancelled у тебя уже обрабатывается в ModalProvider.
                // Здесь обычный верхний toast для него не показываем,
                // иначе и появляется старый баннер "Экспресс-заказ отменён".
                if (type === "express_cancelled") return false;

                // Не показываем уже прочитанные уведомления как новые
                if (n.isRead === true) return false;

                // Не показываем старые уведомления
                if (!isFreshNotification(n)) return false;

                const notificationId = getNotificationId(n);

                if (wasToastShown(notificationId)) return false;

                return true;
            });

            if (!freshList.length) return;

            const latest = freshList[0];
            const notificationId = getNotificationId(latest);

            const latestData = latest.data || {};

            const dedupeKey = [
                latest.type || latestData.type || "unknown",
                latest.orderType || latestData.orderType || "regular",
                latest.orderId || latestData.orderId || latestData.expressOrderId || "",
                latestData.status || latest.status || "",
            ].join(":");

            const now = Date.now();
            const lastShownAt = shownToastKeysRef.current.get(dedupeKey);

            if (lastShownAt && now - lastShownAt < 7000) {
                return;
            }

            shownToastKeysRef.current.set(dedupeKey, now);
            markToastShown(notificationId);

            const title = latest.title || "Новое уведомление";
            const body = latest.body || "";

            const type = latest.type || latestData.type;
            const orderId = latest.orderId || latestData.orderId;
            const orderType = latest.orderType || latestData.orderType || "regular";

            toast.info(`${title}${body ? `: ${body}` : ""}`, {
                autoClose: 6000,
                onClick: () => {

                    if (
                        [
                            "act_remarks_received",
                            "act_remediation_submitted",
                            "act_remediation_rejected",
                            "act_revision_created",
                        ].includes(type)
                    ) {
                        const recipientId =
                            latest.userId ||
                            latestData.userId;

                        if (recipientId) {
                            const params = new URLSearchParams({
                                orderId: String(orderId || ""),
                                reason: String(type),
                            });

                            navigate(
                                `/orders-history/${recipientId}?${params}`
                            );
                        }

                        return;
                    }

                    if (type === "new_message" && orderId) {
                        navigate(`/messages/${orderType}/${orderId}`);
                        return;
                    }

                    if (type === "order_push" && orderId) {
                        const targetPath = getOrderTargetPath(latest);
                        navigate(targetPath || `/order/${orderId}`);
                        return;
                    }

                    if (type === "order_request_approved" && orderId) {
                        navigate(
                            `/active-orders?view=performing&orderId=${orderId}&orderType=regular&reason=approved`
                        );
                        return;
                    }

                    if (
                        [
                            "express_status_changed",
                            "express_arrived",
                            "express_completed",
                            "order_started",
                            "order_completion_requested",
                            "order_completion_reminder",
                            "review_needed",
                        ].includes(type)
                    ) {
                        navigate("/active-orders");
                        return;
                    }

                    if (type === "order_request") {
                        const userRaw = localStorage.getItem("user");

                        let currentUserId = null;

                        try {
                            const user = userRaw ? JSON.parse(userRaw) : null;
                            currentUserId = user?.id || null;
                        } catch {}

                        const targetUserId =
                            latestData.creatorId ||
                            latestData.customerId ||
                            latestData.ownerId ||
                            latestData.userId ||
                            latestData.targetUserId ||
                            currentUserId;

                        if (targetUserId) {
                            const params = new URLSearchParams();

                            if (orderId) {
                                params.set("orderId", String(orderId));
                            }

                            params.set("reason", "order_request");
                            params.set("expand", "1");

                            navigate(`/my-orders/${targetUserId}?${params.toString()}`, {
                                replace: true,
                            });

                            return;
                        }

                        navigate("/active-orders?view=created&reason=order_request", {
                            replace: true,
                        });

                        return;
                    }

                    const targetPath = getOrderTargetPath(latest);

                    if (targetPath) {
                        navigate(targetPath);
                        return;
                    }

                    navigate("/profile");
                },
            });
        };

        socket.on("new_notification", handleNewNotification);

        return () => {
            socket.off("new_notification", handleNewNotification);
        };
    }, [navigate]);

    return (
        <AuthProvider>
            <AuthBootGate>
            <ModalProvider>
                <SessionLifecycle />
                <PaymentReturnLifecycle />
                <PaymentReturnBridge />
                <SocketBootstrap />
                <PushBootstrap />
                <PullToRefresh />
                <UserProvider>
                    <PublicOfferGate>
                        <Suspense
                        fallback={
                            <div className="app-loading">
                                Загрузка...
                            </div>
                        }
                    >
                            <Routes
                                location={
                                    orderComposerBackground ||
                                    location
                                }
                            >
                                <Route path="/" element={<StartPage />} />
                            <Route path="/register" element={<RegisterPage />} />
                            <Route path="/login" element={<LoginPage />} />
                            <Route path="/profile" element={<ProfilePage />} />
                            <Route path="/orders" element={<OrdersPage />} />
                            <Route path="/active-orders" element={<ActiveOrdersPage />} />
                            <Route path="/complaints/:userId" element={<UserReviewsPage />} />
                            <Route path="/orders-history/:userId" element={<OrderHistoryPage />} />
                            <Route path="/create-order" element={<CreateOrderPage />} />
                            <Route path="/messages/:orderType/:orderId" element={<ChatPage />} />
                            <Route path="/order/:id" element={<OrderPage />} />
                            <Route path="/express-order/:id" element={<OrderPage />} />
                            <Route path="/my-orders/:userId" element={<MyOrdersPage />} />
                            <Route path="/express" element={<CreateExpressOrder />} />
                            <Route path="/services" element={<ServiceInfoPage />} />
                            <Route path="/info" element={<InfoPage />} />
                            <Route path="/support" element={<SupportChatPage />} />
                        </Routes>
                            {orderComposerBackground && (
                                <Routes>
                                    <Route
                                        path="/create-order"
                                        element={<CreateOrderPage />}
                                    />

                                    <Route
                                        path="/express"
                                        element={<CreateExpressOrder />}
                                    />
                                </Routes>
                            )}
                        <BottomMenu />

                        <ToastContainer
                            position="top-center"
                            autoClose={5000}
                            newestOnTop
                            closeOnClick
                            pauseOnHover
                        />

                        </Suspense>
                    </PublicOfferGate>
                </UserProvider>
            </ModalProvider>
            </AuthBootGate>
        </AuthProvider>

    );
}

const root = ReactDOM.createRoot(document.getElementById('root'));

runAppVersionMigration();

root.render(
    <Router>
        <App />
    </Router>
);
