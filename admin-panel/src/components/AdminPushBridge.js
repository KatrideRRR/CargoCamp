import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { App } from "@capacitor/app";
import { FirebaseMessaging } from "@capacitor-firebase/messaging";

import {
    isAdminPushAvailable,
    registerAdminPush,
    refreshAdminPushRegistration,
    resumeAdminPush,
} from "../utils/adminPushNotifications";

export default function AdminPushBridge() {
    const navigate = useNavigate();

    useEffect(() => {
        if (!isAdminPushAvailable()) return;

        let disposed = false;
        const handles = [];

        resumeAdminPush();

        function reportFailure() {
            if (!disposed) {
                console.warn(
                    "Administrative push registration unavailable"
                );
            }
        }

        function register() {
            if (!disposed) {
                void registerAdminPush()
                    .catch(reportFailure);
            }
        }

        async function addHandle(promise) {
            const handle = await promise;

            if (disposed) {
                await handle.remove();
            } else {
                handles.push(handle);
            }
        }

        async function initialize() {
            await addHandle(
                FirebaseMessaging.addListener(
                    "tokenReceived",
                    () => {
                        if (!disposed) {
                            void refreshAdminPushRegistration()
                                .catch(reportFailure);
                        }
                    }
                )
            );

            await addHandle(
                FirebaseMessaging.addListener(
                    "notificationActionPerformed",
                    event => {
                        if (disposed) return;

                        const data =
                            event.notification?.data || {};

                        const id = String(
                            data.notificationId || ""
                        );

                        if (
                            data.type === "admin_notification" &&
                            /^[1-9]\d{0,19}$/.test(id)
                        ) {
                            navigate(
                                `/notifications?id=${id}`
                            );
                        }
                    }
                )
            );

            await addHandle(
                FirebaseMessaging.addListener(
                    "notificationReceived",
                    event => {
                        if (disposed) return;

                        if (
                            event.notification?.data?.type ===
                            "admin_notification"
                        ) {
                            window.dispatchEvent(
                                new Event(
                                    "admin-notification-received"
                                )
                            );
                        }
                    }
                )
            );

            await addHandle(
                App.addListener(
                    "appStateChange",
                    ({ isActive }) => {
                        if (isActive) register();
                    }
                )
            );

            register();
        }

        void initialize().catch(reportFailure);

        return () => {
            disposed = true;

            for (const handle of handles) {
                void handle.remove().catch(() => {});
            }
        };
    }, [navigate]);

    return null;
}
