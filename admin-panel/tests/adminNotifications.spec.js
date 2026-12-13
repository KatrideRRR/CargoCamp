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

test.beforeEach(async ({ page }) => {
    await setAdminAuth(page);

    let read = false;

    await page.route(
        "**/api/admin/notifications**",
        async route => {
            const request = route.request();
            const url = new URL(request.url());

            const path = url.pathname;
            const method = request.method();

            if (
                method === "GET" &&
                path.endsWith("/unread-count")
            ) {
                return route.fulfill({
                    json: {
                        success: true,
                        unreadCount: read ? 0 : 1,
                    },
                });
            }

            if (
                method === "POST" &&
                (
                    path.endsWith("/123/read") ||
                    path.endsWith("/read-all")
                )
            ) {
                read = true;

                return route.fulfill({
                    json: { success: true },
                });
            }

            const item = {
                ...notification,
                read_at: read
                    ? "2026-12-12T12:05:00Z"
                    : null,
            };

            if (
                method === "GET" &&
                path.endsWith("/123")
            ) {
                return route.fulfill({
                    json: {
                        success: true,
                        notification: item,
                    },
                });
            }

            if (
                method === "GET" &&
                path.endsWith("/notifications")
            ) {
                const topic =
                    url.searchParams.get("topic");

                const unread =
                    url.searchParams.get("unread");

                const excluded =
                    (topic && topic !== item.topic) ||
                    (unread === "1" && read);

                return route.fulfill({
                    json: {
                        success: true,
                        notifications: excluded
                            ? []
                            : [item],
                        hasMore: false,
                        nextCursor: null,
                    },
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

test("Dashboard displays unread notification count", async ({ page }) => {
    await page.goto("/dashboard");

    const bell = page.getByRole("link", {
        name: "Уведомления: 1 непрочитанных",
    });

    await expect(bell).toBeVisible();

    await bell.click();

    await expect(page).toHaveURL(/\/notifications$/);

    await expect(
        page.getByText("Тестовое обращение")
    ).toBeVisible();
});

test("Notification can be marked as read", async ({ page }) => {
    await page.goto("/notifications");

    await expect(
        page.getByText("Непрочитанных: 1", {
            exact: true,
        })
    ).toBeVisible();

    await page.getByRole("button", {
        name: "Прочитано",
        exact: true,
    }).click();

    await expect(
        page.getByText("Непрочитанных: 0", {
            exact: true,
        })
    ).toBeVisible();
});

test("Read-all clears unread notification list", async ({ page }) => {
    await page.goto("/notifications");

    await page.getByRole("button", {
        name: "Непрочитанные",
        exact: true,
    }).click();

    await expect(
        page.getByText("Тестовое обращение")
    ).toBeVisible();

    await page.getByRole("button", {
        name: "Прочитать все",
        exact: true,
    }).click();

    await expect(
        page.getByText("Нет уведомлений", {
            exact: true,
        })
    ).toBeVisible();
});

test("Notification category filtering works", async ({ page }) => {
    await page.goto("/notifications");

    await expect(
        page.getByText("Тестовое обращение")
    ).toBeVisible();

    await page.getByRole("combobox", {
        name: "Категория уведомлений",
    }).selectOption("payments");

    await expect(
        page.getByText("Нет уведомлений", {
            exact: true,
        })
    ).toBeVisible();
});

test("Direct notification URL opens selected event", async ({ page }) => {
    await page.goto("/notifications?id=123");

    await expect(
        page.locator(".an-selected")
    ).toContainText("Тестовое обращение");
});

test("Direct notification URL loads an event outside the first page", async ({ page }) => {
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

    const responsePromise = page.waitForResponse(
        response =>
            new URL(response.url()).pathname ===
                "/api/admin/notifications/987" &&
            response.status() === 200
    );

    await page.goto("/notifications?id=987");
    await responsePromise;

    await expect(
        page.locator(".an-selected")
    ).toContainText("Уведомление из архива");
});

test("Notification center fits mobile viewport", async ({ page }) => {
    await page.setViewportSize({
        width: 390,
        height: 844,
    });

    await page.goto("/notifications");

    await expect(
        page.getByText("Тестовое обращение")
    ).toBeVisible();

    const overflow = await page.evaluate(() =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth
    );

    expect(overflow).toBeLessThanOrEqual(2);
});
