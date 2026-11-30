export async function mockNotificationSocket(page) {
    let connection = null;
    let connected = false;

    await page.routeWebSocket(
        "ws://127.0.0.1:59999/socket.io/**",
        (webSocket) => {
            connection = webSocket;
            connected = false;

            webSocket.onMessage((message) => {
                const raw = String(message);

                if (raw.startsWith("40")) {
                    webSocket.send(
                        '40{"sid":"notification-test-socket"}'
                    );

                    connected = true;

                    return;
                }

                if (raw === "2") {
                    webSocket.send("3");
                }
            });

            webSocket.onClose(() => {
                if (connection === webSocket) {
                    connection = null;
                    connected = false;
                }
            });

            webSocket.send(
                '0{"sid":"notification-test-engine",' +
                '"upgrades":[],' +
                '"pingInterval":25000,' +
                '"pingTimeout":20000,' +
                '"maxPayload":1000000}'
            );
        }
    );

    return {
        isConnected() {
            return Boolean(
                connection && connected
            );
        },

        emit(eventName, payload) {
            if (!connection || !connected) {
                throw new Error(
                    "Test socket is not connected"
                );
            }

            connection.send(
                "42" +
                JSON.stringify([
                    eventName,
                    payload,
                ])
            );
        },

        notification(payload) {
            this.emit(
                "new_notification",
                payload
            );
        },
    };
}