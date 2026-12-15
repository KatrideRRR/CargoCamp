import { test, expect } from "./fixtures/safeTest";
import { setAdminAuth, ADMIN_TEST_TOKEN } from "./utils/adminTestAuth";
import {
    mockOrderDetailsNavigation,
    mockExpressOrderDetailsNavigation,
} from "./utils/mockAdminNavigation";
const FRONT_URL = "http://localhost:3001";
const ORDERS_PATH = "/orders";

const regularOrders = [
    {
        id: 101,
        createdAt: "2026-07-01T10:00:00.000Z",
        status: "pending",
        adminDeleted: false,
        creatorHidden: false,
        activeDispute: null,
    },
    {
        id: 202,
        createdAt: "2026-07-02T11:00:00.000Z",
        status: "active",
        adminDeleted: true,
        creatorHidden: false,
        activeDispute: {
            id: 1,
            status: "open",
        },
    },
    {
        id: 303,
        createdAt: "2026-07-03T12:00:00.000Z",
        status: "completed",
        adminDeleted: false,
        creatorHidden: true,
        activeDispute: {
            id: 2,
            status: "in_review",
        },
    },
];

const expressOrders = [
    {
        id: 901,
        type: "taxi",
        fromAddress: "Симферополь, улица Пушкина, 1",
        toAddress: "Симферополь, проспект Кирова, 10",
        totalPrice: 700,
        status: "created",
        creatorId: 10,
        executorId: null,
        createdAt: "2026-07-04T10:00:00.000Z",
    },
    {
        id: 902,
        type: "courier",
        fromAddress: "Алушта",
        toAddress: "Ялта",
        totalPrice: 1200,
        status: "accepted",
        creatorId: 11,
        executorId: 22,
        createdAt: "2026-07-05T10:00:00.000Z",
    },
];


async function setupMocks(page, options = {}) {
    const {
        regularStatus = 200,
        regularBody = regularOrders,
        expressStatus = 200,
        expressBody = expressOrders,
        delayMs = 0,
        onRegularFetch,
        onExpressFetch,
    } = options;

    page.on("pageerror", (error) => {
        console.log("[PAGE ERROR]", error.message);
    });

    page.on("console", (msg) => {
        const text = msg.text();

        if (
            text.includes("Ошибка") ||
            text.includes("error") ||
            text.includes("React")
        ) {
            console.log(`[BROWSER ${msg.type()}]`, text);
        }
    });

    await page.route("**/api/admin/orders", async (route) => {
        onRegularFetch?.({
            url: route.request().url(),
            headers: route.request().headers(),
        });

        if (delayMs > 0) {
            await new Promise((resolve) => setTimeout(resolve, delayMs));
        }

        await route.fulfill({
            status: regularStatus,
            contentType: "application/json",
            body: JSON.stringify(regularBody),
        });
    });

    await page.route("**/api/admin/express-orders", async (route) => {
        onExpressFetch?.({
            url: route.request().url(),
            headers: route.request().headers(),
        });

        if (delayMs > 0) {
            await new Promise((resolve) => setTimeout(resolve, delayMs));
        }

        await route.fulfill({
            status: expressStatus,
            contentType: "application/json",
            body: JSON.stringify(expressBody),
        });
    });
}

async function openOrdersPage(page, options = {}) {
    await setAdminAuth(page);
    await setupMocks(page, options);

    await page.goto(`${FRONT_URL}${ORDERS_PATH}`);
    await page.waitForLoadState("domcontentloaded");

    if (page.url().includes("/login")) {
        await page.screenshot({
            path: "orders-redirected-to-login.png",
            fullPage: true,
        });

        throw new Error("OrdersPage редиректит на /login. Проверь PrivateRoute.");
    }

    if (!(await page.locator(".orders-container").count())) {
        await page.screenshot({
            path: "orders-wrong-route.png",
            fullPage: true,
        });

        throw new Error(
            `OrdersPage не найдена. Текущий URL: ${page.url()}. Проверь ORDERS_PATH в тесте.`
        );
    }

    await expect(page.locator(".orders-container")).toBeVisible({
        timeout: 15000,
    });
}

function regularRows(page) {
    return page.locator(".ao-list .ao-order");
}

test.describe("OrdersPage", () => {
    test("отображает страницу заказов", async ({ page }) => {
        await openOrdersPage(page);

        await expect(page.getByRole("heading", {
            name: "Заказы",
        })).toBeVisible();

        await expect(page.locator(".orders-tabs")).toBeVisible();

        await expect(page.getByRole("button", {
            name: "Обычные",
        })).toHaveClass(/active/);

        await expect(page.getByRole("button", {
            name: "Экспресс", exact: true,
        })).toBeVisible();

        await expect(page.getByPlaceholder("Поиск по ID обычного заказа")).toBeVisible();
    });

    test("запрашивает обычные и express-заказы с authToken", async ({ page }) => {
        let regularRequest = null;
        let expressRequest = null;

        await openOrdersPage(page, {
            onRegularFetch: (data) => {
                regularRequest = data;
            },
            onExpressFetch: (data) => {
                expressRequest = data;
            },
        });

        await expect
            .poll(() => regularRequest, {
                timeout: 10000,
            })
            .toEqual(
                expect.objectContaining({
                    url: expect.stringContaining("/api/admin/orders"),
                    headers: expect.objectContaining({
                        authorization: `Bearer ${ADMIN_TEST_TOKEN}`,
                    }),
                })
            );

        await expect
            .poll(() => expressRequest, {
                timeout: 10000,
            })
            .toEqual(
                expect.objectContaining({
                    url: expect.stringContaining("/api/admin/express-orders"),
                    headers: expect.objectContaining({
                        authorization: `Bearer ${ADMIN_TEST_TOKEN}`,
                    }),
                })
            );
    });

    test("по умолчанию показывает обычные заказы", async ({ page }) => {
        await openOrdersPage(page);

        await expect(page.locator(".ao-list")).toBeVisible();
        await expect(regularRows(page)).toHaveCount(3);

        await expect(regularRows(page).nth(0)).toContainText("101");
        await expect(regularRows(page).nth(0)).toContainText("Ожидает исполнителя");
        await expect(
            regularRows(page).nth(0)
                .locator(".admin-order-visibility-badge")
        ).toHaveCount(0);
        await expect(
            regularRows(page).nth(0)
                .locator(".admin-dispute-badge")
        ).toHaveCount(0);

        await expect(regularRows(page).nth(1)).toContainText("202");
        await expect(regularRows(page).nth(1)).toContainText("В работе");
        await expect(regularRows(page).nth(1)).toContainText("Удалён админом");
        await expect(regularRows(page).nth(1)).toContainText("Спор открыт");

        await expect(regularRows(page).nth(2)).toContainText("303");
        await expect(regularRows(page).nth(2)).toContainText("Завершён");
        await expect(regularRows(page).nth(2)).toContainText("Скрыт пользователем");
    });

    test("ставит правильные классы статусов обычных заказов", async ({ page }) => {
        await openOrdersPage(page);

        await expect(regularRows(page).nth(0).locator(".status-badge")).toHaveClass(/pending/);
        await expect(regularRows(page).nth(1).locator(".status-badge")).toHaveClass(/active/);
        await expect(regularRows(page).nth(2).locator(".status-badge")).toHaveClass(/completed/);
    });

    test("ставит правильные классы видимости и споров", async ({ page }) => {
        await openOrdersPage(page);

        await expect(regularRows(page).nth(0).locator(".admin-order-visibility-badge")).toHaveCount(0);
        await expect(regularRows(page).nth(1).locator(".admin-order-visibility-badge")).toHaveClass(/admin-deleted/);
        await expect(regularRows(page).nth(2).locator(".admin-order-visibility-badge")).toHaveClass(/creator-hidden/);

        await expect(regularRows(page).nth(0).locator(".admin-dispute-badge")).toHaveCount(0);
        await expect(regularRows(page).nth(1).locator(".admin-dispute-badge")).toHaveClass(/open/);
        await expect(regularRows(page).nth(2).locator(".admin-dispute-badge")).toHaveClass(/in_review/);
    });

    test("ищет обычный заказ по ID", async ({ page }) => {
        await openOrdersPage(page);

        await page.getByPlaceholder("Поиск по ID обычного заказа").fill("202");

        await expect(regularRows(page)).toHaveCount(1);
        await expect(regularRows(page).first()).toContainText("202");

        await page.getByPlaceholder("Поиск по ID обычного заказа").fill("999");

        await expect(page.locator(".ao-list")).not.toBeVisible();
        await expect(page.getByText("Нет заказов.")).toBeVisible();
    });

    test("переходит в детали обычного заказа", async ({ page }) => {
        await openOrdersPage(page);

        await mockOrderDetailsNavigation(page, 101);

        await regularRows(page).first().click();

        await expect(page).toHaveURL(/\/orders\/101/);

        await expect(
            page.getByRole("heading", {
                name: "Детали заказа #101",
            })
        ).toBeVisible();
    });

    test("переключается на express-заказы", async ({ page }) => {
        await openOrdersPage(page);

        await page.getByRole("button", {
            name: "Экспресс", exact: true,
        }).click();

        await expect(page.getByRole("button", {
            name: "Экспресс", exact: true,
        })).toHaveClass(/active/);

        await expect(page.getByPlaceholder("Поиск по ID экспресс-заказа")).toBeVisible();

        await expect(regularRows(page)).toHaveCount(2);

        await expect(regularRows(page).nth(0)).toContainText("901");
        await expect(regularRows(page).nth(0)).toContainText("Такси");
        await expect(regularRows(page).nth(0)).toContainText("Симферополь, улица Пушкина, 1");
        await expect(regularRows(page).nth(0)).toContainText("Симферополь, проспект Кирова, 10");
        await expect(regularRows(page).nth(0)).toContainText("700 ₽");
        await expect(regularRows(page).nth(0)).toContainText("Создан");



        await expect(regularRows(page).nth(1)).toContainText("902");
        await expect(regularRows(page).nth(1)).toContainText("Курьер");
        await expect(regularRows(page).nth(1)).toContainText("1200 ₽");
        await expect(regularRows(page).nth(1)).toContainText("Принят");

    });

    test("ставит правильные классы статусов express-заказов", async ({ page }) => {
        await openOrdersPage(page);

        await page.getByRole("button", {
            name: "Экспресс", exact: true,
        }).click();

        await expect(regularRows(page).nth(0).locator(".status-badge")).toHaveClass(/pending/);
        await expect(regularRows(page).nth(1).locator(".status-badge")).toHaveClass(/active/);
    });

    test("ищет express-заказ по ID", async ({ page }) => {
        await openOrdersPage(page);

        await page.getByRole("button", {
            name: "Экспресс", exact: true,
        }).click();

        await page.getByPlaceholder("Поиск по ID экспресс-заказа").fill("902");

        await expect(regularRows(page)).toHaveCount(1);
        await expect(regularRows(page).first()).toContainText("902");
        await expect(regularRows(page).first()).toContainText("Курьер");
    });

    test("переходит в детали express-заказа", async ({ page }) => {
        await openOrdersPage(page);

        await mockExpressOrderDetailsNavigation(page, 901);

        await page.getByRole("button", {
            name: "Экспресс", exact: true,
        }).click();

        await regularRows(page).first().click();

        await expect(page).toHaveURL(
            /\/express-orders\/901/
        );

        await expect(
            page.getByRole("heading", {
                name: "Детали экспресс-заказа #901",
            })
        ).toBeVisible();
    });

    test("показывает empty state, если обычных заказов нет", async ({ page }) => {
        await openOrdersPage(page, {
            regularBody: [],
        });

        await expect(page.locator(".ao-list")).not.toBeVisible();
        await expect(page.getByText("Нет заказов.")).toBeVisible();
    });

    test("показывает empty state, если express-заказов нет", async ({ page }) => {
        await openOrdersPage(page, {
            expressBody: [],
        });

        await page.getByRole("button", {
            name: "Экспресс", exact: true,
        }).click();

        await expect(page.locator(".ao-list")).not.toBeVisible();
        await expect(page.getByText("Нет заказов.")).toBeVisible();
    });

    test("если API вернул не массивы, показывает empty state", async ({ page }) => {
        await openOrdersPage(page, {
            regularBody: { rows: [] },
            expressBody: { rows: [] },
        });

        await expect(page.getByText("Нет заказов.")).toBeVisible();

        await page.getByRole("button", {
            name: "Экспресс", exact: true,
        }).click();

        await expect(page.getByText("Нет заказов.")).toBeVisible();
    });

    test("если загрузка обычных заказов упала, показывает ошибку", async ({ page }) => {
        await openOrdersPage(page, {
            regularStatus: 500,
            regularBody: {
                message: "Ошибка",
            },
        });

        await expect(page.locator(".orders-message.error")).toHaveText(
            "Не удалось загрузить заказы"
        );
    });

    test("если загрузка express-заказов упала, показывает ошибку", async ({ page }) => {
        await openOrdersPage(page, {
            expressStatus: 500,
            expressBody: {
                message: "Ошибка",
            },
        });

        await expect(page.locator(".orders-message.error")).toHaveText(
            "Не удалось загрузить заказы"
        );
    });

    test("показывает loading state", async ({ page }) => {
        await setAdminAuth(page);
        await setupMocks(page, {
            delayMs: 1000,
        });

        await page.goto(`${FRONT_URL}${ORDERS_PATH}`);
        await page.waitForLoadState("domcontentloaded");

        if (page.url().includes("/login")) {
            throw new Error("OrdersPage редиректит на /login");
        }

        await expect(page.locator(".orders-container")).toBeVisible();
        await expect(page.locator(".orders-message")).toHaveText("Загрузка...");
    });

    test("корректно показывает неизвестный express type и пустые поля", async ({ page }) => {
        await openOrdersPage(page, {
            expressBody: [
                {
                    id: 999,
                    type: "delivery",
                    fromAddress: "",
                    toAddress: "",
                    totalPrice: null,
                    status: "in_progress",
                    creatorId: null,
                    executorId: null,
                    createdAt: "2026-07-06T10:00:00.000Z",
                },
            ],
        });

        await page.getByRole("button", {
            name: "Экспресс", exact: true,
        }).click();

        const row = regularRows(page).first();

        await expect(row).toContainText("999");
        await expect(row).toContainText("delivery");
        await expect(row).toContainText("—");
        await expect(row).toContainText("Выполняется");
        await expect(row.locator(".status-badge")).toHaveClass(/active/);
    });

    test("фильтрует обычные заказы по статусу", async ({ page }) => {
        await openOrdersPage(page);

        const filter = page.getByRole("combobox", {
            name: "Фильтр заказов",
        });

        await filter.selectOption("active");

        await expect(regularRows(page)).toHaveCount(1);

        await expect(
            page.getByRole("button", {
                name: "Открыть заказ №202",
                exact: true,
            })
        ).toBeVisible();

        await expect(
            page.getByText("Найдено: 1", {
                exact: true,
            })
        ).toBeVisible();

        await filter.selectOption("all");

        await expect(regularRows(page)).toHaveCount(3);
    });

    test("фильтрует заказы с открытыми спорами", async ({ page }) => {
        await openOrdersPage(page);

        await page.getByRole("combobox", {
            name: "Фильтр заказов",
        }).selectOption("disputes");

        await expect(regularRows(page)).toHaveCount(2);

        await expect(
            page.getByRole("button", {
                name: "Открыть заказ №101",
                exact: true,
            })
        ).toHaveCount(0);

        await expect(
            page.getByRole("button", {
                name: "Открыть заказ №202",
                exact: true,
            })
        ).toBeVisible();

        await expect(
            page.getByRole("button", {
                name: "Открыть заказ №303",
                exact: true,
            })
        ).toBeVisible();
    });

    test("сбрасывает фильтр при смене типа заказов", async ({ page }) => {
        await openOrdersPage(page);

        const filter = page.getByRole("combobox", {
            name: "Фильтр заказов",
        });

        await filter.selectOption("disputes");

        await page.getByRole("button", {
            name: "Экспресс", exact: true,
        }).click();

        await expect(filter).toHaveValue("all");
        await expect(regularRows(page)).toHaveCount(2);

        await expect(
            filter.locator('option[value="disputes"]')
        ).toHaveCount(0);

        await filter.selectOption("accepted");

        await expect(regularRows(page)).toHaveCount(1);

        await expect(
            page.getByRole("button", {
                name: "Открыть экспресс-заказ №902",
                exact: true,
            })
        ).toBeVisible();
    });

    test("открывает экспресс-заказы по прямой ссылке", async ({ page }) => {
        await setAdminAuth(page);
        await setupMocks(page);

        await page.goto(`${FRONT_URL}/orders?type=express`);

        await expect(
            page.getByRole("button", {
                name: "Экспресс", exact: true,
            })
        ).toHaveAttribute("aria-pressed", "true");

        await expect(regularRows(page)).toHaveCount(2);
    });

    test("возвращается из деталей в список экспресс-заказов", async ({ page }) => {
        await openOrdersPage(page);

        await mockExpressOrderDetailsNavigation(page, 901);

        await page.getByRole("button", {
            name: "Экспресс", exact: true,
        }).click();

        await page.getByRole("button", {
            name: "Открыть экспресс-заказ №901",
            exact: true,
        }).click();

        await expect(page).toHaveURL(`${FRONT_URL}/express-orders/901`);

        await page.getByRole("button", {
            name: "К заказам",
            exact: true,
        }).click();

        await expect(page).toHaveURL(`${FRONT_URL}/orders?type=express`);

        await expect(
            page.getByRole("button", {
                name: "Экспресс", exact: true,
            })
        ).toHaveAttribute("aria-pressed", "true");

        await expect(regularRows(page)).toHaveCount(2);
    });

    test("список заказов помещается на мобильном экране", async ({ page }) => {
        await page.setViewportSize({
            width: 390,
            height: 844,
        });

        await openOrdersPage(page);

        await expect(regularRows(page)).toHaveCount(3);

        async function expectNoOverflow() {
            const dimensions = await page.evaluate(() => ({
                viewport: window.innerWidth,
                document: document.documentElement.scrollWidth,
                list: document.querySelector(".ao-list").scrollWidth,
                listWidth: document.querySelector(".ao-list").clientWidth,
            }));

            expect(dimensions.document)
                .toBeLessThanOrEqual(dimensions.viewport + 1);

            expect(dimensions.list)
                .toBeLessThanOrEqual(dimensions.listWidth + 1);
        }

        await expectNoOverflow();

        await page.getByRole("button", {
            name: "Экспресс", exact: true,
        }).click();

        await expect(regularRows(page)).toHaveCount(2);

        await expectNoOverflow();
    });
});
