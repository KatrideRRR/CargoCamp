import { useEffect } from "react";

const REFRESH_INTERVAL = 30000;

export default function useAdminQueueRefresh(
    load,
    paused = false
) {
    useEffect(() => {
        if (paused) return undefined;

        function refresh() {
            if (
                document.visibilityState !== "visible"
            ) {
                return;
            }

            void load(true);
        }

        window.addEventListener(
            "admin-notification-received",
            refresh
        );

        window.addEventListener("focus", refresh);

        document.addEventListener(
            "visibilitychange",
            refresh
        );

        const timer = window.setInterval(
            refresh,
            REFRESH_INTERVAL
        );

        return () => {
            window.clearInterval(timer);

            window.removeEventListener(
                "admin-notification-received",
                refresh
            );

            window.removeEventListener(
                "focus",
                refresh
            );

            document.removeEventListener(
                "visibilitychange",
                refresh
            );
        };
    }, [load, paused]);
}
