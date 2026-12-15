import { test, expect } from "./fixtures/safeTest";
import { setAdminAuth } from "./utils/adminTestAuth";

import {
    mockUsersNavigation,
    mockOrdersNavigation,
    mockSupportNavigation,
} from "./utils/mockAdminNavigation";

const FRONT_URL = "http://localhost:3001";

// Если Dashboard route другой — поменяй только это:
const DASHBOARD_PATH = "/dashboard";


async function openDashboard(page) {
    await setAdminAuth(page);

    await page.goto(`${FRONT_URL}${DASHBOARD_PATH}`);
    await page.waitForLoadState("domcontentloaded");

    await expect(page).toHaveURL(`${FRONT_URL}${DASHBOARD_PATH}`);

    await expect(page.locator(".dashboard-page")).toBeVisible({
        timeout: 15000,
    });

    await expect(page.locator(".cc-admin-shell")).toBeVisible();

}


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


    await page.route(
        "**/api/admin/account-deletion?limit=1",
        async route => {
            if (route.request().method() !== "GET") {
                return route.fallback();
            }

            await route.fulfill({
                status: 200,
                json: {
                    success: true,
                    requests: [],
                    summary: {
                        total: 2,
                        requested: 2,
                        processing: 0,
                        completed: 0,
                        rejected: 0,
                    },
                    limit: 1,
                    offset: 0,
                },
            });
        }
    );
});

test.describe("Dashboard", () => {

    test(
        "@release-smoke Dashboard: мобильная навигация и переход в проверку льгот",
        async ({ page }) => {
            await page.setViewportSize({
                width: 390,
                height: 844,
            });

            await openDashboard(page);

            const menuButton = page.getByRole("button", {
                name: "Открыть меню",
            });

            await expect(menuButton).toBeVisible();
            await expect(menuButton).toHaveAttribute(
                "aria-expanded", "false"
            );

            await expect(
                page.getByRole("navigation", {
                    name: "Основное меню",
                })
            ).toBeHidden();

            await menuButton.click();

            await expect(menuButton).toHaveAttribute(
                "aria-expanded", "true"
            );

            await expect(
                page.getByRole("navigation", { name: "Основное меню" })
            ).toBeVisible();

            const links = [
                "Пользователи",
                "Проверка личности",
                "Проверка льгот",
                "Заказы",
                "Поддержка",
            ];

            for (const name of links) {
                await expect(
                    page.getByRole("navigation", { name: "Основное меню" }).getByRole("link", { name })
                ).toBeVisible();
            }

            const overflow = await page.evaluate(() =>
                document.documentElement.scrollWidth -
                document.documentElement.clientWidth
            );

            expect(
                overflow,
                "Dashboard шире мобильного экрана"
            ).toBeLessThanOrEqual(2);

            await page.route(
                "**/api/admin/benefits/pending",
                async (route) => {
                    await route.fulfill({
                        status: 200,
                        json: {
                            success: true,
                            applications: [],
                        },
                    });
                }
            );

            await page.getByRole("navigation", { name: "Основное меню" }).getByRole("link", {
                name: "Проверка льгот",
            }).click();

            await expect(page).toHaveURL(
                /\/benefits$/
            );

            await expect(
                page.locator(".admin-benefits-page")
            ).toBeVisible();
        }
    );

    test("отображает панель администратора", async ({ page }) => {
        await openDashboard(page);

        const dashboard = page.locator(".dashboard-page");

        await expect(dashboard).toBeVisible();

        await expect(
            dashboard.getByRole("heading", { name: "Мои задачи", exact: true })
        ).toBeVisible();

        await expect(
            dashboard.getByText("Требуют внимания", { exact: true })
        ).toBeVisible();

        await expect(
            page.locator(".cc-admin-header")
                .getByRole("link", { name: /Уведомления/ })
        ).toBeVisible();

    });

    test("показывает новые административные разделы", async ({ page }) => {
        await openDashboard(page);

        const identityLink = page.getByRole("navigation", { name: "Основное меню" }).getByRole("link", {
            name: "Проверка личности",
        });

        const benefitsLink = page.getByRole("navigation", { name: "Основное меню" }).getByRole("link", {
            name: "Проверка льгот",
        });

        await expect(identityLink).toBeVisible();
        await expect(benefitsLink).toBeVisible();

        await expect(identityLink).toHaveAttribute(
            "href",
            "/identity"
        );

        await expect(benefitsLink).toHaveAttribute(
            "href",
            "/benefits"
        );
    });

    test("отображает основные ссылки навигации", async ({ page }) => {
        await openDashboard(page);

        await expect(page.getByRole("navigation", { name: "Основное меню" })).toBeVisible();

        await expect(page.getByRole("navigation", { name: "Основное меню" }).getByRole("link", {
            name: "Пользователи",
        })).toBeVisible();

        await expect(page.getByRole("navigation", { name: "Основное меню" }).getByRole("link", {
            name: "Заказы",
        })).toBeVisible();

        await expect(page.getByRole("navigation", { name: "Основное меню" }).getByRole("link", {
            name: "Поддержка",
        })).toBeVisible();
    });

    test("ссылки имеют правильные href", async ({ page }) => {
        await openDashboard(page);

        await expect(page.getByRole("navigation", { name: "Основное меню" }).getByRole("link", {
            name: "Пользователи",
        })).toHaveAttribute("href", "/users");

        await expect(page.getByRole("navigation", { name: "Основное меню" }).getByRole("link", {
            name: "Заказы",
        })).toHaveAttribute("href", "/orders");

        await expect(page.getByRole("navigation", { name: "Основное меню" }).getByRole("link", {
            name: "Поддержка",
        })).toHaveAttribute("href", "/support");
    });

    test("переходит на страницу пользователей", async ({ page }) => {
        await openDashboard(page);

        await mockUsersNavigation(page);

        await page.getByRole("navigation", { name: "Основное меню" }).getByRole("link", {
            name: "Пользователи",
        }).click();

        await expect(page).toHaveURL(/\/users/);
        await expect(
            page.locator(".cc-admin-content").getByRole("heading", { name: /Пользователи/ })
        ).toBeVisible();
    });

    test("переходит на страницу заказов", async ({ page }) => {
        await openDashboard(page);

        await mockOrdersNavigation(page);

        await page.getByRole("navigation", { name: "Основное меню" }).getByRole("link", {
            name: "Заказы",
        }).click();

        await expect(page).toHaveURL(/\/orders/);
        await expect(
            page.locator(".cc-admin-content").getByRole("heading", { name: /Заказы/ })
        ).toBeVisible();
    });

    test(
        "переходит из Dashboard в проверку личности",
        async ({ page }) => {
            await openDashboard(page);

            await page.route(
                "**/api/admin/identity/pending",
                async (route) => {
                    await route.fulfill({
                        status: 200,
                        json: {
                            success: true,
                            applications: [],
                        },
                    });
                }
            );

            await page.route(
                "**/api/admin/identity/verified**",
                async (route) => {
                    await route.fulfill({
                        status: 200,
                        json: {
                            success: true,
                            users: [],
                            total: 0,
                        },
                    });
                }
            );

            await page.getByRole("navigation", { name: "Основное меню" }).getByRole("link", {
                name: "Проверка личности",
            }).click();

            await expect(page).toHaveURL(
                /\/identity$/
            );

            await expect(
                page.locator(".admin-identity-page")
            ).toBeVisible();

            await expect(
                page.locator(".admin-identity-container")
            ).toBeVisible();
        }
    );

    test(
        "переходит из Dashboard в проверку льгот",
        async ({ page }) => {
            await openDashboard(page);

            await page.route(
                "**/api/admin/benefits/pending",
                async (route) => {
                    await route.fulfill({
                        status: 200,
                        json: {
                            success: true,
                            applications: [],
                        },
                    });
                }
            );

            await page.getByRole("navigation", { name: "Основное меню" }).getByRole("link", {
                name: "Проверка льгот",
            }).click();

            await expect(page).toHaveURL(
                /\/benefits$/
            );

            await expect(
                page.locator(".admin-benefits-page")
            ).toBeVisible();

            await expect(
                page.locator(".admin-benefits-container")
            ).toBeVisible();
        }
    );

    test("переходит на страницу поддержки", async ({ page }) => {
        await openDashboard(page);

        await mockSupportNavigation(page);

        await page.getByRole("navigation", { name: "Основное меню" }).getByRole("link", {
            name: "Поддержка",
        }).click();

        await expect(page).toHaveURL(/\/support/);
    });
});

test("Dashboard: счётчик заявлений и переход к удалению аккаунтов", async ({ page }) => {
    await page.route(
        /\/api\/admin\/account-deletion\?limit=50&offset=0$/,
        async route => {
            await route.fulfill({
                status: 200,
                json: {
                    success: true,
                    requests: [],
                    summary: {
                        total: 0,
                        requested: 0,
                        processing: 0,
                        completed: 0,
                        rejected: 0,
                    },
                    limit: 50,
                    offset: 0,
                },
            });
        }
    );

    await openDashboard(page);

    const link = page.locator(".dashboard-page")
        .locator('a[href="/account-deletion"]');

    await expect(link).toContainText("Удаление аккаунтов");
    await expect(link).toContainText(/2/);

    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute(
        "href",
        "/account-deletion"
    );

    await link.click();

    await expect(page).toHaveURL(
        /\/account-deletion$/
    );

    await expect(page.getByRole("heading", {
        name: "Удаление аккаунтов",
    })).toBeVisible();

    await expect(
        page.getByText("Заявлений нет", { exact: true })
    ).toBeVisible();
});


test.beforeEach(async ({ page }) => {
    await page.route(
        "**/api/admin/notifications/unread-count",
        route => route.fulfill({
            status: 200,
            json: {
                success: true,
                unreadCount: 0,
            },
        })
    );
});


test("Dashboard: desktop sidebar and single notification bell", async ({ page }) => {
    await page.setViewportSize({
        width: 1440,
        height: 900,
    });

    await openDashboard(page);

    const nav = page.getByRole("navigation", {
        name: "Основное меню",
    });

    await expect(nav).toBeVisible();

    await expect(
        nav.getByRole("link", { name: "Главная", exact: true })
    ).toHaveAttribute("aria-current", "page");

    await expect(
        page.getByRole("button", { name: "Выйти из аккаунта" })
    ).toBeVisible();

    await expect(
        page.getByRole("link", { name: /Уведомления/ })
    ).toHaveCount(1);

    await expect(
        page.getByRole("button", { name: "Открыть меню" })
    ).toBeHidden();
});

test("Dashboard: mobile sidebar closes with Escape", async ({ page }) => {
    await page.setViewportSize({
        width: 390,
        height: 844,
    });

    await openDashboard(page);

    const menuButton = page.getByRole("button", {
        name: "Открыть меню",
    });

    await menuButton.click();

    await expect(menuButton).toHaveAttribute(
        "aria-expanded", "true"
    );

    await page.keyboard.press("Escape");

    await expect(menuButton).toHaveAttribute(
        "aria-expanded", "false"
    );

    await expect(
        page.getByRole("navigation", {
            name: "Основное меню",
        })
    ).toBeHidden();

    await expect(menuButton).toBeFocused();
});
