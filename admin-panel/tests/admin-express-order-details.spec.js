import { test, expect } from "./fixtures/safeTest";
import { setAdminAuth } from "./utils/adminTestAuth";
import {
    mockOrdersNavigation,
} from "./utils/mockAdminNavigation";
const FRONT_URL = "http://localhost:3001";

// Если route в App.js другой — поменяй только это:
const DETAILS_PATH = "/express-orders/201";

const expressOrder = {
    id: 201,
    type: "taxi",
    status: "accepted",
    createdAt: "2026-07-01T10:00:00.000Z",

    creatorId: 10,
    executorId: 20,

    subcategory: "Перевозка пассажиров",
    totalPrice: 700,
    paymentType: "cash",
    dealStatus: "active",

    basePrice: 150,
    pricePerKm: 20,
    distanceKm: 5.4,
    estimatedTimeMin: 15,

    fromAddress: "Симферополь, улица Пушкина, 1",
    fromLat: 44.9521,
    fromLng: 34.1024,

    toAddress: "Симферополь, проспект Кирова, 10",
    toLat: 44.9489,
    toLng: 34.0987,

    description: "Тестовая поездка",

    arrivedAt: "2026-07-01T10:10:00.000Z",
    startedAt: "2026-07-01T10:15:00.000Z",
    completedAt: null,
};

const logsRows = [
    {
        id: 1,
        ts: "2026-07-01T10:00:00.000Z",
        actionType: "express_order_create",
        actorRole: "admin",
        actorUserId: 1,
        success: true,
        severity: "info",
        reason: "",
        meta: {
            source: "admin-panel",
        },
    },
    {
        id: 2,
        ts: "2026-07-01T10:05:00.000Z",
        actionType: "express_order_accept",
        actorRole: "executor",
        actorUserId: 20,
        success: false,
        severity: "warning",
        reason: "Тестовая ошибка",
        meta: {
            status: "accepted",
        },
    },
];


async function setupMocks(page, options = {}) {
    const {
        orderStatus = 200,
        orderBody = expressOrder,
        logsStatus = 200,
        logsBody = {
            rows: logsRows,
        },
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

    await page.route(
        "**/api/admin/disputes**",
        async (route) => {
            if (route.request().method() !== "GET") {
                await route.fallback();
                return;
            }

            await route.fulfill({
                status: 200,
                json: {
                    disputes: [],
                },
            });
        }
    );

    await page.route("**/api/admin/express-orders/201", async (route) => {
        await route.fulfill({
            status: orderStatus,
            contentType: "application/json",
            body: JSON.stringify(orderBody),
        });
    });

    await page.route("**/api/admin/express-orders/201/logs", async (route) => {
        await route.fulfill({
            status: logsStatus,
            contentType: "application/json",
            body: JSON.stringify(logsBody),
        });
    });
}

async function openDetailsPage(page, options = {}) {
    await setAdminAuth(page);
    await setupMocks(page, options);

    await page.goto(`${FRONT_URL}${DETAILS_PATH}`);
    await page.waitForLoadState("domcontentloaded");

    if (page.url().includes("/login")) {
        await page.screenshot({
            path: "admin-express-details-redirected-to-login.png",
            fullPage: true,
        });

        throw new Error("AdminExpressOrderDetailsPage редиректит на /login. Проверь PrivateRoute.");
    }

    if (!(await page.locator(".express-details-container").count())) {
        await page.screenshot({
            path: "admin-express-details-wrong-route.png",
            fullPage: true,
        });

        throw new Error(
            `AdminExpressOrderDetailsPage не найдена. Текущий URL: ${page.url()}. Проверь DETAILS_PATH в тесте.`
        );
    }

    await expect(page.locator(".express-details-container")).toBeVisible({
        timeout: 15000,
    });
}

test.describe("AdminExpressOrderDetailsPage", () => {
    test("отображает детали express-заказа", async ({ page }) => {
        await openDetailsPage(page);

        await expect(page.getByRole("heading", {
            name: "Детали экспресс-заказа #201",
        })).toBeVisible();

        await expect(page.getByRole("heading", {
            name: "Участники",
        })).toBeVisible();

        await expect(page.locator(".ad-data-layout").first()).toContainText("Такси");
        await expect(page.locator(".ad-data-layout").first()).toContainText("Такси");

        await expect(page.locator(".ad-data-layout").first()).toContainText("Принят исполнителем");
        await expect(page.locator(".status-badge")).toHaveText("Принят исполнителем");
        await expect(page.locator(".status-badge")).toHaveClass(/active/);

        await expect(page.locator(".ad-data-layout").first()).toContainText("Заказчик");
        await expect(page.locator(".ad-data-layout").first()).toContainText("10");

        await expect(page.locator(".ad-data-layout").first()).toContainText("Исполнитель");
        await expect(page.locator(".ad-data-layout").first()).toContainText("20");

        await expect(page.locator(".ad-data-layout").first()).toContainText("Перевозка пассажиров");
        await expect(page.locator(".ad-data-layout").first()).toContainText("700 ₽");
        await expect(page.locator(".ad-data-layout").first()).toContainText("Наличными");
        await expect(page.locator(".ad-data-layout").first()).toContainText("active");
    });

    test("отображает маршрут и координаты", async ({ page }) => {
        await openDetailsPage(page);

        await page.getByText(
            "Координаты маршрута",
            { exact: true }
        ).click();


        await expect(page.locator(".ad-route")).toBeVisible();

        await expect(page.locator(".ad-route")).toContainText("A");
        await expect(page.locator(".ad-route")).toContainText("Симферополь, улица Пушкина, 1");

        await expect(page.locator(".ad-route")).toContainText("B");
        await expect(page.locator(".ad-route")).toContainText("Симферополь, проспект Кирова, 10");

        await expect(page.locator(".ad-data-layout").first()).toContainText("Координаты точки A");
        await expect(page.locator(".ad-data-layout").first()).toContainText("44.9521, 34.1024");

        await expect(page.locator(".ad-data-layout").first()).toContainText("Координаты точки B");
        await expect(page.locator(".ad-data-layout").first()).toContainText("44.9489, 34.0987");
    });

    test("отображает цены, расстояние и время", async ({ page }) => {
        await openDetailsPage(page);

        const mainCard = page.locator(".ad-data-layout").first();

        await expect(mainCard).toContainText("Базовая цена");
        await expect(mainCard).toContainText("150 ₽");

        await expect(mainCard).toContainText("Цена за км");
        await expect(mainCard).toContainText("20 ₽");

        await expect(mainCard).toContainText("Расстояние");
        await expect(mainCard).toContainText("5.4 км");

        await expect(mainCard).toContainText("Оценка времени");
        await expect(mainCard).toContainText("15 мин");
    });

    test("отображает courier и guarantee labels", async ({ page }) => {
        await openDetailsPage(page, {
            orderBody: {
                ...expressOrder,
                type: "courier",
                paymentType: "guarantee",
                status: "completed",
            },
        });

        const mainCard = page.locator(".ad-data-layout").first();

        await expect(mainCard).toContainText("Курьер");
        await expect(mainCard).toContainText("Гарантия");

        await expect(page.locator(".status-badge")).toHaveText("Завершён");
        await expect(page.locator(".status-badge")).toHaveClass(/completed/);
    });

    test("для cancelled показывает cancelled class", async ({ page }) => {
        await openDetailsPage(page, {
            orderBody: {
                ...expressOrder,
                status: "cancelled",
            },
        });

        await expect(page.locator(".status-badge")).toHaveText("Отменён");
        await expect(page.locator(".status-badge")).toHaveClass(/cancelled/);
    });

    test("показывает прочерки для пустых значений", async ({ page }) => {
        await openDetailsPage(page, {
            orderBody: {
                id: 201,
                type: null,
                status: null,
                createdAt: null,
                creatorId: null,
                executorId: null,
                subcategory: null,
                totalPrice: null,
                paymentType: null,
                dealStatus: null,
                basePrice: null,
                pricePerKm: null,
                distanceKm: null,
                estimatedTimeMin: null,
                fromAddress: "",
                fromLat: null,
                fromLng: null,
                toAddress: "",
                toLat: null,
                toLng: null,
                description: "",
                arrivedAt: null,
                startedAt: null,
                completedAt: null,
            },
            logsBody: {
                rows: [],
            },
        });

        const mainCard = page.locator(".ad-data-layout").first();

        await expect(mainCard).toContainText("—");
        await expect(page.locator(".ad-route")).toContainText("—");
    });

    test("отображает историю действий", async ({ page }) => {
        await openDetailsPage(page);
        await page.getByRole("navigation", {
            name: "Разделы заказа",
        }).getByRole("button", {
            name: "Логи", exact: true,
        }).click();

        await expect(page.getByRole("heading", {
            name: "История действий",
        })).toBeVisible();

        await expect(page.locator(".aod-readable-list")).toBeVisible();
        await expect(page.locator(".aod-readable-event")).toHaveCount(2);

        const firstLog = page.locator(".aod-readable-event").first();

        await expect(firstLog).toContainText("Экспресс-заказ создан");
        await expect(firstLog).toContainText("Администратор");
        await expect(firstLog).toContainText("OK");
        await expect(firstLog.locator(".log-status")).toHaveClass(/ok/);

        const secondLog = page.locator(".aod-readable-event").nth(1);

        await expect(secondLog).toContainText("Исполнитель принял заказ");
        await expect(secondLog).toContainText("Исполнитель");
        await expect(secondLog).toContainText("Ошибка");
        await expect(secondLog.locator(".log-status")).toHaveClass(/fail/);
        await expect(secondLog).toContainText("Причина: Тестовая ошибка");
    });

    test("отображает meta в details", async ({ page }) => {
        await openDetailsPage(page);
        await page.getByRole("navigation", {
            name: "Разделы заказа",
        }).getByRole("button", {
            name: "Логи", exact: true,
        }).click();


        const journal = page.locator(
            ".aod-technical-journal"
        );

        await expect(journal).toBeVisible();

        await journal.locator("summary").click();

        const firstLog = journal.locator(
            ".aod-technical-entry"
        ).first();

        await expect(firstLog.locator("pre"))
            .toContainText("source");

        await expect(firstLog.locator("pre"))
            .toContainText("actionType");
    });

    test("если логов нет, показывает пустое состояние", async ({ page }) => {
        await openDetailsPage(page, {
            logsBody: {
                rows: [],
            },
        });
        await page.getByRole("navigation", {
            name: "Разделы заказа",
        }).getByRole("button", {
            name: "Логи", exact: true,
        }).click();

        await expect(page.locator(".aod-readable-event")).toHaveCount(0);
        await expect(page.getByText("Логов пока нет")).toBeVisible();
    });

    test("если загрузка заказа упала, показывает ошибку", async ({ page }) => {
        await openDetailsPage(page, {
            orderStatus: 500,
            orderBody: {
                message: "Express-заказ не найден",
            },
        });

        await expect(page.getByRole("heading", {
            name: "Детали экспресс-заказа",
        })).toBeVisible();

        await expect(page.locator(".page-message.error")).toHaveText(
            "Express-заказ не найден"
        );
    });

    test("если загрузка логов упала, показывает ошибку логов", async ({ page }) => {
        await openDetailsPage(page, {
            logsStatus: 500,
            logsBody: {
                message: "Логи недоступны",
            },
        });
        await page.getByRole("navigation", {
            name: "Разделы заказа",
        }).getByRole("button", {
            name: "Логи", exact: true,
        }).click();

        await expect(page.getByRole("heading", {
            name: "Детали экспресс-заказа #201",
        })).toBeVisible();

        await expect(page.locator(".page-message.error")).toHaveText("Логи недоступны");
    });

    test("без токена перенаправляет на вход", async ({ page }) => {
        await page.addInitScript(() => {
            localStorage.clear();
        });

        await setupMocks(page);

        // Настоящий backend не используется.
        await page.route(
            "**/api/admin/session/refresh",
            async (route) => {
                await route.fulfill({
                    status: 401,
                    json: {
                        message: "Сессия отсутствует",
                    },
                });
            }
        );

        await page.goto(`${FRONT_URL}${DETAILS_PATH}`);

        await expect(page).toHaveURL(
            /\/login\?reason=expired/
        );

        await expect(
            page.getByRole("heading", {
                name: "Вход для администратора",
            })
        ).toBeVisible();
    });

    test("кнопка Назад ведёт к /orders", async ({ page }) => {
        await openDetailsPage(page);

        await mockOrdersNavigation(page);

        await page.getByRole("button", {
            name: "К заказам", exact: true,
        }).click();

        await expect(page).toHaveURL(/\/orders/);
        await expect(
            page.locator(".orders-container")
        ).toBeVisible();
    });

    test("скрывает экспресс-заказ без исполнителя", async ({ page }) => {
        let deleteCalled = false;

        const hiddenOrder = {
            ...expressOrder,
            status: "created",
            executorId: null,
            adminDeleted: true,
        };

        await openDetailsPage(page, {
            orderBody: {
                ...expressOrder,
                status: "created",
                executorId: null,
            },
        });

        // Настраиваем ответ только для DELETE.
        await page.route(
            "**/api/admin/express-orders/201",
            async (route) => {
                if (route.request().method() !== "DELETE") {
                    await route.fallback();
                    return;
                }

                deleteCalled = true;

                await route.fulfill({
                    status: 200,
                    json: {
                        order: hiddenOrder,
                    },
                });
            }
        );

        const dialogMessages = [];

        page.on("dialog", async (dialog) => {
            dialogMessages.push(dialog.message());
            await dialog.accept();
        });

        await page.getByRole("button", {
            name: "Скрыть заказ",
        }).click();

        await expect.poll(
            () => deleteCalled
        ).toBe(true);

        await expect.poll(
            () => dialogMessages
        ).toEqual([
            "Скрыть экспресс-заказ?",
            "Экспресс-заказ скрыт",
        ]);

        await expect(
            page.getByRole("button", {
                name: "Восстановить",
            })
        ).toBeVisible();
    });
});