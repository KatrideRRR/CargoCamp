import { test, expect } from "./fixtures/safeTest";

import {
    setAdminAuth,
    ADMIN_TEST_TOKEN,
} from "./utils/adminTestAuth";

import {
    mockOrderDetailsNavigation,
    mockExpressOrderDetailsNavigation,
    mockCreateOrderNavigation,
} from "./utils/mockAdminNavigation";

const PATH = "/users/123/orders";

const USER = {
    id: 123,
    username: "Тестовый пользователь",
};

const ORDERS = [
    {
        id: 101,
        creatorId: 123,
        executorId: null,
        status: "pending",
        createdAt: "2026-07-01T10:00:00Z",
        subcategory: { name: "Перевозка мебели" },
    },
    {
        id: 202,
        creatorId: 123,
        executorId: 20,
        status: "active",
        adminDeleted: true,
        activeDispute: { id: 1, status: "open" },
        createdAt: "2026-07-02T10:00:00Z",
    },
    {
        id: 303,
        creatorId: 20,
        executorId: 123,
        status: "completed",
        creatorHidden: true,
        createdAt: "2026-07-03T10:00:00Z",
    },
    {
        id: 404,
        creatorId: 123,
        status: "pending_payment",
        createdAt: "2026-07-04T10:00:00Z",
    },
];

const EXPRESS = [
    {
        id: 901,
        type: "taxi",
        creatorId: 123,
        executorId: 20,
        status: "completed",
        createdAt: "2026-07-05T10:00:00Z",
    },
    {
        id: 902,
        type: "courier",
        creatorId: 20,
        executorId: 123,
        status: "accepted",
        createdAt: "2026-07-06T10:00:00Z",
    },
];

async function setup(page, options = {}) {
    await setAdminAuth(page);

    const requests = [];

    await page.route(
        "**/api/admin/users/123/orders",
        async route => {
            if (route.request().method() !== "GET") {
                return route.fallback();
            }

            requests.push({
                method: route.request().method(),
                authorization:
                    route.request().headers().authorization,
            });

            if (options.delay) {
                await new Promise(resolve =>
                    setTimeout(resolve, options.delay)
                );
            }

            await route.fulfill({
                status: options.status ?? 200,
                json: options.body ?? {
                    user: USER,
                    orders: ORDERS,
                    expressOrders: EXPRESS,
                },
            });
        }
    );

    await page.goto(PATH);

    await expect(
        page.getByRole("heading", {
            name: "Заказы пользователя",
            exact: true,
        })
    ).toBeVisible();

    return requests;
}

function cards(page) {
    return page.locator(".aua-order");
}

function card(page, type, id) {
    return cards(page).filter({
        has: page.getByText(`${type} · №${id}`, {
            exact: true,
        }),
    });
}

test("отображает пользователя и его ID", async ({ page }) => {
    await setup(page);

    await expect(
        page.getByText("Тестовый пользователь · ID 123")
    ).toBeVisible();
});

test("запрашивает историю с административным токеном", async ({ page }) => {
    const requests = await setup(page);

    await expect(cards(page)).toHaveCount(6);

    expect(requests.length).toBeGreaterThan(0);

    for (const request of requests) {
        expect(request).toEqual({
            method: "GET",
            authorization: `Bearer ${ADMIN_TEST_TOKEN}`,
        });
    }
});

test("объединяет обычные и экспресс-заказы", async ({ page }) => {
    await setup(page);

    await expect(cards(page)).toHaveCount(6);

    await expect(
        page.getByText("Найдено: 6 из 6")
    ).toBeVisible();

    await expect(card(page, "Экспресс", 901))
        .toContainText("Такси");

    await expect(card(page, "Экспресс", 902))
        .toContainText("Курьер");

    await expect(card(page, "Обычный", 101))
        .toContainText("Перевозка мебели");
});

test("сортирует заказы от новых к старым", async ({ page }) => {
    await setup(page);

    await expect(cards(page)).toHaveCount(6);

    const expected = [
        "Экспресс · №902",
        "Экспресс · №901",
        "Обычный · №404",
        "Обычный · №303",
        "Обычный · №202",
        "Обычный · №101",
    ];

    for (let i = 0; i < expected.length; i++) {
        await expect(cards(page).nth(i))
            .toContainText(expected[i]);
    }
});

test("отображает статусы на русском", async ({ page }) => {
    await setup(page);

    for (const [type, id, label] of [
        ["Обычный", 101, "Ожидает исполнителя"],
        ["Обычный", 202, "В работе"],
        ["Обычный", 303, "Завершён"],
        ["Обычный", 404, "Ожидает оплаты"],
        ["Экспресс", 901, "Завершён"],
        ["Экспресс", 902, "Принят"],
    ]) {
        await expect(card(page, type, id))
            .toContainText(label);
    }
});

test("отображает роли пользователя в заказах", async ({ page }) => {
    await setup(page);

    await expect(card(page, "Обычный", 101))
        .toContainText("Заказчик");

    await expect(card(page, "Обычный", 303))
        .toContainText("Исполнитель");

    await expect(card(page, "Экспресс", 902))
        .toContainText("Исполнитель");
});

test("отображает скрытие и открытые споры", async ({ page }) => {
    await setup(page);

    await expect(card(page, "Обычный", 202))
        .toContainText("Удалён админом");

    await expect(card(page, "Обычный", 202))
        .toContainText("Спор открыт");

    await expect(card(page, "Обычный", 303))
        .toContainText("Скрыт пользователем");

    await expect(card(page, "Обычный", 101))
        .not.toContainText("Удалён админом");
});

test("ищет заказы по ID", async ({ page }) => {
    await setup(page);

    await page.getByRole("searchbox", {
        name: "Поиск по ID заказа",
    }).fill("202");

    await expect(cards(page)).toHaveCount(1);

    await expect(card(page, "Обычный", 202))
        .toBeVisible();
});

test("очистка поиска восстанавливает список", async ({ page }) => {
    await setup(page);

    const search = page.getByRole("searchbox", {
        name: "Поиск по ID заказа",
    });

    await search.fill("902");

    await expect(cards(page)).toHaveCount(1);

    await search.fill("");

    await expect(cards(page)).toHaveCount(6);
});

test("показывает отсутствие результатов поиска", async ({ page }) => {
    await setup(page);

    await page.getByRole("searchbox").fill("99999");

    await expect(cards(page)).toHaveCount(0);

    await expect(
        page.getByText("Нет заказов", { exact: true })
    ).toBeVisible();
});

test("фильтрует обычные и экспресс-заказы", async ({ page }) => {
    await setup(page);

    const filter = page.getByRole("combobox", {
        name: "Тип заказа",
    });

    await filter.selectOption("regular");
    await expect(cards(page)).toHaveCount(4);

    await filter.selectOption("express");
    await expect(cards(page)).toHaveCount(2);

    await filter.selectOption("all");
    await expect(cards(page)).toHaveCount(6);
});

test("фильтрует по статусу", async ({ page }) => {
    await setup(page);

    await page.getByRole("combobox", {
        name: "Статус заказа",
    }).selectOption("completed");

    await expect(cards(page)).toHaveCount(2);

    await expect(card(page, "Обычный", 303))
        .toBeVisible();

    await expect(card(page, "Экспресс", 901))
        .toBeVisible();
});

test("совмещает фильтры и поиск", async ({ page }) => {
    await setup(page);

    await page.getByRole("combobox", {
        name: "Тип заказа",
    }).selectOption("express");

    await page.getByRole("combobox", {
        name: "Статус заказа",
    }).selectOption("completed");

    await expect(cards(page)).toHaveCount(1);

    await page.getByRole("searchbox").fill("902");

    await expect(cards(page)).toHaveCount(0);

    await page.getByRole("searchbox").fill("901");

    await expect(card(page, "Экспресс", 901))
        .toBeVisible();
});

test("открывает обычный заказ", async ({ page }) => {
    await setup(page);
    await mockOrderDetailsNavigation(page, 202);

    await card(page, "Обычный", 202).click();

    await expect(page).toHaveURL(
        "http://localhost:3001/orders/202"
    );

    await expect(page.getByRole("heading", {
        name: "Детали заказа #202",
    })).toBeVisible();
});

test("открывает экспресс-заказ", async ({ page }) => {
    await setup(page);
    await mockExpressOrderDetailsNavigation(page, 902);

    await card(page, "Экспресс", 902).click();

    await expect(page).toHaveURL(
        "http://localhost:3001/express-orders/902"
    );

    await expect(page.getByRole("heading", {
        name: "Детали экспресс-заказа #902",
    })).toBeVisible();
});

test("открывает создание заказа пользователя", async ({ page }) => {
    await setup(page);
    await mockCreateOrderNavigation(page);

    await page.getByRole("button", {
        name: "Создать заказ",
        exact: true,
    }).click();

    await expect(page).toHaveURL(
        "http://localhost:3001/create-order/123"
    );

    await expect(
        page.locator(".admin-create-page")
    ).toBeVisible();
});

test("показывает пустую историю", async ({ page }) => {
    await setup(page, {
        body: {
            user: USER,
            orders: [],
            expressOrders: [],
        },
    });

    await expect(
        page.getByText("Нет заказов", { exact: true })
    ).toBeVisible();

    await expect(cards(page)).toHaveCount(0);
});

test("отличает поврежденный ответ от пустой истории", async ({ page }) => {
    await setup(page, {
        body: { user: USER },
    });

    await expect(page.locator(".aua-page").getByRole("alert"))
        .toHaveText("Не удалось загрузить заказы");

    await expect(
        page.getByText("Нет заказов", { exact: true })
    ).toHaveCount(0);
});

test("отображает ошибку API", async ({ page }) => {
    await setup(page, {
        status: 500,
        body: { message: "Test error" },
    });

    await expect(page.locator(".aua-page").getByRole("alert"))
        .toHaveText("Не удалось загрузить заказы");
});

test("отображает состояние загрузки", async ({ page }) => {
    await setup(page, { delay: 1500 });

    await expect(page.locator(".aua-page").getByRole("status"))
        .toHaveText("Загрузка...");

    await expect(cards(page)).toHaveCount(6);
});

test("не теряет заказ с неизвестным статусом", async ({ page }) => {
    await setup(page, {
        body: {
            user: USER,
            orders: [{
                id: 505,
                creatorId: 123,
                status: "custom_status",
            }],
            expressOrders: [],
        },
    });

    await expect(card(page, "Обычный", 505))
        .toContainText("custom_status");
});

test("история помещается на мобильном экране", async ({ page }) => {
    await page.setViewportSize({
        width: 390,
        height: 844,
    });

    await setup(page);

    await expect(cards(page)).toHaveCount(6);

    const width = await page.evaluate(() => ({
        actual: document.documentElement.scrollWidth,
        viewport: window.innerWidth,
    }));

    expect(width.actual)
        .toBeLessThanOrEqual(width.viewport + 1);
});
