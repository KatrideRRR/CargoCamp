import {
    mockUnifiedPaymentMethods,
    unifiedPaymentDialog,
    confirmUnifiedPayment,
} from "./helpers/unifiedPaymentMocks";

import { test, expect } from "./fixtures/safeTest";

import {
    mockOrderAssets,
} from "./utils/mockOrderAssets";

import { createMockJwt } from "./utils/mockAuthSession";
import {
    mockDebtPayment,
} from "./utils/mockDebtPayment";

const FRONT_URL = "http://localhost:3100";

const creator = {
    id: 1,
    username: "Иван",
    rating: 4.7,
    complaintsCount: 2,
};

const viewer = {
    id: 2,
    username: "Артем",
    role: "executor",
    debt: 0,
};

const regularOrder = {
    id: 101,
    type: "Доставка",
    description: "Привезти груз аккуратно и быстро",
    address: "Симферополь, улица Пушкина, 1",
    paymentType: "cash",
    proposedSum: 500,
    creatorId: 1,
    executorId: null,
    images: ["/uploads/orders/101/photo1.jpg", "/uploads/orders/101/photo2.jpg"],
    category: { name: "Грузы" },
    subcategory: { name: "Мебель" },
    service: { name: "Перевозка" },
    createdAt: "2026-07-01T10:00:00.000Z",
    status: "pending",
    is_highlighted: false,
    is_recommended: true,
};

const ownRegularOrder = {
    ...regularOrder,
    creatorId: 2,
};

const acceptedRegularOrder = {
    ...regularOrder,
    executorId: 5,
};

const expressOrder = {
    id: 201,
    type: "taxi",
    status: "created",
    creatorId: 1,
    executorId: null,
    createdAt: "2026-07-02T10:00:00.000Z",
    totalPrice: 700,
    paymentType: "cash",
    fromAddress: "Симферополь, улица Пушкина, 1",
    toAddress: "Симферополь, проспект Кирова, 10",
    fromLat: 44.9521,
    fromLng: 34.1024,
    toLat: 44.9489,
    toLng: 34.0987,
    description: "Нужно доехать до центра",
    images: ["/uploads/express/201/photo1.jpg", "/uploads/express/201/photo2.jpg"],
};

const ownExpressOrder = {
    ...expressOrder,
    creatorId: 2,
};

async function setFakeAuth(page, user = viewer) {
    const fakeToken = createMockJwt(user);

    await page.addInitScript(({ token, user }) => {
        localStorage.setItem("authToken", token);
        localStorage.setItem("user", JSON.stringify(user));
        localStorage.setItem("currentUser", JSON.stringify(user));
        localStorage.setItem("userData", JSON.stringify(user));
    }, {
        token: fakeToken,
        user,
    });
}

async function setupOrderMocks(page, options = {}) {
    const {
        order = regularOrder,
        creatorBody = creator,
        profileBody = viewer,
        orderStatus = 200,
        profileStatus = 200,
        creatorStatus = 200,
        requestStatusBody = { debt: 0 },
        requestPostStatus = 200,
        requestPostBody = { success: true },
        express = false,
        acceptStatus = 200,
        acceptBody = { success: true },
        activeRegular = [],
        activeExpress = [],
    } = options;

    await mockOrderAssets(page);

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
        "**/api/auth/2",
        async (route) => {
            await route.fulfill({
                status: 200,
                json: {
                    ...profileBody,
                    username: "Артем",
                    rating: 4.8,
                },
            });
        }
    );

    await page.route(
        "**/api/auth/user/1",
        async (route) => {
            await route.fulfill({
                status: 200,
                json: creator,
            });
        }
    );

    await page.route(
        "**/api/auth/reviews/user/1",
        async (route) => {
            await route.fulfill({
                status: 200,
                json: {
                    reviews: [],
                },
            });
        }
    );

    await page.route(
        "**/api/orders/pending-act-signatures",
        async (route) => {
            await route.fulfill({
                status: 200,
                json: {
                    acts: [],
                    missingOrderIds: [],
                },
            });
        }
    );

    await page.route("**/api/auth/profile", async (route) => {
        await route.fulfill({
            status: profileStatus,
            contentType: "application/json",
            body: JSON.stringify(profileBody),
        });
    });

    await page.route("**/api/auth/1", async (route) => {
        await route.fulfill({
            status: creatorStatus,
            contentType: "application/json",
            body: JSON.stringify(creatorBody),
        });
    });

    await page.route("**/api/orders/101", async (route) => {
        await route.fulfill({
            status: orderStatus,
            contentType: "application/json",
            body: JSON.stringify(order),
        });
    });

    await page.route("**/api/express/express-orders/201", async (route) => {
        await route.fulfill({
            status: orderStatus,
            contentType: "application/json",
            body: JSON.stringify({
                success: true,
                order,
            }),
        });
    });

    await page.route("**/api/orders/me/status", async (route) => {
        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify(requestStatusBody),
        });
    });

    await page.route(
        "**/api/orders/active-orders",
        async (route) => {
            await route.fulfill({
                status: 200,
                json: {
                    orders: activeRegular,
                },
            });
        }
    );

    await page.route(
        "**/api/express/express-orders/me?mode=active",
        async (route) => {
            await route.fulfill({
                status: 200,
                json: {
                    success: true,
                    orders: activeExpress,
                },
            });
        }
    );

    await page.route("**/api/orders/101/request", async (route) => {
        await route.fulfill({
            status: requestPostStatus,
            contentType: "application/json",
            body: JSON.stringify(requestPostBody),
        });
    });

    await page.route("**/api/express/express-orders/201/accept", async (route) => {
        await route.fulfill({
            status: acceptStatus,
            contentType: "application/json",
            body: JSON.stringify(acceptBody),
        });
    });

    // На случай, если ExpressRouteButtons внутри делает служебные запросы.
    await page.route("**/api/express/express-orders/201/**", async (route) => {
        if (route.request().url().includes("/accept")) {
            await route.fallback();
            return;
        }

        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
                success: true,
            }),
        });
    });
}

async function openRegularOrderPage(page, options = {}) {
    await setFakeAuth(page, options.profileBody || viewer);
    await setupOrderMocks(page, {
        ...options,
        express: false,
    });

    const query = options.query || "platform=web";

    await page.goto(`${FRONT_URL}/order/101?${query}`, {

        waitUntil: "domcontentloaded",

        timeout: 30000,

    });

    if (options.waitForPage === false) {
        return;
    }

    await expect(page.getByText("Загрузка...")).not.toBeVisible({
        timeout: 15000,
    });
}

async function openExpressOrderPage(page, options = {}) {
    await setFakeAuth(page, options.profileBody || viewer);
    await setupOrderMocks(page, {
        ...options,
        order: options.order || expressOrder,
        express: true,
    });

    const query = options.query || "platform=web";

    await page.goto(`${FRONT_URL}/express-order/201?${query}`, {

        waitUntil: "domcontentloaded",

        timeout: 30000,

    });

    if (options.waitForPage === false) {
        return;
    }

    await expect(page.getByText("Загрузка...")).not.toBeVisible({
        timeout: 15000,
    });
}

async function openRequestModal(page) {
    await page.getByRole("button", { name: "Запросить выполнение" }).click();

    await expect(page.locator(".cc-order-request")).toBeVisible({
        timeout: 10000,
    });
}

test.describe("OrderPage — обычный заказ", () => {
    test.beforeEach(async ({ page }) => {
        await openRegularOrderPage(page);
    });

    test("отображает обычный заказ", async ({ page }) => {
        await expect(page.locator(".orders-page")).toBeVisible();

        await expect(page.locator(".cc-detail-header__text h1")).toHaveText("Заказ №101");

        await expect(page.getByText("Привезти груз аккуратно и быстро")).toBeVisible();
        await expect(page.getByText("Симферополь, улица Пушкина, 1")).toBeVisible();

        await expect(page.getByText("Грузы • Мебель • Перевозка")).toBeVisible();

        await expect(page.locator(".cc-detail-amount")).toHaveText(/500\s*₽/);
        await expect(page.locator(".cc-detail-payment > span")).toHaveText("Наличные");

        await expect(page.locator(".cc-detail-customer__text")).toContainText("Иван");
        await expect(page.locator(".cc-detail-customer__rating")).toContainText("4.7");
    });

    test("ставит web-класс при platform=web", async ({ page }) => {
        await openRegularOrderPage(page, {
            query: "platform=web",
        });

        await expect(page.locator(".orders-page")).toHaveClass(/orders-page--web/);
    });

    test("страница экспресс-заказа показывает социальную скидку", async ({ page }) => {
        await openExpressOrderPage(page, {
            creatorBody: {
                ...creator,
                hasSocialBenefit: true,
            },
            order: {
                ...expressOrder,
                creatorSocialBenefitAtCreation: true,
            },
        });

        await expect(
            page.locator(".badge-pensioner-order")
        ).toHaveAttribute(
            "title",
            "Комиссия исполнителя снижена с 70 ₽ до 35 ₽"
        );

        await expect(
            page.locator(".pensioner-order-notice")
        ).toContainText("35 ₽ вместо 70 ₽");
    });


    test("ставит ios-класс при platform=ios", async ({ page }) => {
        await openRegularOrderPage(page, {
            query: "platform=ios",
        });

        await expect(page.locator(".orders-page")).toHaveClass(/orders-page--ios/);
    });

    test("ставит android-класс при platform=android", async ({ page }) => {
        await openRegularOrderPage(page, {
            query: "platform=android",
        });

        await expect(page.locator(".orders-page")).toHaveClass(/orders-page--android/);
    });

    test("показывает бейдж Можно взять для чужого pending заказа", async ({ page }) => {
        await expect(page.locator(".order-card")).toHaveClass(/can-take/);
        await expect(page.getByText("Можно взять")).toBeVisible();
        await expect(page.getByRole("button", { name: "Запросить выполнение" })).toBeVisible();
    });

    test("не показывает кнопку запроса для своего заказа", async ({ page }) => {
        await openRegularOrderPage(page, {
            order: ownRegularOrder,
        });

        await expect(page.getByText("Мой заказ")).toBeVisible();
        await expect(page.getByRole("button", { name: "Запросить выполнение" })).not.toBeVisible();
    });

    test("не показывает кнопку запроса, если заказ уже с исполнителем", async ({ page }) => {
        await openRegularOrderPage(page, {
            order: acceptedRegularOrder,
        });

        await expect(page.getByRole("button", { name: "Запросить выполнение" })).not.toBeVisible();
        await expect(page.getByText("Можно взять")).not.toBeVisible();
    });

    test("переходит на страницу жалоб создателя", async ({ page }) => {
        const link = page.locator(".cc-detail-customer__complaints");

        await expect(link).toHaveAttribute("href", "/complaints/1");

        await link.click();

        await expect(page).toHaveURL(/\/complaints\/1/);
    });

    test("кнопка Назад возвращает назад", async ({ page }) => {
        await page.goto(`${FRONT_URL}/my-orders/2`);
        await page.goto(`${FRONT_URL}/order/101?platform=web`);

        await page.getByRole("button", { name: "Назад" }).click();

        await expect(page).toHaveURL(/\/my-orders\/2/);
    });

    test("открывает и закрывает модалку запроса выполнения", async ({ page }) => {
        await openRequestModal(page);

        await expect(
            page.getByRole("dialog", {
                name: "Запросить выполнение",
                exact: true,
            })
        ).toBeVisible();

        await expect(
            page.getByRole("dialog", { name: "Запросить выполнение", exact: true })
        ).toBeVisible();

        await expect(
            page.locator(".order-photo-modal")
        ).toHaveCount(0);

        await expect(page.locator(".cc-order-request-sheet .cc-sheet__title")).toHaveText("Запросить выполнение");
        await expect(page.locator("#detail-request-sum")).toBeVisible();
        await expect(page.getByLabel("Комментарий заказчику", { exact: true })).toBeVisible();

        await page.getByRole("dialog", {
            name: "Запросить выполнение",
            exact: true,
        }).getByRole("button", {
            name: "Закрыть",
            exact: true,
        }).click();

        await expect(page.locator(".cc-order-request")).not.toBeVisible();
    });

    test("в поле суммы пропускает только цифры", async ({ page }) => {
        await openRequestModal(page);

        const input = page.locator("#detail-request-sum");

        await input.fill("25abc00");

        await expect(input).toHaveValue("2500");
    });

    test(
        "кнопка отправки запроса отключена без суммы",
        async ({ page }) => {
            await openRequestModal(page);

            const amount = page.locator("#detail-request-sum");

            // Цена подставляется автоматически.
            await expect(amount).not.toBeEmpty();

            // Исполнитель вручную удалил сумму.
            await amount.fill("");

            await expect(
                page.getByRole("button", {
                    name: "Отправить запрос",
                })
            ).toBeDisabled();
        }
    );

    test("успешно отправляет запрос на выполнение", async ({ page }) => {
        let statusCalled = false;
        let requestBody = null;

        await page.route("**/api/orders/me/status", async (route) => {
            statusCalled = true;

            await route.fulfill({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify({
                    debt: 0,
                }),
            });
        });

        await page.route("**/api/orders/101/request", async (route) => {
            requestBody = route.request().postDataJSON();

            await route.fulfill({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify({
                    success: true,
                }),
            });
        });

        await openRequestModal(page);

        await page.locator("#detail-request-sum").fill("2500");
        await page
            .getByLabel("Комментарий заказчику", { exact: true })
            .fill("Могу приехать сегодня");

        await page.getByRole("button", { name: "Отправить запрос" }).click();

        await expect
            .poll(() => statusCalled, {
                timeout: 10000,
            })
            .toBe(true);

        await expect
            .poll(() => requestBody, {
                timeout: 10000,
            })
            .toEqual({
                proposedSum: 2500,
                comment: "Могу приехать сегодня",
                availableAt: null,
            });

        await expect(page.locator(".cc-order-request")).not.toBeVisible();
    });

    test("при ошибке отправки запроса модалка остаётся открытой", async ({ page }) => {
        await page.route("**/api/orders/101/request", async (route) => {
            await route.fulfill({
                status: 400,
                contentType: "application/json",
                body: JSON.stringify({
                    message: "Нельзя отправить запрос",
                }),
            });
        });

        await openRequestModal(page);

        await page.locator("#detail-request-sum").fill("2500");

        await page.getByRole("button", { name: "Отправить запрос" }).click();

        await expect(page.locator(".cc-order-request")).toBeVisible({
            timeout: 10000,
        });
    });

    test(
        "если нет токена, при запросе выполнения уводит на login",
        async ({ page }) => {
            // В тестах не обращаемся к настоящему
            // backend для обновления сессии.
            await page.route(
                "**/api/auth/session/refresh",
                async (route) => {
                    await route.fulfill({
                        status: 401,
                        contentType: "application/json",
                        body: JSON.stringify({
                            message: "Тест: сессия отсутствует",
                        }),
                    });
                }
            );

            const requestButton = page.getByRole(
                "button",
                {
                    name: "Запросить выполнение",
                    exact: true,
                }
            );

            // Сначала убеждаемся, что кнопка существует.
            await expect(requestButton).toBeVisible();

            // Удаляем JWT и нажимаем кнопку синхронно,
            // чтобы фоновое обновление авторизации
            // не убрало кнопку между действиями.
            await requestButton.evaluate((button) => {
                localStorage.removeItem("authToken");
                button.click();
            });

            // Без токена должен открыться вход.
            await expect(page).toHaveURL(
                /\/login(?:[/?#]|$)/
            );
        }
    );

    test("открывает модалку изображения и переключает фото", async ({ page }) => {
        await page.locator(".thumbs img").first().click();

        const modal = page.locator(".custom-modal-content");
        const modalImage = page.locator(".custom-modal-image");

        await expect(modal).toBeVisible();
        await expect(modalImage).toHaveAttribute("src", /photo1\.jpg/);

        await page.getByRole("button", {
            name: "Следующее изображение",
        }).click();

        await expect(modalImage).toHaveAttribute("src", /photo2\.jpg/);

        await page.getByRole("button", {
            name: "Предыдущее изображение",
        }).click();

        await expect(modalImage).toHaveAttribute("src", /photo1\.jpg/);

        await page.getByRole("button", {
            name: "Закрыть фотографии",
        }).click();

        await expect(modal).not.toBeVisible();
    });

    test("показывает ошибку, если заказ не загрузился", async ({ page }) => {
        await openRegularOrderPage(page, {
            orderStatus: 500,
            order: {
                message: "Заказ не найден",
            },
        });

        await expect(page.locator(".error-message")).toHaveText(
            "Ошибка: Заказ не найден"
        );
    });

    test("pull-to-refresh повторно загружает заказ и вызывает done", async ({ page }) => {
        let orderCalls = 0;

        await setFakeAuth(page);

        await setupOrderMocks(page);

        await page.route("**/api/auth/profile", async (route) => {
            await route.fulfill({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify(viewer),
            });
        });

        await page.route("**/api/auth/1", async (route) => {
            await route.fulfill({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify(creator),
            });
        });

        await page.route("**/api/orders/101", async (route) => {
            orderCalls += 1;

            await route.fulfill({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify(regularOrder),
            });
        });

        await page.goto(`${FRONT_URL}/order/101?platform=web`, {

            waitUntil: "domcontentloaded",

            timeout: 30000,

        });

        await expect(page.locator(".cc-detail-header__text h1")).toHaveText("Заказ №101", {
            timeout: 15000,
        });

        await expect
            .poll(() => orderCalls, {
                timeout: 10000,
            })
            .toBeGreaterThanOrEqual(1);

        await page.waitForTimeout(300);

        await page.evaluate(() => {
            window.__pullDone = false;

            window.dispatchEvent(
                new CustomEvent("appPullToRefresh", {
                    detail: {
                        done: () => {
                            window.__pullDone = true;
                        },
                    },
                })
            );
        });

        await expect
            .poll(() => orderCalls, {
                timeout: 10000,
            })
            .toBeGreaterThanOrEqual(2);

        await expect
            .poll(
                async () => {
                    return await page.evaluate(
                        () => window.__pullDone === true
                    );
                },
                {
                    timeout: 10000,
                }
            )
            .toBe(true);
    });
});

test.describe("OrderPage — экспресс-заказ", () => {
    test.beforeEach(async ({ page }) => {
        await openExpressOrderPage(page);
    });

    test("отображает экспресс-заказ", async ({ page }) => {
        await expect(page.locator(".cc-detail-header__text h1")).toHaveText("Экспресс №201");

        await expect(page.locator(".order-card")).toContainText("Такси");
        await expect(page.getByText("Можно принять")).toBeVisible();

        await expect(page.locator(".cc-detail-route")).toContainText("Симферополь, улица Пушкина, 1");
        await expect(page.locator(".cc-detail-route")).toContainText("Симферополь, проспект Кирова, 10");

        await expect(page.getByText("Нужно доехать до центра")).toBeVisible();
        await expect(page.locator(".cc-detail-amount")).toHaveText(/^700\s*₽$/);
        await expect(page.getByRole("button", { name: "Принять" })).toBeVisible();
    });

    test("нормализует express order в карточку маршрута", async ({ page }) => {
        await expect(page.locator(".order-card")).toHaveClass(/express-detail-card/);
        await expect(page.locator(".order-card")).toHaveClass(/express-can-take/);

        await expect(page.locator(".cc-detail-route")).toBeVisible();
        await expect(page.locator(".cc-detail-route__point").nth(0)).toBeVisible();
        await expect(page.locator(".cc-detail-route__point").nth(1)).toBeVisible();
        await expect(page.getByText("Ожидает исполнителя")).toBeVisible();
    });

    test("принимает экспресс-заказ после confirm", async ({ page }) => {
        let acceptCalled = false;

        await page.route("**/api/express/express-orders/201/accept", async (route) => {
            acceptCalled = true;

            await route.fulfill({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify({
                    success: true,
                }),
            });
        });

        page.once("dialog", async (dialog) => {
            expect(dialog.message()).toContain("взять в работу экспресс-заказ №201");
            await dialog.accept();
        });

        await page.getByRole("button", { name: "Принять" }).click();

        await expect
            .poll(() => acceptCalled, {
                timeout: 10000,
            })
            .toBe(true);

        await expect(page).toHaveURL(/\/active-orders/);
    });

    test("не принимает экспресс-заказ при отмене confirm", async ({ page }) => {
        let acceptCalled = false;

        await page.route("**/api/express/express-orders/201/accept", async (route) => {
            acceptCalled = true;

            await route.fulfill({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify({
                    success: true,
                }),
            });
        });

        page.once("dialog", async (dialog) => {
            await dialog.dismiss();
        });

        await page.getByRole("button", { name: "Принять" }).click();

        expect(acceptCalled).toBe(false);

        await expect(page).not.toHaveURL(/\/active-orders/);
    });

    test(
        "если нет токена, при принятии экспресс-заказа уводит на login",
        async ({ page }) => {
            // Изолируем возможное обновление сессии.
            // Никаких запросов к реальному backend.
            await page.route(
                "**/api/auth/session/refresh",
                async (route) => {
                    await route.fulfill({
                        status: 401,
                        contentType: "application/json",
                        body: JSON.stringify({
                            message: "Тест: сессия отсутствует",
                        }),
                    });
                }
            );

            const acceptButton = page.getByRole(
                "button",
                {
                    name: "Принять",
                    exact: true,
                }
            );

            // Сначала убеждаемся, что кнопка есть.
            await expect(acceptButton).toBeVisible();

            // Удаление токена и нажатие выполняем
            // в одном синхронном действии браузера.
            // Фоновые запросы не успеют вмешаться
            // между двумя операциями.
            await acceptButton.evaluate((button) => {
                localStorage.removeItem("authToken");
                button.click();
            });

            await expect(page).toHaveURL(
                /\/login(?:[/?#]|$)/
            );
        }
    );

    test("для своего экспресс-заказа показывает кнопку Мои активные", async ({ page }) => {
        await openExpressOrderPage(page, {
            order: ownExpressOrder,
        });

        await expect(page.getByText("Мой заказ")).toBeVisible();
        await expect(page.getByRole("button", { name: "Принять" })).not.toBeVisible();

        await page.getByRole("button", { name: "Мои активные" }).click();

        await expect(page).toHaveURL(/\/active-orders\?view=created/);
    });

    test("показывает ошибку, если экспресс-заказ не загрузился", async ({ page }) => {
        await openExpressOrderPage(page, {
            orderStatus: 500,
            order: {
                message: "Экспресс-заказ не найден",
            },
        });

        await expect(page.locator(".error-message")).toHaveText(
            "Ошибка: Ошибка загрузки заказа"
        );
    });
});

test.describe(
    "OrderPage — занятость и бронирование",
    () => {
        test(
            "требует время освобождения при активном обычном заказе",
            async ({ page }) => {
                await openRegularOrderPage(page, {
                    activeRegular: [
                        {
                            id: 777,
                            executorId: 2,
                            status: "active",
                        },
                    ],
                });

                let requests = 0;

                await page.route(
                    "**/api/orders/101/request",
                    async (route) => {
                        requests++;

                        await route.fulfill({
                            status: 200,
                            json: {
                                success: true,
                            },
                        });
                    }
                );

                await openRequestModal(page);

                await page
                    .locator("#detail-request-sum")
                    .fill("2500");

                await page.getByRole(
                    "button",
                    {
                        name: "Отправить запрос",
                    }
                ).click();

                await expect(
                    page.getByText(
                        "Укажите, когда сможете освободиться " +
                        "от текущего заказа."
                    )
                ).toBeVisible();

                expect(requests).toBe(0);

                await expect(
                    page.locator(".cc-order-request")
                ).toBeVisible();
            }
        );

        test(
            "передаёт availableAt при бронировании следующего заказа",
            async ({ page }) => {
                await openRegularOrderPage(page, {
                    activeRegular: [
                        {
                            id: 777,
                            executorId: 2,
                            status: "active",
                        },
                    ],
                });

                let requestBody = null;

                await page.route(
                    "**/api/orders/101/request",
                    async (route) => {
                        requestBody =
                            route.request().postDataJSON();

                        await route.fulfill({
                            status: 200,
                            json: {
                                success: true,
                            },
                        });
                    }
                );

                await openRequestModal(page);

                await page
                    .locator("#detail-request-sum")
                    .fill("2500");

                await page
                    .locator("#regular-available-at")
                    .fill("2035-04-12T18:30");

                await page.getByRole(
                    "button",
                    {
                        name: "Отправить запрос",
                    }
                ).click();

                await expect.poll(
                    () => requestBody
                ).not.toBeNull();

                expect(requestBody).toMatchObject({
                    proposedSum: 2500,
                    comment: "",
                    availableAt: expect.any(String),
                });

                expect(
                    new Date(requestBody.availableAt)
                        .toISOString()
                ).toBe(
                    new Date("2035-04-12T18:30")
                        .toISOString()
                );
            }
        );

        test(
            "не отправляет обычный отклик при активном экспресс-заказе",
            async ({ page }) => {
                await openRegularOrderPage(page, {
                    activeExpress: [
                        {
                            id: 909,
                            executorId: 2,
                            status: "accepted",
                        },
                    ],
                });

                let requests = 0;

                await page.route(
                    "**/api/orders/101/request",
                    async (route) => {
                        requests++;

                        await route.fulfill({
                            status: 200,
                            json: {
                                success: true,
                            },
                        });
                    }
                );

                await openRequestModal(page);

                await page
                    .locator("#detail-request-sum")
                    .fill("2500");

                await page.getByRole(
                    "button",
                    {
                        name: "Отправить запрос",
                    }
                ).click();

                await expect(
                    page.getByText(
                        "Сначала завершите активный экспресс-заказ."
                    )
                ).toBeVisible();

                expect(requests).toBe(0);
            }
        );

        test(
            "не принимает экспресс-заказ при активном обычном",
            async ({ page }) => {
                await openExpressOrderPage(page, {
                    activeRegular: [
                        {
                            id: 777,
                            executorId: 2,
                            status: "active",
                        },
                    ],
                });

                let acceptRequests = 0;

                await page.route(
                    "**/api/express/express-orders/201/accept",
                    async (route) => {
                        acceptRequests++;

                        await route.fulfill({
                            status: 200,
                            json: {
                                success: true,
                            },
                        });
                    }
                );

                await page.getByRole(
                    "button",
                    {
                        name: "Принять",
                    }
                ).click();

                await expect(
                    page.getByText(
                        "У вас уже есть активный заказ. " +
                        "Сначала завершите его."
                    )
                ).toBeVisible();

                expect(acceptRequests).toBe(0);

                await expect(page).toHaveURL(
                    /\/express-order\/201/
                );
                await expect(
                    page.locator(".cc-detail-header__text h1")
                ).toHaveText("Экспресс №201");
            }
        );
    }
);

// ============================================================
// ЭТАП 5 — ДОПОЛНИТЕЛЬНЫЕ ПРОВЕРКИ ОБЫЧНОГО ЗАКАЗА
// ============================================================

test.describe("OrderPage — дополнительные сценарии", () => {

    test(
        "заказ с pending_payment не позволяет отправить отклик",
        async ({ page }) => {
            await openRegularOrderPage(page, {
                order: {
                    ...regularOrder,
                    status: "pending_payment",
                },
            });

            await expect(
                page.locator(".badge-payment-pending")
            ).toHaveText("Ожидает оплаты продвижения");

            await expect(
                page.getByRole("button", {
                    name: "Запросить выполнение",
                })
            ).toHaveCount(0);

            await expect(
                page.locator(".badge-can-take")
            ).toHaveCount(0);
        }
    );

    test(
        "показывает срочный срок выполнения",
        async ({ page }) => {
            await openRegularOrderPage(page, {
                order: {
                    ...regularOrder,
                    isAsap: true,
                    workTime: null,
                },
            });

            await expect(
                page.locator(".order-time-box--asap")
            ).toContainText("Как можно скорее");

            await expect(
                page.locator(".order-time-box--scheduled")
            ).toHaveCount(0);
        }
    );

    test(
        "показывает запланированный срок выполнения",
        async ({ page }) => {
            await openRegularOrderPage(page, {
                order: {
                    ...regularOrder,
                    isAsap: false,
                    workTime: "2035-04-12T12:00:00Z",
                },
            });

            const time = page.locator(
                ".order-time-box--scheduled"
            );

            await expect(time).toContainText("Выполнить к");
            await expect(time).toContainText("2035");

            await expect(
                page.locator(".order-time-box--asap")
            ).toHaveCount(0);
        }
    );

    test(
        "показывает льготную комиссию пенсионера",
        async ({ page }) => {
            await openRegularOrderPage(page, {
                creatorBody: {
                    ...creator,
                    isPensioner: true,
                },
            });

            const badge = page.locator(
                ".badge-pensioner-order"
            );

            await expect(badge).toBeVisible();

            await expect(badge).toHaveAttribute(
                "title",
                "Комиссия исполнителя снижена с 100 ₽ до 50 ₽"
            );

            await expect(
                page.locator(".pensioner-order-notice")
            ).toContainText("50 ₽ вместо 100 ₽");
        }
    );

    test(
        "передаёт отклик при оплате сохранённой картой Т-Банка",
        async ({ page }) => {
            await openRegularOrderPage(page, {
                requestStatusBody: {
                    debt: 25000,
                },

                profileBody: {
                    ...viewer,
                    debt: 25000,

                    tbankCardBound: true,

                    tbankCardMask:
                        "МИР •••• 7788",

                    autoCommissionProvider:
                        "tbank",
                },
            });

            const payment =
                await mockDebtPayment(page, {
                    provider: "tbank",
                });

            await openRequestModal(page);

            await page.locator("#detail-request-sum").fill("2500");

            await page.getByLabel("Комментарий заказчику", { exact: true }).fill("Приеду вечером");

            await page.getByRole("button", {
                name: "Отправить запрос",
            }).click();

            const sheet = page.getByRole(
                "dialog",
                {
                    name: "Оплата задолженности",
                    exact: true,
                }
            );

            await expect(sheet).toBeVisible();

            await mockUnifiedPaymentMethods(page, {
                    autoPaymentCard: {
                        mask: "МИР •••• 7788",
                    },
                });

            await sheet.getByRole("button", {
                name: "Оплатить и запросить",
            }).click();

            const paymentDialog = unifiedPaymentDialog(page);
            await expect(paymentDialog).toBeVisible();


            await expect(
                paymentDialog.getByText(
                    "МИР •••• 7788"
                )
            ).toBeVisible();

            expect(
                payment.calls.create
            ).toBe(0);

            await confirmUnifiedPayment(page, {
                    method: "saved_card",
                    cardMask: /МИР •••• 7788/,
                });

            await expect.poll(
                () => payment.calls.create
            ).toBe(1);

            expect(
                payment.calls.bodies[0]
            ).toMatchObject({
                paymentMode:
                    "saved_card",

                expectedAmountKopecks:
                    25000,

                returnPath:
                    "/order/101",

                request: {
                    orderId: 101,
                    proposedSum: 2500,

                    comment:
                        "Приеду вечером",

                    availableAt: null,
                },
            });

            await expect(
                sheet.getByRole("heading", {
                    name: "Проверяем оплату",
                })
            ).toBeVisible();

            expect(
                payment.calls.directRequest
            ).toBe(0);

            payment.confirm();

            await expect(
                sheet.getByRole("heading", {
                    name: "Отклик отправлен",
                })
            ).toBeVisible({
                timeout: 15000,
            });

            expect(
                payment.calls.create
            ).toBe(1);

            expect(
                payment.calls.directRequest
            ).toBe(0);
        }
    );
    test(
        "после возвращения из банка восстанавливает серверный результат",
        async ({ page }) => {
            await openRegularOrderPage(page);

            const payment =
                await mockDebtPayment(page);

            payment.confirm();

            await page.goto(
                `${FRONT_URL}/order/101` +
                "?platform=web" +
                "&debtReturn=1" +
                "&debtIntentId=9001"
            );

            const sheet = page.getByRole(
                "dialog",
                {
                    name: "Оплата задолженности",
                    exact: true,
                }
            );

            await expect(sheet).toBeVisible();

            await expect(
                sheet.getByRole("heading", {
                    name: "Отклик отправлен",
                })
            ).toBeVisible();

            await expect(
                sheet.getByText(
                    "Заказ №101",
                    {
                        exact: true,
                    }
                )
            ).toBeVisible();

            await expect.poll(
                () => page.url()
            ).not.toContain("debtIntentId");

            await expect.poll(
                () => page.url()
            ).not.toContain("debtReturn");

            expect(
                page.url()
            ).toContain("platform=web");

            expect(
                payment.calls.create
            ).toBe(0);

            expect(
                payment.calls.directRequest
            ).toBe(0);

            await sheet.getByRole("button", {
                name: "Понятно",
            }).click();

            await expect(
                sheet
            ).not.toBeVisible();
        }
    );

    test(
        "не сообщает об успешном отклике, если заказ стал недоступен",
        async ({ page }) => {
            await openRegularOrderPage(page);

            const payment =
                await mockDebtPayment(page, {
                    requestStatus:
                        "failed",
                });

            payment.confirm();

            await page.goto(
                `${FRONT_URL}/order/101` +
                "?platform=web" +
                "&debtReturn=1" +
                "&debtIntentId=9001"
            );

            const sheet = page.getByRole(
                "dialog",
                {
                    name: "Оплата задолженности",
                    exact: true,
                }
            );

            await expect(
                sheet
            ).toBeVisible();

            await expect(
                sheet.getByRole("heading", {
                    name: "Платёж подтверждён",
                })
            ).toBeVisible();

            await expect(
                sheet.getByText(
                    "Заказ уже недоступен",
                    {
                        exact: true,
                    }
                )
            ).toBeVisible();

            await expect(
                sheet.getByRole("heading", {
                    name: "Отклик отправлен",
                })
            ).toHaveCount(0);

            expect(
                payment.calls.create
            ).toBe(0);

            expect(
                payment.calls.directRequest
            ).toBe(0);
        }
    );
});


// ============================================================
// ПОЧАСОВОЙ ОТКЛИК ЧЕРЕЗ Т-БАНК
// ============================================================

import {
    hourlyServiceDetails,
    hourlyQuoteHash,
    mockHourlyRequestQuote,
} from "./utils/mockHourlyRequest";

test.describe(
    "OrderPage — hourly-enabled",
    () => {
        test(
            "Т-Банк сохраняет согласованный почасовой тариф",
            async ({ page }) => {
                await openRegularOrderPage(
                    page,

                    {
                        order: {
                            ...regularOrder,

                            serviceDetails:
                                hourlyServiceDetails,
                        },

                        requestStatusBody: {
                            debt: 25000,
                        },

                        profileBody: {
                            ...viewer,

                            debt:
                                25000,

                            yookassaPaymentMethodId:
                                null,

                            tbankCardBound:
                                true,

                            tbankCardMask:
                                "МИР •••• 7788",

                            autoCommissionProvider:
                                "tbank",
                        },
                    }
                );

                const quote =
                    await mockHourlyRequestQuote(page);

                const payment =
                    await mockDebtPayment(
                        page,

                        {
                            provider: "tbank",
                        }
                    );

                await openRequestModal(page);

                await page.locator(
                    "#detail-request-sum"
                ).fill("3000");

                await page.getByLabel(
                    "Комментарий заказчику",

                    { exact: true }
                ).fill("Приеду вечером");

                await page.getByRole("button", {
                    name: "Проверить тариф",
                    exact: true,
                }).click();

                const consent = page.getByRole(
                    "dialog",

                    {
                        name: "Условия оплаты",
                        exact: true,
                    }
                );

                await expect(consent).toBeVisible();

                expect(quote.calls).toHaveLength(1);

                const submit =
                    consent.getByRole("button", {
                        name: "Отправить запрос",
                        exact: true,
                    });

                await expect(submit).toBeDisabled();

                await consent.getByRole("checkbox", {
                    name:
                        /Согласен с условиями почасовой оплаты/,
                }).check();

                await submit.click();

                const sheet = page.getByRole("dialog", {
                    name: "Оплата задолженности",
                    exact: true,
                });

                await expect(sheet).toBeVisible();

                await expect(
                    sheet.locator(
                        ".cc-debt-hourly-summary"
                    )
                ).toContainText(
                    "Тариф согласован"
                );

                await expect(
                    sheet.locator(
                        ".cc-debt-hourly-summary"
                    )
                ).toContainText(
                    /3\s*000/
                );

                expect(payment.calls.create).toBe(0);

                await mockUnifiedPaymentMethods(page, {
                    autoPaymentCard: {
                        mask: "МИР •••• 7788",
                    },
                });

            await sheet.getByRole("button", {
                    name: "Оплатить и запросить",
                    exact: true,
                }).click();

            const paymentDialog = unifiedPaymentDialog(page);
            await expect(paymentDialog).toBeVisible();


                await expect(
                    paymentDialog.getByText("МИР •••• 7788")
                ).toBeVisible();

                await confirmUnifiedPayment(page, {
                    method: "saved_card",
                    cardMask: /МИР •••• 7788/,
                });

                await expect.poll(
                    () => payment.calls.create
                ).toBe(1);

                expect(
                    payment.calls.bodies[0]
                ).toMatchObject({
                    paymentMode:
                        "saved_card",

                    expectedAmountKopecks:
                        25000,

                    returnPath:
                        "/order/101",

                    request: {
                        orderId: 101,

                        proposedSum:
                            3000,

                        comment:
                            "Приеду вечером",

                        availableAt:
                            null,

                        acceptHourlyTerms:
                            true,

                        acceptedQuoteHash:
                            hourlyQuoteHash,
                    },
                });

                expect(
                    payment.calls.directRequest
                ).toBe(0);

                payment.confirm();

                await expect(
                    sheet.getByRole("heading", {
                        name: "Отклик отправлен",
                        exact: true,
                    })
                ).toBeVisible({
                    timeout: 15000,
                });

                expect(payment.calls.create).toBe(1);
                expect(payment.calls.directRequest).toBe(0);
            }
        );
    }
);
