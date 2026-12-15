import { test, expect } from "./fixtures/safeTest";
import { setAdminAuth } from "./utils/adminTestAuth";

const notification = {
    id: "123",
    topic: "support",
    severity: "info",
    title: "Тестовое обращение",
    message: "Тестовое уведомление поддержки",
    target_path: "/support",
    created_at: "2026-12-12T12:00:00Z",
    read_at: null,
};

const paymentNotification = {
    ...notification,
    id: "124",
    topic: "payments",
    severity: "warning",
    title: "Проверка платежа",
    target_path: null,
};

const archivedNotification = {
    ...notification,
    id: "125",
    title: "Прочитанное уведомление",
    read_at: "2026-12-12T12:05:00Z",
};

function notificationRow(page, title = notification.title) {
    return page.locator(".an-list").getByRole("button").filter({
        hasText: title,
    });
}

function bell(page) {
    return page.locator(".cc-admin-header")
        .locator(".dashboard-notification-bell");
}

async function expectCount(page, count) {
    await expect(bell(page)).toHaveAttribute(
        "aria-label",
        `Уведомления: ${count} непрочитанных`
    );
}

async function openNotification(page) {
    await page.goto("/notifications");

    await notificationRow(page).click();

    await expect(
        page.locator(".an-selected")
    ).toBeVisible();

    await expect(
        page.locator(".an-selected").getByRole("heading", {
            name: notification.title,
        })
    ).toBeVisible();
}

const stateByPage = new WeakMap();

test.beforeEach(async ({ page }) => {
    await page.route(
        "**/api/admin/tasks/summary",
        async route => {
            await route.fulfill({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify({
                    success: true,
                    summary: {
                        mine: 3,
                        available: 5,
                        participating: 1,
                        assigned: 7,
                        completed: 12,
                    },
                }),
            });
        }
    );


    await setAdminAuth(page);

    const state = {
        rows: [
            { ...notification },
            { ...archivedNotification },
        ],
        requests: [],
        failRead: false,
        failList: false,
        failDetail: false,
        socket: null,
        socketReady: false,
    };

    stateByPage.set(page, state);

    await page.routeWebSocket(
        /^ws:\/\/127\.0\.0\.1:59998\/socket\.io\/\?/,
        socket => {
            state.socket = socket;
            state.socketReady = false;

            socket.onMessage(message => {
                const frame = String(message);

                if (frame.startsWith("40")) {
                    socket.send(
                        '40{"sid":"notification-test"}'
                    );
                    state.socketReady = true;
                }

                if (frame === "2") {
                    socket.send("3");
                }
            });

            socket.send("0" + JSON.stringify({
                sid: "notification-engine-test",
                upgrades: [],
                pingInterval: 25000,
                pingTimeout: 20000,
                maxPayload: 1000000,
            }));
        }
    );

    await page.route(
        "**/api/admin/notifications**",
        async route => {
            const request = route.request();
            const url = new URL(request.url());

            const path = url.pathname;
            const method = request.method();

            if (url.origin !== "http://127.0.0.1:59998") {
                return route.fallback();
            }

            state.requests.push({
                method,
                path,
                unread: url.searchParams.get("unread"),
                topic: url.searchParams.get("topic"),
            });

            if (
                method === "GET" &&
                path === "/api/admin/notifications/unread-count"
            ) {
                return route.fulfill({
                    json: {
                        success: true,
                        unreadCount: state.rows.filter(
                            row => !row.read_at
                        ).length,
                    },
                });
            }

            if (
                method === "GET" &&
                path === "/api/admin/notifications"
            ) {
                if (state.failList) {
                    return route.fulfill({
                        status: 500,
                        json: { success: false },
                    });
                }

                const topic = url.searchParams.get("topic");
                const unread = url.searchParams.get("unread");

                const rows = state.rows.filter(row =>
                    (!topic || row.topic === topic) &&
                    (unread !== "1" || !row.read_at)
                );

                return route.fulfill({
                    json: {
                        success: true,
                        notifications: rows,
                        hasMore: false,
                        nextCursor: null,
                    },
                });
            }

            const detailMatch = path.match(
                /^\/api\/admin\/notifications\/(\d+)$/
            );

            if (method === "GET" && detailMatch) {
                if (state.failDetail) {
                    return route.fulfill({
                        status: 500,
                        json: { success: false },
                    });
                }

                const item = state.rows.find(
                    row => row.id === detailMatch[1]
                );

                if (!item) {
                    return route.fulfill({
                        status: 404,
                        json: { success: false },
                    });
                }

                return route.fulfill({
                    json: {
                        success: true,
                        notification: item,
                    },
                });
            }

            const readMatch = path.match(
                /^\/api\/admin\/notifications\/(\d+)\/read$/
            );

            if (method === "POST" && readMatch) {
                if (state.failRead) {
                    return route.fulfill({
                        status: 500,
                        json: { success: false },
                    });
                }

                const item = state.rows.find(
                    row => row.id === readMatch[1]
                );

                if (!item) {
                    return route.fulfill({
                        status: 404,
                        json: { success: false },
                    });
                }

                item.read_at = new Date().toISOString();

                return route.fulfill({
                    json: { success: true },
                });
            }

            return route.fallback();
        }
    );

    await page.route(
        "**/api/admin/account-deletion?limit=1",
        route => route.fulfill({
            json: {
                success: true,
                requests: [],
                summary: { requested: 0 },
            },
        })
    );
});

test("Dashboard: unread count and notification navigation", async ({ page }) => {
    await page.goto("/dashboard");

    await expectCount(page, 1);

    await bell(page).click();

    await expect(page).toHaveURL(/\/notifications$/);

    await expect(notificationRow(page)).toBeVisible();
});

test("Inbox contains only unread notifications", async ({ page }) => {
    const state = stateByPage.get(page);

    await page.goto("/notifications");

    await expect(notificationRow(page)).toBeVisible();

    await expect(
        notificationRow(page, archivedNotification.title)
    ).toHaveCount(0);

    expect(state.requests.some(request =>
        request.method === "GET" &&
        request.path === "/api/admin/notifications" &&
        request.unread === "1"
    )).toBe(true);
});

test("Opening notification does not mark it as read", async ({ page }) => {
    const state = stateByPage.get(page);

    await openNotification(page);

    await expectCount(page, 1);

    await expect(
        page.locator(".an-status")
    ).toContainText("Новое");

    expect(state.requests.filter(
        request => request.method === "POST"
    )).toHaveLength(0);
});

test("Acknowledgement removes notification and updates bell", async ({ page }) => {
    const state = stateByPage.get(page);

    await openNotification(page);

    await page.getByRole("button", {
        name: "Ознакомился",
        exact: true,
    }).click();

    await expect(page).toHaveURL(/\/notifications$/);

    await expect(
        page.getByText("Всё обработано", { exact: true })
    ).toBeVisible();

    await expect(notificationRow(page)).toHaveCount(0);

    await expectCount(page, 0);

    expect(state.requests.filter(request =>
        request.method === "POST" &&
        request.path === "/api/admin/notifications/123/read"
    )).toHaveLength(1);
});

test("Category filtering displays matching notifications", async ({ page }) => {
    const state = stateByPage.get(page);

    state.rows.push({ ...paymentNotification });

    await page.goto("/notifications");

    const filter = page.getByRole("combobox", {
        name: "Категория уведомлений",
    });

    await filter.selectOption("payments");

    await expect(
        notificationRow(page, paymentNotification.title)
    ).toBeVisible();

    await expect(notificationRow(page)).toHaveCount(0);

    await filter.selectOption("disputes");

    await expect(
        page.getByText("Всё обработано", { exact: true })
    ).toBeVisible();

    await filter.selectOption("");

    await expect(notificationRow(page)).toBeVisible();

    await expect(
        notificationRow(page, paymentNotification.title)
    ).toBeVisible();
});

test("Direct URL opens notification details", async ({ page }) => {
    await page.goto("/notifications?id=123");

    await expect(
        page.locator(".an-selected")
    ).toContainText(notification.title);

    await expect(
        page.locator(".an-selected")
    ).toContainText(notification.message);

    await expectCount(page, 1);
});

test("Archived notification opens by direct URL", async ({ page }) => {
    await page.goto("/notifications?id=125");

    await expect(
        page.locator(".an-selected")
    ).toContainText(archivedNotification.title);

    await expect(
        page.getByRole("button", {
            name: "Прочитано",
            exact: true,
        })
    ).toBeDisabled();

    await expect(
        notificationRow(page, archivedNotification.title)
    ).toHaveCount(0);
});

test("Direct URL loads notification outside first page", async ({ page }) => {
    await page.route(
        "**/api/admin/notifications/987",
        route => route.fulfill({
            json: {
                success: true,
                notification: {
                    ...notification,
                    id: "987",
                    title: "Уведомление из архива",
                },
            },
        })
    );

    await page.goto("/notifications?id=987");

    await expect(
        page.locator(".an-selected")
    ).toContainText("Уведомление из архива");
});

test("Notification mobile list and details fit viewport", async ({ page }) => {
    await page.setViewportSize({
        width: 390,
        height: 844,
    });

    await page.goto("/notifications");

    await expect(notificationRow(page)).toBeVisible();

    async function checkOverflow() {
        const overflow = await page.evaluate(() =>
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth
        );

        expect(overflow).toBeLessThanOrEqual(2);
    }

    await checkOverflow();

    await notificationRow(page).click();

    await expect(page.locator(".an-history")).toBeHidden();
    await expect(page.locator(".an-selected")).toBeVisible();

    await checkOverflow();

    await page.getByRole("button", {
        name: "К уведомлениям",
    }).click();

    await expect(notificationRow(page)).toBeVisible();
    await expect(page.locator(".an-detail")).toBeHidden();
});

test("Socket.IO updates inbox and unread count", async ({ page }) => {
    const state = stateByPage.get(page);

    await page.goto("/notifications");

    await expect(notificationRow(page)).toBeVisible();
    await expectCount(page, 1);

    await expect.poll(
        () => state.socketReady
    ).toBe(true);

    state.rows.push({ ...paymentNotification });

    state.socket.send(
        '42["admin_notifications_changed"]'
    );

    await expect(
        notificationRow(page, paymentNotification.title)
    ).toBeVisible();

    await expectCount(page, 2);
});

test("Failed acknowledgement keeps notification unread", async ({ page }) => {
    const state = stateByPage.get(page);

    state.failRead = true;

    await openNotification(page);

    await page.getByRole("button", {
        name: "Ознакомился",
        exact: true,
    }).click();

    await expect(
        page.getByText(
            "Не удалось отметить уведомление прочитанным",
            { exact: true }
        )
    ).toBeVisible();

    await expectCount(page, 1);

    await expect(
        page.getByRole("button", {
            name: "Ознакомился",
            exact: true,
        })
    ).toBeEnabled();

    expect(state.rows[0].read_at).toBeNull();
});

test("Failed list request displays error rather than empty inbox", async ({ page }) => {
    const state = stateByPage.get(page);

    state.failList = true;

    await page.goto("/notifications");

    await expect(
        page.getByText(
            "Не удалось загрузить уведомления",
            { exact: true }
        )
    ).toBeVisible();

    await expect(
        page.getByText("Всё обработано", { exact: true })
    ).toHaveCount(0);
});

test("Failed detail request displays error", async ({ page }) => {
    const state = stateByPage.get(page);

    state.failDetail = true;

    await page.goto("/notifications?id=123");

    await expect(
        page.getByText(
            "Не удалось открыть уведомление",
            { exact: true }
        )
    ).toBeVisible();

    await expect(page.locator(".an-selected")).toHaveCount(0);
});

test("Notification material links reject unsafe destinations", async ({ page }) => {
    const state = stateByPage.get(page);

    await openNotification(page);

    await expect(
        page.getByRole("button", { name: "Открыть материалы" })
    ).toBeVisible();

    for (const unsafePath of [
        "https://example.invalid",
        "//example.invalid",
        "javascript:alert(1)",
        "/orders/../users",
    ]) {
        state.rows[0].target_path = unsafePath;

        await page.goto("/notifications?id=123");

        await expect(page.locator(".an-selected")).toBeVisible();

        await expect(
            page.getByRole("button", {
                name: "Открыть материалы",
            })
        ).toHaveCount(0);
    }
});

function actionableNotification() {
    return {
        ...notification,
        task_id: "501",
        task_type: "support",
        resource_type: "support_conversation",
        resource_id: "101",
        task_status: "open",
        owner_admin_id: null,
        task_version: "1",
    };
}

test("Actionable notification: no read acknowledgement", async ({ page }) => {
    const state = stateByPage.get(page);

    state.rows = [actionableNotification()];

    await openNotification(page);

    const detail = page.locator(".an-selected");

    await expect(
        detail.getByRole("button", {
            name: "Ответить на сообщение",
        })
    ).toBeVisible();

    await expect(
        detail.getByRole("button", {
            name: "Ознакомился",
        })
    ).toHaveCount(0);

    await expect(
        detail.getByRole("button", {
            name: "Открыть материалы",
        })
    ).toHaveCount(0);

    expect(
        state.requests.filter(
            request => request.method === "POST"
        )
    ).toHaveLength(0);
});

test("Actionable notification: claim and navigation", async ({ page }) => {
    const state = stateByPage.get(page);

    state.rows = [actionableNotification()];

    const actions = [];

    await page.route(
        "**/api/admin/tasks/501/action",
        async route => {
            expect(route.request().method()).toBe("POST");

            const body = route.request().postDataJSON();

            actions.push(body);

            expect(body).toEqual({
                action: "claim",
                expectedVersion: "1",
            });

            state.rows = [];

            await route.fulfill({
                json: {
                    success: true,
                    changed: true,
                    task: {
                        id: "501",
                        task_type: "support",
                        resource_type: "support_conversation",
                        resource_id: "101",
                        status: "in_progress",
                        owner_admin_id: 1,
                        version: "2",
                    },
                },
            });
        }
    );

    await openNotification(page);

    // Check navigation without invoking the support backend.
    await page.evaluate(() => {
        const original = window.history.pushState;

        window.history.pushState = function (...args) {
            const target = String(args[2] || "");

            if (target.startsWith("/support?")) {
                window.__taskNavigationTarget = target;

                return;
            }

            return original.apply(this, args);
        };
    });

    await page.locator(".an-selected")
        .getByRole("button", {
            name: "Ответить на сообщение",
        }).click();

    await expect.poll(
        () => page.evaluate(
            () => window.__taskNavigationTarget
        )
    ).toBe("/support?userId=101");

    expect(actions).toHaveLength(1);

    await expect(
        notificationRow(page)
    ).toHaveCount(0);

    expect(
        state.requests.filter(
            request =>
                request.method === "POST" &&
                request.path.endsWith("/read")
        )
    ).toHaveLength(0);
});

test("Actionable notification: failed claim remains available", async ({ page }) => {
    const state = stateByPage.get(page);

    state.rows = [actionableNotification()];

    await page.route(
        "**/api/admin/tasks/501/action",
        route => route.fulfill({
            status: 503,
            json: {
                success: false,
                message: "Не удалось назначить задачу",
            },
        })
    );

    await openNotification(page);

    await page.locator(".an-selected")
        .getByRole("button", {
            name: "Ответить на сообщение",
        }).click();

    await expect(
        page.getByText("Не удалось назначить задачу", {
            exact: true,
        })
    ).toBeVisible();

    await expect(
        notificationRow(page)
    ).toBeVisible();

    await expect(page).toHaveURL(
        /\/notifications\?id=123$/
    );

    expect(state.rows).toHaveLength(1);
});

test("Actionable notification: assigned task cannot be claimed again", async ({ page }) => {
    const state = stateByPage.get(page);

    state.rows = [{
        ...actionableNotification(),
        task_status: "in_progress",
        owner_admin_id: 2,
        task_version: "2",
    }];

    await page.goto("/notifications?id=123");

    const detail = page.locator(".an-selected");

    await expect(
        detail.getByRole("button", {
            name: "Открыть задачу",
        })
    ).toBeVisible();

    await expect(
        detail.getByRole("button", {
            name: "Ответить на сообщение",
        })
    ).toHaveCount(0);

    await expect(
        detail.getByRole("button", {
            name: "Ознакомился",
        })
    ).toHaveCount(0);
});
