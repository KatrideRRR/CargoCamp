import { io } from "socket.io-client";

import {
    getAdminAccessToken,
    isAdminTokenValid,
    refreshAdminSession,
} from "./adminSession";

export function connectAdminNotificationSocket() {
    let disposed = false;

    const connection = io(
        process.env.REACT_APP_API_URL ||
            "http://localhost:3001",
        {
            transports: ["websocket"],
            autoConnect: false,
            reconnection: true,
            reconnectionDelay: 1000,
            reconnectionDelayMax: 5000,
            auth: async callback => {
                try {
                    const token = isAdminTokenValid(60000)
                        ? getAdminAccessToken()
                        : await refreshAdminSession();

                    callback({
                        token: disposed ? "" : token,
                    });
                } catch {
                    callback({ token: "" });
                }
            },
        }
    );

    function refresh() {
        if (disposed) return;

        window.dispatchEvent(
            new Event("admin-notification-received")
        );
    }

    function reconnect() {
        if (!disposed && !connection.connected) {
            connection.connect();
        }
    }

    connection.on("connect", refresh);

    connection.on(
        "admin_notifications_changed",
        refresh
    );

    connection.on("disconnect", reason => {
        if (reason === "io server disconnect") {
            reconnect();
        }
    });

    window.addEventListener("focus", reconnect);

    const retry = setInterval(reconnect, 30000);

    connection.connect();

    return () => {
        disposed = true;

        clearInterval(retry);
        window.removeEventListener("focus", reconnect);

        connection.removeAllListeners();
        connection.disconnect();
    };
}
