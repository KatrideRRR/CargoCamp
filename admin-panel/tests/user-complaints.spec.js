import { test, expect } from "./fixtures/safeTest";

import {
    setAdminAuth,
    ADMIN_TEST_TOKEN,
} from "./utils/adminTestAuth";

import {
    mockOrderDetailsNavigation,
    mockExpressOrderDetailsNavigation,
    mockUsersNavigation,
} from "./utils/mockAdminNavigation";

const PATH = "/users/123/complaints";

const USER = {
    id: 123,
    username: "Тестовый пользователь",
    rating: "4.1",
};

const REVIEWS = [
    {
        id: 1,
        orderId: 101,
        orderType: "regular",
        fromUserId: 20,
        rating: 5,
        text: "Отличная работа",
        createdAt: "2026-07-02T10:00:00Z",
    },
    {
        id: 2,
        orderId: 901,
        orderType: "express",
        fromUserId: 30,
        rating: 3,
        text: "Доставка задержалась",
        createdAt: "2026-07-01T10:00:00Z",
    },
];

async function setup(page, options = {}) {
    await setAdminAuth(page);

    const requests = [];

    await page.route(
        "**/api/admin/users/123/reviews",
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
                    success: true,
                    user: USER,
                    reviews: REVIEWS,
                },
            });
        }
    );

    await page.goto(PATH);

    await expect(page.getByRole("heading", {
        name: "Отзывы",
        exact: true,
    })).toBeVisible();

    return requests;
}

function reviews(page) {
    return page.locator("article.aua-card");
}

test("отображает пользователя и рейтинг", async ({ page }) => {
    await setup(page);

    await expect(page.getByRole("heading", {
        name: "Тестовый пользователь",
    })).toBeVisible();

    await expect(page.getByText("ID: 123", {
        exact: true,
    })).toBeVisible();

    await expect(page.locator(".aua-rating"))
        .toHaveText("4.1");

    await expect(page.getByText("Всего отзывов: 2"))
        .toBeVisible();
});

test("запрашивает реальные отзывы с административным токеном", async ({ page }) => {
    const requests = await setup(page);

    await expect(reviews(page)).toHaveCount(2);

    expect(requests.length).toBeGreaterThan(0);

    for (const request of requests) {
        expect(request).toEqual({
            method: "GET",
            authorization: `Bearer ${ADMIN_TEST_TOKEN}`,
        });
    }
});

test("отображает отзывы обычных и экспресс-заказов", async ({ page }) => {
    await setup(page);

    await expect(reviews(page)).toHaveCount(2);

    const first = reviews(page).nth(0);
    const second = reviews(page).nth(1);

    await expect(first).toContainText("Заказ №101");
    await expect(first).toContainText("Отличная работа");
    await expect(first).toContainText("5/5");

    await expect(second).toContainText("Экспресс-заказ №901");
    await expect(second).toContainText("Доставка задержалась");
    await expect(second).toContainText("3/5");

    await expect(first.locator(".aua-stars"))
        .toHaveAttribute("aria-label", "Оценка 5 из 5");

    await expect(second.locator(".aua-stars"))
        .toHaveAttribute("aria-label", "Оценка 3 из 5");
});

test("отображает авторов отзывов", async ({ page }) => {
    await setup(page);

    await expect(reviews(page).nth(0).getByRole("button", {
        name: "Автор отзыва · ID 20",
    })).toBeVisible();

    await expect(reviews(page).nth(1).getByRole("button", {
        name: "Автор отзыва · ID 30",
    })).toBeVisible();
});

test("переходит в профиль автора", async ({ page }) => {
    await setup(page);
    await mockUsersNavigation(page);

    for (const userId of [20, 123]) {
        await page.route(
            `**/api/admin/users/${userId}/profile-summary`,
            async route => {
                if (route.request().method() !== "GET") {
                    return route.fallback();
                }

                await route.fulfill({
                    status: 200,
                    json: {
                        success: true,
                        completedOrders: 0,
                        totalOrders: 0,
                        completedRegular: 0,
                        completedExpress: 0,
                        regularTotal: 0,
                        expressTotal: 0,
                        reviewsCount: 0,
                    },
                });
            }
        );
    }


    await page.getByRole("button", {
        name: "Автор отзыва · ID 20",
    }).click();

    await expect(page).toHaveURL(
        "http://localhost:3001/users?id=20"
    );
});

test("возвращается в профиль пользователя", async ({ page }) => {
    await setup(page);
    await mockUsersNavigation(page);

    for (const userId of [20, 123]) {
        await page.route(
            `**/api/admin/users/${userId}/profile-summary`,
            async route => {
                if (route.request().method() !== "GET") {
                    return route.fallback();
                }

                await route.fulfill({
                    status: 200,
                    json: {
                        success: true,
                        completedOrders: 0,
                        totalOrders: 0,
                        completedRegular: 0,
                        completedExpress: 0,
                        regularTotal: 0,
                        expressTotal: 0,
                        reviewsCount: 0,
                    },
                });
            }
        );
    }


    await page.getByRole("button", {
        name: "К пользователю",
        exact: true,
    }).click();

    await expect(page).toHaveURL(
        "http://localhost:3001/users?id=123"
    );
});

test("открывает обычный заказ из отзыва", async ({ page }) => {
    await setup(page);
    await mockOrderDetailsNavigation(page, 101);

    await reviews(page).nth(0).getByRole("button", {
        name: "Открыть заказ",
    }).click();

    await expect(page).toHaveURL(
        "http://localhost:3001/orders/101"
    );

    await expect(page.getByRole("heading", {
        name: "Детали заказа #101",
    })).toBeVisible();
});

test("открывает экспресс-заказ из отзыва", async ({ page }) => {
    await setup(page);
    await mockExpressOrderDetailsNavigation(page, 901);

    await reviews(page).nth(1).getByRole("button", {
        name: "Открыть заказ",
    }).click();

    await expect(page).toHaveURL(
        "http://localhost:3001/express-orders/901"
    );

    await expect(page.getByRole("heading", {
        name: "Детали экспресс-заказа #901",
    })).toBeVisible();
});

test("показывает отсутствие имени и рейтинга", async ({ page }) => {
    await setup(page, {
        body: {
            user: {
                id: 123,
                username: "",
                rating: null,
            },
            reviews: [],
        },
    });

    await expect(page.getByRole("heading", {
        name: "Пользователь",
        exact: true,
    })).toBeVisible();

    await expect(page.locator(".aua-rating"))
        .toHaveText("—");
});

test("показывает отсутствие отзывов", async ({ page }) => {
    await setup(page, {
        body: {
            user: USER,
            reviews: [],
        },
    });

    await expect(page.getByText("Пока нет отзывов"))
        .toBeVisible();

    await expect(page.getByText("Всего отзывов: 0"))
        .toBeVisible();

    await expect(reviews(page)).toHaveCount(0);
});

test("поврежденный ответ не считается отсутствием отзывов", async ({ page }) => {
    await setup(page, {
        body: { user: USER },
    });

    await expect(page.locator(".aua-page").getByRole("alert"))
        .toHaveText("Не удалось загрузить отзывы");

    await expect(page.getByText("Пока нет отзывов"))
        .toHaveCount(0);
});

test("отображает отзыв без текста и даты", async ({ page }) => {
    await setup(page, {
        body: {
            user: USER,
            reviews: [{
                ...REVIEWS[0],
                text: "",
                createdAt: null,
            }],
        },
    });

    await expect(reviews(page)).toHaveCount(1);

    await expect(reviews(page).first())
        .toContainText("Без комментария");

    await expect(reviews(page).first())
        .toContainText("—");
});

test("отображает ошибку API", async ({ page }) => {
    await setup(page, {
        status: 500,
        body: { message: "Test error" },
    });

    await expect(page.locator(".aua-page").getByRole("alert"))
        .toHaveText("Не удалось загрузить отзывы");
});

test("отображает загрузку отзывов", async ({ page }) => {
    await setup(page, { delay: 1500 });

    await expect(page.locator(".aua-page").getByRole("status"))
        .toHaveText("Загрузка...");

    await expect(reviews(page)).toHaveCount(2);
});

test("отзывы помещаются на мобильном экране", async ({ page }) => {
    await page.setViewportSize({
        width: 390,
        height: 844,
    });

    await setup(page);

    await expect(reviews(page)).toHaveCount(2);

    const width = await page.evaluate(() => ({
        actual: document.documentElement.scrollWidth,
        viewport: window.innerWidth,
    }));

    expect(width.actual)
        .toBeLessThanOrEqual(width.viewport + 1);
});
