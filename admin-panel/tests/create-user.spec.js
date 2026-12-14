import { test, expect } from "./fixtures/safeTest";
import { setAdminAuth, ADMIN_TEST_TOKEN } from "./utils/adminTestAuth";

const FRONT_URL = "http://localhost:3001";

// Если route в App.js другой — поменяй только это:
const CREATE_USER_PATH = "/create-user";


async function setupMocks(page, options = {}) {
    const {
        status = 200,
        body = {
            message: "Пользователь успешно создан",
        },
        onCreate,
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
        "**/api/admin/users",
        async (route) => {
            if (route.request().method() !== "GET") {
                await route.fallback();
                return;
            }

            await route.fulfill({
                status: 200,
                json: [],
            });
        }
    );

    await page.route(
        "**/api/admin/pep/enrollments",
        async (route) => {
            if (route.request().method() !== "GET") {
                await route.fallback();
                return;
            }

            await route.fulfill({
                status: 200,
                json: {
                    enrollments: [],
                },
            });
        }
    );

    await page.route("**/api/admin/create-user", async (route) => {
        if (route.request().method() !== "POST") {
            return route.fallback();
        }

        onCreate?.({
            body: route.request().postDataJSON(),
            headers: route.request().headers(),
        });

        await route.fulfill({
            status,
            contentType: "application/json",
            body: JSON.stringify(body),
        });
    });
}

async function openCreateUserPage(page, options = {}) {
    await setAdminAuth(page);
    await setupMocks(page, options);

    await page.goto(`${FRONT_URL}${CREATE_USER_PATH}`);
    await page.waitForLoadState("domcontentloaded");

    if (page.url().includes("/login")) {
        await page.screenshot({
            path: "create-user-redirected-to-login.png",
            fullPage: true,
        });

        throw new Error("CreateUserPage редиректит на /login. Проверь PrivateRoute.");
    }

    if (!(await page.locator(".create-user-page").count())) {
        await page.screenshot({
            path: "create-user-wrong-route.png",
            fullPage: true,
        });

        throw new Error(
            `CreateUserPage не найдена. Текущий URL: ${page.url()}. Проверь CREATE_USER_PATH в тесте.`
        );
    }

    await expect(page.locator(".create-user-page")).toBeVisible({
        timeout: 15000,
    });
}

async function fillCreateUserForm(page, data = {}) {
    const {
        username = "Тестовый пользователь",
        phone = "+70000000001",
        password = "test-password-123",
    } = data;

    await page.getByLabel("Имя").fill(username);
    await page.getByLabel("Номер телефона").fill(phone);
    await page.getByLabel("Пароль", { exact: true }).fill(password);
}

test.describe("CreateUserPage", () => {
    test("отображает форму создания пользователя", async ({ page }) => {
        await openCreateUserPage(page);

        await expect(page.getByRole("heading", {
            name: "Новый пользователь", exact: true,
        })).toBeVisible();

        await expect(page.getByLabel("Имя")).toBeVisible();
        await expect(page.getByLabel("Номер телефона")).toBeVisible();
        await expect(page.getByLabel("Пароль", { exact: true })).toBeVisible();

        await expect(page.getByPlaceholder("Введите имя")).toBeVisible();
        await expect(page.getByPlaceholder("+7XXXXXXXXXX")).toBeVisible();
        await expect(page.getByPlaceholder("Введите пароль")).toBeVisible();

        await expect(page.getByRole("button", {
            name: "Создать пользователя",
        })).toBeVisible();
    });

    test("поля формы обновляются при вводе", async ({ page }) => {
        await openCreateUserPage(page);

        await fillCreateUserForm(page, {
            username: "Иван",
            phone: "+79990001122",
            password: "secret123",
        });

        await expect(page.getByLabel("Имя")).toHaveValue("Иван");
        await expect(page.getByLabel("Номер телефона")).toHaveValue("+79990001122");
        await expect(page.getByLabel("Пароль", { exact: true })).toHaveValue("secret123");
    });

    test("браузерная required-валидация не отправляет пустую форму", async ({ page }) => {
        let createCalled = false;

        await openCreateUserPage(page, {
            onCreate: () => {
                createCalled = true;
            },
        });

        await page.getByRole("button", {
            name: "Создать пользователя",
        }).click();

        await expect
            .poll(() => createCalled, {
                timeout: 1000,
            })
            .toBe(false);

        await expect(page.getByLabel("Имя")).toBeFocused();
    });

    test("повторная отправка во время создания не создаёт второй запрос", async ({ page }) => {
        await openCreateUserPage(page);

        let requestCount = 0;
        let releaseRequest;

        const pendingRequest = new Promise((resolve) => {
            releaseRequest = resolve;
        });

        await page.route(
            "**/api/admin/create-user",
            async (route) => {
                requestCount++;

                await pendingRequest;

                await route.fulfill({
                    status: 500,
                    json: {
                        message: "Тестовая ошибка",
                    },
                });
            }
        );

        await fillCreateUserForm(page);

        const button = page.getByRole("button", {
            name: "Создать пользователя",
        });

        try {
            await button.click();

            await expect.poll(
                () => requestCount
            ).toBe(1);

            await expect(
                page.getByRole("button", {
                    name: "Создаём...",
                })
            ).toBeDisabled();

            for (const label of [
                "Имя",
                "Номер телефона",
                "Пароль",
            ]) {
                await expect(
                    page.getByLabel(label, { exact: true })
                ).toBeDisabled();
            }

            for (const name of [
                "К пользователям",
                "Отмена",
            ]) {
                await expect(
                    page.getByRole("button", {
                        name,
                        exact: true,
                    })
                ).toBeDisabled();
            }

            // Искусственно вызываем ещё одно событие submit.
            // Это проверяет не только disabled, но и защиту в обработчике.
            await page.locator(
                ".create-user-form"
            ).evaluate((form) => {
                form.dispatchEvent(
                    new Event("submit", {
                        bubbles: true,
                        cancelable: true,
                    })
                );
            });

            expect(requestCount).toBe(1);
        } finally {
            releaseRequest();
        }

        await expect(
            page.locator(".error-message")
        ).toHaveText("Тестовая ошибка");

        await expect(
            page.getByRole("button", {
                name: "Создать пользователя",
            })
        ).toBeEnabled();

        expect(requestCount).toBe(1);
    });

    test("создаёт пользователя и отправляет правильный payload", async ({ page }) => {
        let createRequest = null;

        await openCreateUserPage(page, {
            onCreate: (data) => {
                createRequest = data;
            },
        });

        await fillCreateUserForm(page, {
            username: "Тестовый пользователь",
            phone: "+70000000001",
            password: "qwerty123",
        });

        const dialogPromise = page.waitForEvent("dialog").then(async (dialog) => {
            expect(dialog.message()).toBe("Пользователь успешно создан");
            await dialog.accept();
        });

        await page.getByRole("button", {
            name: "Создать пользователя",
        }).click({
            noWaitAfter: true,
        });

        await dialogPromise;

        await expect
            .poll(() => createRequest, {
                timeout: 10000,
            })
            .toEqual(
                expect.objectContaining({
                    body: {
                        username: "Тестовый пользователь",
                        phone: "+70000000001",
                        password: "qwerty123",
                    },
                    headers: expect.objectContaining({
                        authorization: `Bearer ${ADMIN_TEST_TOKEN}`,
                    }),
                })
            );

        await expect(page).toHaveURL(/\/users/);
    });

    test("если API вернул ошибку, показывает сообщение сервера", async ({ page }) => {
        await openCreateUserPage(page, {
            status: 400,
            body: {
                message: "Пользователь с таким телефоном уже существует",
            },
        });

        await fillCreateUserForm(page);

        await page.getByRole("button", {
            name: "Создать пользователя",
        }).click();

        await expect(page.locator(".error-message")).toHaveText(
            "Пользователь с таким телефоном уже существует"
        );
    });

    test("если API вернул ошибку без message, показывает fallback", async ({ page }) => {
        await openCreateUserPage(page, {
            status: 500,
            body: {},
        });

        await fillCreateUserForm(page);

        await page.getByRole("button", {
            name: "Создать пользователя",
        }).click();

        await expect(page.locator(".error-message")).toHaveText(
            "Ошибка при создании пользователя"
        );
    });


    test("после ошибки можно исправить данные и создать пользователя", async ({ page }) => {
        await openCreateUserPage(page);

        const requests = [];

        await page.route(
            "**/api/admin/create-user",
            async route => {
                if (route.request().method() !== "POST") {
                    return route.fallback();
                }

                requests.push(
                    route.request().postDataJSON()
                );

                if (requests.length === 1) {
                    return route.fulfill({
                        status: 400,
                        json: {
                            message: "Ошибка первого запроса",
                        },
                    });
                }

                return route.fulfill({
                    status: 200,
                    json: {
                        message: "Пользователь успешно создан",
                    },
                });
            }
        );

        await fillCreateUserForm(page, {
            username: "Первый",
            phone: "+70000000000",
            password: "bad",
        });

        await page.getByRole("button", {
            name: "Создать пользователя",
            exact: true,
        }).click();

        await expect(
            page.locator(".error-message")
        ).toHaveText("Ошибка первого запроса");

        expect(requests).toHaveLength(1);

        await fillCreateUserForm(page, {
            username: "Исправленный пользователь",
            phone: "+70000000002",
            password: "synthetic-password-123",
        });

        page.once("dialog", async dialog => {
            await dialog.accept();
        });

        await page.getByRole("button", {
            name: "Создать пользователя",
            exact: true,
        }).click();

        await expect(page).toHaveURL(
            `${FRONT_URL}/users`
        );

        expect(requests).toHaveLength(2);

        expect(requests[1]).toEqual({
            username: "Исправленный пользователь",
            phone: "+70000000002",
            password: "synthetic-password-123",
        });
    });
});

test("Create user: password visibility toggle", async ({ page }) => {
    await openCreateUserPage(page);

    const password = page.getByLabel(
        "Пароль",
        { exact: true }
    );

    await password.fill("synthetic-password");

    await expect(password).toHaveAttribute(
        "type", "password"
    );

    await page.getByRole("button", {
        name: "Показать пароль",
        exact: true,
    }).click();

    await expect(password).toHaveAttribute(
        "type", "text"
    );

    await expect(password).toHaveValue(
        "synthetic-password"
    );

    await page.getByRole("button", {
        name: "Скрыть пароль",
        exact: true,
    }).click();

    await expect(password).toHaveAttribute(
        "type", "password"
    );

    await expect(password).toHaveValue(
        "synthetic-password"
    );
});

for (const name of ["К пользователям", "Отмена"]) {
    test(`Create user: ${name} without submission`, async ({ page }) => {
        let requests = 0;

        await openCreateUserPage(page, {
            onCreate: () => requests++,
        });

        await fillCreateUserForm(page);

        await page.getByRole("button", {
            name,
            exact: true,
        }).click();

        await expect(page).toHaveURL(
            `${FRONT_URL}/users`
        );

        expect(requests).toBe(0);
    });
}

test("Create user: mobile form fits viewport", async ({ page }) => {
    await page.setViewportSize({
        width: 390,
        height: 844,
    });

    await openCreateUserPage(page);

    await expect(
        page.getByRole("heading", {
            name: "Новый пользователь",
            exact: true,
        })
    ).toBeVisible();

    await expect(
        page.getByLabel("Имя", { exact: true })
    ).toBeVisible();

    await expect(
        page.getByLabel("Номер телефона")
    ).toHaveAttribute("type", "tel");

    await expect(
        page.getByLabel("Номер телефона")
    ).toHaveAttribute("inputmode", "tel");

    await expect(
        page.getByLabel("Пароль", { exact: true })
    ).toHaveAttribute("autocomplete", "new-password");

    await expect(
        page.getByRole("button", {
            name: "Создать пользователя",
            exact: true,
        })
    ).toBeVisible();

    const overflow = await page.evaluate(() =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth
    );

    expect(overflow).toBeLessThanOrEqual(2);
});
