import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";

import api from "../utils/axiosInstance";
import {
    connectAdminNotificationSocket,
} from "../utils/adminNotificationSocket";

export default function AdminNotificationBell() {
    const [count, setCount] = useState(null);

    useEffect(() => {
        return connectAdminNotificationSocket();
    }, []);

    useEffect(() => {
        let active = true;
        let loading = false;

        async function refresh() {
            if (loading) return;

            loading = true;

            try {
                const { data } = await api.get(
                    "/admin/notifications/unread-count"
                );

                if (active) {
                    const value =
                        Number(data.unreadCount);

                    setCount(
                        Number.isFinite(value)
                            ? Math.max(0, value)
                            : null
                    );
                }
            } catch {
                if (active) setCount(null);
            } finally {
                loading = false;
            }
        }

        void refresh();

        const timer = setInterval(refresh, 15000);

        window.addEventListener("focus", refresh);

        window.addEventListener(
            "admin-notification-received",
            refresh
        );

        return () => {
            active = false;
            clearInterval(timer);

            window.removeEventListener(
                "focus",
                refresh
            );

            window.removeEventListener(
                "admin-notification-received",
                refresh
            );
        };
    }, []);

    return (
        <Link
            to="/notifications"
            aria-label={
                count === null
                    ? "Уведомления"
                    : `Уведомления: ${count} непрочитанных`
            }
            className="dashboard-notification-bell"
        >
            <svg
                width="22"
                height="22"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                aria-hidden="true"
            >
                <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" />
                <path d="M10 21h4" />
            </svg>

            <span>Уведомления</span>

            {count > 0 && (
                <strong className="dashboard-notification-count">
                    {count > 99 ? "99+" : count}
                </strong>
            )}
        </Link>
    );
}
