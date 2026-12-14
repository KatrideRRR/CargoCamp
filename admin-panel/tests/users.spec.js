import { test, expect } from "./fixtures/safeTest";
import { setAdminAuth, ADMIN_TEST_TOKEN } from "./utils/adminTestAuth";

const users = [
    {
        id: 1,
        username: "Тестовый пользователь",
        phone: "+70000000001",
        createdAt: "2026-07-01T10:00:00.000Z",
        rating: 4.1,
        userStatus: "unverified",
        role: "user",
    },
    {
        id: 2,
        username: "Иван",
        phone: "+79990001122",
        createdAt: "2026-07-02T10:00:00.000Z",
        rating: 5,
        userStatus: "pensioner",
        role: "user",
    },
    {
        id: 3,
        username: "Бан Пользователь",
        phone: "+70000000000",
        createdAt: "2026-07-03T10:00:00.000Z",
        rating: null,
        userStatus: "verified",
        role: "banned",
    },
];



const summaries = {
    1: {
        completedOrders: 15,
        totalOrders: 20,
        reviewsCount: 9,
    },
    2: {
        completedOrders: 2,
        totalOrders: 3,
        reviewsCount: 0,
    },
    3: {
        completedOrders: 0,
        totalOrders: 0,
        reviewsCount: 0,
    },
};

function rows(page) {
    return page.locator(".up-user-row");
}

function detail(page) {
    return page.locator(".up-detail-panel");
}

function stat(page, label) {
    return detail(page).locator(".up-stats > div").filter({
        has: page.getByText(label, { exact: true }),
    }).locator("strong");
}

async function setupMocks(page, options = {}) {
    const state = {
        usersRequests: [],
        summaryRequests: [],
        actions: [],
    };

    await page.route("**/api/admin/users", async route => {
        if (route.request().method() !== "GET") {
            return route.fallback();
        }

        state.usersRequests.push(
            route.request().headers()
        );

        await route.fulfill({
            status: options.usersStatus || 200,
            json: options.usersBody || users,
        });
    });

    await page.route(
        "**/api/admin/pep/enrollments",
        route => route.fulfill({
            json: {
                success: true,
                enrollments: [],
            },
        })
    );

    await page.route(
        "**/api/admin/users/*/profile-summary",
        async route => {
            if (route.request().method() !== "GET") {
                return route.fallback();
            }

            const path = new URL(
                route.request().url()
            ).pathname;

            const id = Number(path.split("/").at(-2));

            state.summaryRequests.push({
                id,
                authorization:
                    route.request().headers().authorization,
            });

            await route.fulfill({
                status: options.summaryStatus || 200,
                json: {
                    success: true,
                    ...summaries[id],
                },
            });
        }
    );

    for (const action of ["block", "unblock"]) {
        await page.route(
            `**/api/admin/users/*/${action}`,
            async route => {
                if (route.request().method() !== "PUT") {
                    return route.fallback();
                }

                const path = new URL(
                    route.request().url()
                ).pathname;

                state.actions.push({
                    action,
                    id: Number(path.split("/").at(-2)),
                    method: route.request().method(),
                    body: route.request().postDataJSON(),
                    authorization:
                        route.request().headers().authorization,
                });

                await route.fulfill({
                    status: options[action + "Status"] || 200,
                    json: { success: true },
                });
            }
        );
    }

    return state;
}

async function openUsers(page, options = {}) {
    await setAdminAuth(page);

    const state = await setupMocks(page, options);

    await page.goto("/users");

    await expect(
        page.getByRole("heading", {
            name: "Пользователи",
            exact: true,
        })
    ).toBeVisible();

    return state;
}

async function selectUser(page, id) {
    const row = rows(page).filter({
        has: page.getByText(`#${id}`, {
            exact: true,
        }),
    });

    await row.click();

    await expect(page).toHaveURL(
        `http://localhost:3001/users?id=${id}`
    );

    await expect(detail(page).locator(".up-profile"))
        .toBeVisible();
}

async function selectTab(page, title) {
    await detail(page).getByRole("navigation", {
        name: "Разделы профиля",
    }).getByRole("button", {
        name: title,
        exact: true,
    }).click();
}

function acceptDialogs(page) {
    const alerts = [];

    page.on("dialog", async dialog => {
        if (dialog.type() === "alert") {
            alerts.push(dialog.message());
        }

        await dialog.accept();
    });

    return alerts;
}

test("Users: list, search and create button", async ({ page }) => {
    await openUsers(page);

    await expect(rows(page)).toHaveCount(3);

    await expect(
        page.getByRole("searchbox", {
            name: "Поиск пользователей",
        })
    ).toBeVisible();

    await expect(
        page.getByRole("button", {
            name: "Создать пользователя",
        })
    ).toBeVisible();

    await expect(rows(page).nth(0)).toContainText(
        "Тестовый пользователь"
    );

    await expect(rows(page).nth(0)).toContainText(
        "+70000000001"
    );

    await expect(rows(page).nth(1)).toContainText(
        "Пенсионер"
    );

    await expect(rows(page).nth(2)).toContainText(
        "Заблокирован"
    );
});

test("Users: API request contains administrator token", async ({ page }) => {
    const state = await openUsers(page);

    await expect(rows(page)).toHaveCount(3);

    expect(state.usersRequests.length).toBeGreaterThan(0);

    for (const headers of state.usersRequests) {
        expect(headers.authorization).toBe(
            `Bearer ${ADMIN_TEST_TOKEN}`
        );
    }
});

test("Users: statistics loaded only for selected profile", async ({ page }) => {
    const state = await openUsers(page);

    await expect(rows(page)).toHaveCount(3);

    expect(state.summaryRequests).toHaveLength(0);

    await selectUser(page, 1);

    await expect(stat(page, "Завершено")).toHaveText("15");
    await expect(stat(page, "Отзывы")).toHaveText("9");
    await expect(stat(page, "Рейтинг")).toHaveText("4.1");

    await expect(
        detail(page).getByRole("button", {
            name: /Все заказы/,
        })
    ).toContainText("20");

    expect(state.summaryRequests).toEqual([
        {
            id: 1,
            authorization: `Bearer ${ADMIN_TEST_TOKEN}`,
        },
    ]);

    await selectUser(page, 2);

    await expect(stat(page, "Завершено")).toHaveText("2");
    await expect(stat(page, "Отзывы")).toHaveText("0");
    await expect(stat(page, "Рейтинг")).toHaveText("5.0");

    expect(state.summaryRequests.map(
        request => request.id
    )).toEqual([1, 2]);
});

test("Users: zero counts are distinct from unavailable values", async ({ page }) => {
    await openUsers(page);

    await selectUser(page, 3);

    await expect(stat(page, "Завершено")).toHaveText("0");
    await expect(stat(page, "Отзывы")).toHaveText("0");
    await expect(stat(page, "Рейтинг")).toHaveText("—");

    await expect(
        detail(page).getByRole("button", {
            name: /Отзывы/,
        })
    ).toBeEnabled();
});

test("Users: unavailable statistics are not false zeroes", async ({ page }) => {
    await openUsers(page, {
        summaryStatus: 500,
    });

    await selectUser(page, 1);

    await expect(
        detail(page).getByText(
            "Статистика временно недоступна"
        )
    ).toBeVisible();

    await expect(stat(page, "Завершено")).toHaveText("—");
    await expect(stat(page, "Отзывы")).toHaveText("—");

    await expect(stat(page, "Рейтинг")).toHaveText("4.1");
});

test("Users: search by ID", async ({ page }) => {
    await openUsers(page);

    await page.getByRole("searchbox").fill("2");

    await expect(rows(page)).toHaveCount(1);

    await expect(rows(page).first()).toContainText("Иван");
});

test("Users: search by telephone", async ({ page }) => {
    await openUsers(page);

    await page.getByRole("searchbox").fill("70000000001");

    await expect(rows(page)).toHaveCount(1);

    await expect(rows(page).first()).toContainText(
        "Тестовый пользователь"
    );
});

test("Users: search by name and clear", async ({ page }) => {
    await openUsers(page);

    const search = page.getByRole("searchbox");

    await search.fill("Иван");

    await expect(rows(page)).toHaveCount(1);

    await search.fill("");

    await expect(rows(page)).toHaveCount(3);
});

test("Users: filtering by status", async ({ page }) => {
    await openUsers(page);

    const filter = page.getByRole("combobox", {
        name: "Фильтр пользователей",
    });

    await filter.selectOption("pensioner");

    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page).first()).toContainText("Иван");

    await filter.selectOption("banned");

    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page).first()).toContainText(
        "Бан Пользователь"
    );

    await filter.selectOption("all");

    await expect(rows(page)).toHaveCount(3);
});

test("Users: create-user navigation", async ({ page }) => {
    await openUsers(page);

    await page.getByRole("button", {
        name: "Создать пользователя",
    }).click();

    await expect(page).toHaveURL(
        "http://localhost:3001/create-user"
    );
});

test("Users: reviews navigation", async ({ page }) => {
    await openUsers(page);

    await page.route(
        "**/api/admin/users/1/reviews",
        route => route.fulfill({
            json: {
                success: true,
                user: users[0],
                reviews: [],
            },
        })
    );

    await selectUser(page, 1);

    await detail(page).getByRole("button", {
        name: /Отзывы/,
    }).click();

    await expect(page).toHaveURL(
        "http://localhost:3001/users/1/complaints"
    );
});

test("Users: order history navigation", async ({ page }) => {
    await openUsers(page);

    await page.route(
        "**/api/admin/users/2/orders",
        route => route.fulfill({
            json: {
                success: true,
                user: users[1],
                orders: [],
                expressOrders: [],
            },
        })
    );

    await selectUser(page, 2);

    await detail(page).getByRole("button", {
        name: /Все заказы/,
    }).click();

    await expect(page).toHaveURL(
        "http://localhost:3001/users/2/orders"
    );
});

test("Users: identity verification navigation", async ({ page }) => {
    await openUsers(page);

    await page.route(
        "**/api/admin/identity/pending",
        route => route.fulfill({
            json: {
                success: true,
                applications: [],
            },
        })
    );

    await page.route(
        "**/api/admin/identity/verified**",
        route => route.fulfill({
            json: {
                success: true,
                users: [],
                total: 0,
            },
        })
    );

    await selectUser(page, 1);

    await detail(page).getByRole("button", {
        name: "Проверка личности",
        exact: true,
    }).click();

    await expect(page).toHaveURL(
        "http://localhost:3001/identity"
    );
});

test("Users: profile tabs preserve administrative features", async ({ page }) => {
    await openUsers(page);

    await selectUser(page, 1);

    await selectTab(page, "Данные");

    await expect(
        detail(page).getByRole("heading", {
            name: "Основная информация",
        })
    ).toBeVisible();

    await expect(
        detail(page).getByRole("heading", {
            name: "Автомобиль",
            exact: true,
        })
    ).toBeVisible();

    await selectTab(page, "Управление");

    for (const name of [
        "Подписка Premium",
        "Права доступа",
        "Электронная подпись",
        "Безопасность",
    ]) {
        await expect(
            detail(page).getByRole("heading", {
                name,
                exact: true,
            })
        ).toBeVisible();
    }

    await expect(
        detail(page).getByText("Текущая роль: Пользователь")
    ).toBeVisible();

    await expect(
        page.locator(".verify-button")
    ).toHaveCount(0);
});

for (const scenario of [
    {
        action: "block",
        id: 1,
        button: "Заблокировать пользователя",
        nextButton: "Разблокировать пользователя",
        error: "Не удалось заблокировать пользователя",
    },
    {
        action: "unblock",
        id: 3,
        button: "Разблокировать пользователя",
        nextButton: "Заблокировать пользователя",
        error: "Не удалось разблокировать пользователя",
    },
]) {
    test(`Users: ${scenario.action} succeeds`, async ({ page }) => {
        const state = await openUsers(page);

        await selectUser(page, scenario.id);
        await selectTab(page, "Управление");

        acceptDialogs(page);

        await detail(page).getByRole("button", {
            name: scenario.button,
            exact: true,
        }).click();

        await expect(
            detail(page).getByRole("button", {
                name: scenario.nextButton,
                exact: true,
            })
        ).toBeVisible();

        expect(state.actions).toEqual([
            {
                action: scenario.action,
                id: scenario.id,
                method: "PUT",
                body: {},
                authorization:
                    `Bearer ${ADMIN_TEST_TOKEN}`,
            },
        ]);
    });

    test(`Users: ${scenario.action} failure preserves role`, async ({ page }) => {
        const state = await openUsers(page, {
            [scenario.action + "Status"]: 500,
        });

        await selectUser(page, scenario.id);
        await selectTab(page, "Управление");

        const alerts = acceptDialogs(page);

        await detail(page).getByRole("button", {
            name: scenario.button,
            exact: true,
        }).click();

        await expect.poll(() => alerts).toContain(
            scenario.error
        );

        expect(state.actions).toHaveLength(1);

        await expect(
            detail(page).getByRole("button", {
                name: scenario.button,
                exact: true,
            })
        ).toBeVisible();
    });

    test(`Users: cancelled ${scenario.action} sends no request`, async ({ page }) => {
        const state = await openUsers(page);

        await selectUser(page, scenario.id);
        await selectTab(page, "Управление");

        page.once("dialog", dialog => dialog.dismiss());

        await detail(page).getByRole("button", {
            name: scenario.button,
            exact: true,
        }).click();

        expect(state.actions).toHaveLength(0);

        await expect(
            detail(page).getByRole("button", {
                name: scenario.button,
                exact: true,
            })
        ).toBeVisible();
    });
}

test("Users: API failure displays error", async ({ page }) => {
    await openUsers(page, {
        usersStatus: 500,
        usersBody: {
            message: "Synthetic API error",
        },
    });

    await expect(
        page.getByText("Не удалось загрузить пользователей", {
            exact: true,
        })
    ).toBeVisible();

    await expect(rows(page)).toHaveCount(0);
});

test("Users: mobile profile and return to list", async ({ page }) => {
    await page.setViewportSize({
        width: 390,
        height: 844,
    });

    await openUsers(page);

    await expect(rows(page)).toHaveCount(3);

    await selectUser(page, 1);

    await expect(
        page.locator(".up-list-panel")
    ).toBeHidden();

    await expect(stat(page, "Завершено")).toHaveText("15");

    const overflow = await page.evaluate(() =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth
    );

    expect(overflow).toBeLessThanOrEqual(2);

    await detail(page).getByRole("button", {
        name: "К пользователям",
        exact: true,
    }).click();

    await expect(page).toHaveURL(
        "http://localhost:3001/users"
    );

    await expect(rows(page).first()).toBeVisible();
});
