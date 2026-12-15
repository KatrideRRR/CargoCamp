const {
    test: base,
    expect,
} = require("@playwright/test");

const FRONT_ORIGIN = "http://localhost:3001";
const FAKE_API_ORIGIN = "http://127.0.0.1:59998";


const test = base.extend({
    networkFence: [
        async ({ context }, use, testInfo) => {
            const unexpectedRequests = [];

            await context.route("**/*", async (route) => {
                const request = route.request();

                let url;

                try {
                    url = new URL(request.url());
                } catch {
                    unexpectedRequests.push(request.url());
                    await route.abort("blockedbyclient");
                    return;
                }

                if (url.origin === FRONT_ORIGIN) {
                    await route.continue();
                    return;
                }

                // Default response for the shared notification bell.
                // Page-specific mocks can override this response.
                if (
                    url.origin === FAKE_API_ORIGIN &&
                    url.pathname === "/api/admin/notifications/unread-count" &&
                    !url.search &&
                    request.method() === "GET"
                ) {
                    await route.fulfill({
                        status: 200,
                        json: {
                            success: true,
                            unreadCount: 0,
                        },
                    });
                    return;
                }

                unexpectedRequests.push(
                    `${request.method()} ${url.href}`
                );

                await route.abort("blockedbyclient");
            });

            await context.routeWebSocket(
                "**/*",
                (webSocket) => {
                    const url = new URL(webSocket.url());

                    // Разрешаем только служебный WebSocket
                    // локального React Dev Server.
                    if (
                        url.protocol === "ws:" &&
                        url.hostname === "localhost" &&
                        url.port === "3001" &&
                        url.pathname === "/ws"
                    ) {
                        webSocket.connectToServer();
                        return;
                    }

                    // Isolated Socket.IO handshake.
                    // Never connects to an actual API server.
                    if (
                        url.protocol === "ws:" &&
                        url.hostname === "127.0.0.1" &&
                        url.port === "59998" &&
                        url.pathname === "/socket.io/" &&
                        url.searchParams.get("EIO") === "4" &&
                        url.searchParams.get("transport") === "websocket"
                    ) {
                        webSocket.onMessage(message => {
                            const frame = String(message);

                            if (frame.startsWith("40")) {
                                webSocket.send(
                                    '40{"sid":"isolated-admin-test"}'
                                );
                            }

                            if (frame === "2") {
                                webSocket.send("3");
                            }
                        });

                        webSocket.send(
                            "0" + JSON.stringify({
                                sid: "isolated-engine-test",
                                upgrades: [],
                                pingInterval: 25000,
                                pingTimeout: 20000,
                                maxPayload: 1000000,
                            })
                        );

                        return;
                    }

                    // Любые остальные WebSocket-соединения
                    // должны быть явно замоканы в тестах.
                    unexpectedRequests.push(
                        `WEBSOCKET ${webSocket.url()}`
                    );

                    webSocket.close({
                        code: 1008,
                        reason: "Blocked by isolated Playwright test",
                    });
                }
            );

            await use();

            expect(
                unexpectedRequests,
                `Незамокированные запросы в тесте: ${testInfo.title}`
            ).toEqual([]);
        },

        { auto: true },
    ],
});

module.exports = {
    test,
    expect,
};