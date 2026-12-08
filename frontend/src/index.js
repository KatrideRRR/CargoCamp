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
import { ToastContainer } from "react-toastify";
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

            window.dispatchEvent(
                new CustomEvent("cargocamp:payment-return", {
                    detail: { target },
                })
            );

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
