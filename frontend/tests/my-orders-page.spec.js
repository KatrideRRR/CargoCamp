import {
    mockUnifiedPaymentMethods,
    unifiedPaymentDialog,
    confirmUnifiedPayment,
} from "./helpers/unifiedPaymentMocks";

import { test, expect } from "./fixtures/safeTest";

import { mockOrderAssets } from "./utils/mockOrderAssets";
import {
    createMockJwt,
    mockAnonymousRefresh,
} from "./utils/mockAuthSession";

const FRONT_URL = "http://localhost:3100";

const testUser = {
    id: 1,
    username: "creator",
    role: "customer",
    name: "Creator User",
};

const regularOrders = [
    {
        id: 101,
        createdAt: "2026-07-01T10:00:00.000Z",
        type: "Грузоперевозка",
        status: "pending",
        category: { name: "Грузоперевозки" },
        subcategory: { name: "Перевозка мебели" },
        proposedSum: 1500,
        description:
            "Нужно аккуратно перевезти мебель из квартиры в дом. Есть шкаф, стол, несколько коробок и бытовая техника.",
        paymentType: "cash",
        address: "Симферополь, улица Пушкина, 1",
        images: ["/uploads/orders/101/photo1.jpg", "/uploads/orders/101/photo2.jpg"],
    },
    {
        id: 102,
        createdAt: "2026-07-02T10:00:00.000Z",
        type: "Ремонт",
        status: "pending_payment",
        category: { name: "Ремонт" },
        subcategory: { name: "Электрика" },
        proposedSum: 3000,
        description: "Починить розетку и заменить автомат.",
        paymentType: "guarantee",
        address: "Симферополь, Киевская 10",
        images: [],
    },
    {
        id: 103,
        createdAt: "2026-07-03T10:00:00.000Z",
        type: "Старый заказ",
        status: "active",
        category: { name: "Не должен отображаться" },
        subcategory: { name: "Не должен отображаться" },
        proposedSum: 9999,
        description: "Этот заказ не должен быть на странице.",
        paymentType: "cash",
        address: "Скрытый адрес",
        images: [],
    },
];

const requestedExecutors = {
    101: [
        {
            id: 2,
            username: "executor1",
            rating: 4.8,
            ratingCount: 12,
            proposedSum: 1400,
            comment: "Сделаю быстро и аккуратно",
            identityVerified: true,
            isPensioner: false,
        },
        {
            id: 3,
            username: "executor2",
            rating: 4.2,
            ratingCount: 3,
            proposedSum: 1600,
            comment: "",
            identityVerified: false,
            isPensioner: false,
        },
    ],
    102: [],
};

const expressOrders = [
    {
        id: 201,
        kind: "express",
        type: "taxi",
        status: "created",
        creatorId: 1,
        executorId: null,
        createdAt: "2026-07-04T10:00:00.000Z",
        totalPrice: 700,
        paymentType: "cash",
        fromAddress: "Симферополь, улица Пушкина, 1",
        toAddress: "Симферополь, проспект Кирова, 10",
        description: "Экспресс такси",
    },
    {
        id: 202,
        kind: "express",
        type: "courier",
        status: "accepted",
        creatorId: 1,
        executorId: 5,
        createdAt: "2026-07-05T10:00:00.000Z",
        totalPrice: 500,
        paymentType: "cash",
        fromAddress: "Не должен отображаться",
        toAddress: "Не должен отображаться",
        description: "Уже принят",
    },
    {
        id: 203,
        kind: "express",
        type: "taxi",
        status: "created",
        creatorId: 99,
        executorId: null,
        createdAt: "2026-07-06T10:00:00.000Z",
        totalPrice: 900,
        paymentType: "cash",
        fromAddress: "Чужой заказ",
        toAddress: "Чужой заказ",
        description: "Чужой заказ",
    },
];

async function mockPaymentNavigation(page) {
    let openedPaymentUrl = null;

    await page.route("https://payment.example.test/**", async (route) => {
        openedPaymentUrl = route.request().url();

        await route.fulfill({
            status: 200,
            contentType: "text/html",
            body: "<html><body>Payment mock</body></html>",
        });
    });

    return {
        getOpenedUrl: () => openedPaymentUrl,
    };
}

async function setFakeAuth(page, user = testUser) {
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

async function setupMyOrdersMocks(page, options = {}) {
    const {
        user = testUser,
        regular = regularOrders,
        express = expressOrders,
        executors = requestedExecutors,
        profileStatus = 200,
        profileBody = user,
        regularStatus = 200,
        expressStatus = 200,

        expressReservationRequests = {},
        onExpressReservationApprove = null,
    } = options;

    await mockOrderAssets(page);

    await page.route(
        "**/api/auth/location/me",
        async (route) => {
            await route.fulfill({
                status: 200,
                json: {
                    location: {
                        locationAddress:
                            "Симферополь, улица Пушкина, 1",

                        locationLat: 44.9521,
                        locationLng: 34.1024,
                    },
                },
            });
        }
    );

    await page.route(
        "**/api/express/express-addresses/me",
        async (route) => {
            await route.fulfill({
                status: 200,
                json: {
                    success: true,
                    items: [],
                },
            });
        }
    );

    await page.route(
        "**/api/orders/active-orders",
        async (route) => {
            await route.fulfill({
                status: 200,
                json: {
                    success: true,
                    orders: [],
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
                    orders: [],
                },
            });
        }
    );

    await page.route(
        "**/api/express/express-orders/*/reservation/requests",
        async (route) => {
            if (
                route.request().method() !== "GET"
            ) {
                await route.fallback();
                return;
            }

            const match =
                route.request().url().match(
                    /express-orders\/(\d+)\/reservation\/requests/
                );

            const orderId = match?.[1];

            await route.fulfill({
                status: 200,

                json: {
                    success: true,

                    requests:
                        expressReservationRequests[
                            orderId
                            ] || [],
                },
            });
        }
    );

    if (onExpressReservationApprove) {
        await page.route(
            "**/api/express/express-orders/*/reservation/approve",
            async (route) => {
                if (
                    route.request().method() !== "POST"
                ) {
                    await route.fallback();
                    return;
                }

                await onExpressReservationApprove(
                    route
                );
            }
        );
    }

    await page.route("**/api/orders/me/status", async (route) => {
        await route.fulfill({
            status: 200,
            json: {
                debt: 0,
            },
        });
    });

    await page.route("**/api/auth/user/2", async (route) => {
        await route.fulfill({
            status: 200,
            json: {
                id: 2,
                username: "executor1",
                rating: 4.8,
            },
        });
    });

    await page.route("**/api/auth/reviews/user/2", async (route) => {
        await route.fulfill({
            status: 200,
            json: {
                reviews: [],
            },
        });
    });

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

    await page.route("**/api/auth/profile", async (route) => {
        await route.fulfill({
            status: profileStatus,
            contentType: "application/json",
            body: JSON.stringify(profileBody),
        });
    });

    await page.route("**/api/orders/creator/1", async (route) => {
        await route.fulfill({
            status: regularStatus,
            contentType: "application/json",
            body: JSON.stringify(regular),
        });
    });

    await page.route("**/api/express/express-orders/me?mode=created", async (route) => {
        await route.fulfill({
            status: expressStatus,
            contentType: "application/json",
            body: JSON.stringify({
                success: true,
                orders: express,
            }),
        });
    });

    await page.route("**/api/orders/*/requested-executors", async (route) => {
        const match = route.request().url().match(/\/orders\/(\d+)\/requested-executors/);
        const orderId = match?.[1];

        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify(executors[orderId] || []),
        });
    });

    await page.route("**/api/orders/*/approve", async (route) => {
        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
                success: true,
            }),
        });
    });

    await page.route("**/api/orders/*/hide-by-creator", async (route) => {
        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
                success: true,
            }),
        });
    });

    await page.route("**/api/express/express-orders/*/hide-by-creator", async (route) => {
        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
                success: true,
            }),
        });
    });

    await page.route(
        "**/api/payments/order/promotion/retry/prepare",
        async (route) => {
            await route.fulfill({
                status: 200,
                json: {
                    success: true,
                    ready: true,
                    amountKopecks: 5000,
                    restarted: false,
                },
            });
        }
    );

    await page.route("**/api/payments/order/promotion/create", async (route) => {
        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
                success: true,
                confirmationUrl: "https://payment.example.test/confirm",
            }),
        });
    });
}

async function openMyOrdersPage(page, options = {}) {
    await setFakeAuth(page, options.user || testUser);
    await setupMyOrdersMocks(page, options);

    const userId = options.userId || 1;
    const query = options.query || "platform=web";

    await page.goto(`${FRONT_URL}/my-orders/${userId}?${query}`, {

        waitUntil: "domcontentloaded",

        timeout: 30000,

    });

    if (options.waitForPage === false) {
        return;
    }

    if (page.url().includes("/login")) {
        await page.screenshot({
            path: "my-orders-redirected-to-login.png",
            fullPage: true,
        });

        throw new Error("MyOrdersPage редиректит на /login. Fake JWT не применился.");
    }

    await expect(
        page.locator(".cc-my-orders")
    ).toBeVisible({
        timeout: 15000,
    });

    await expect(
        page.getByRole("button", {
            name: "Обычный заказ",
            exact: true,
        })
    ).toBeVisible();

    await expect(page.getByText("Загрузка…")).not.toBeVisible({
        timeout: 15000,
    });
}

function orderCard(page, text) {
    return page.locator(
        ".cc-my-orders .cc-my-order-card"
    ).filter({
        hasText: text,
    });
}

async function clickDeleteInCard(page, cardText) {
    const card = orderCard(page, cardText);

    await card.getByRole("button", { name: /Удалить заказ/i }).click();
}

test.describe("MyOrdersPage", () => {
    test.beforeEach(async ({ page }) => {
        await openMyOrdersPage(page);
    });

    test("отображает компактную страницу моих заказов", async ({ page }) => {
        const container = page.locator(".cc-my-orders");

        await expect(container).toBeVisible();

        await expect(
            container.getByText("Мои заказы", {
                exact: true,
            })
        ).toHaveCount(0);

        await expect(
            container.getByText("Всего:", {
                exact: true,
            })
        ).toHaveCount(0);
        await expect(
            page.getByRole("button", {
                name: "Обычный заказ",
                exact: true,
            })
        ).toBeVisible();

        await expect(
            page.getByRole("button", {
                name: "Экспресс-заказ",
                exact: true,
            })
        ).toBeVisible();
    });

    test("показывает только pending и pending_payment обычные заказы", async ({ page }) => {
        await expect(page.getByText("Заказ №101")).toBeVisible();
        await expect(page.getByText("Заказ №102")).toBeVisible();

        await expect(page.getByText("Заказ №103")).not.toBeVisible();
        await expect(page.getByText("Не должен отображаться")).not.toBeVisible();
    });

    test("показывает только созданные экспресс-заказы без исполнителя", async ({ page }) => {
        await expect(page.getByText("Экспресс №201")).toBeVisible();
        await expect(page.getByText("Экспресс • Такси")).toBeVisible();

        await expect(page.getByText("Экспресс №202")).not.toBeVisible();
        await expect(page.getByText("Экспресс №203")).not.toBeVisible();
        await expect(page.getByText("Чужой заказ")).not.toBeVisible();
    });

    test("отображает три доступных собственных заказа без общего счетчика", async ({ page }) => {
        const container = page.locator(".cc-my-orders");

        await expect(
            container.locator(".cc-my-order-card")
        ).toHaveCount(3);

        await expect(
            orderCard(page, "Заказ №101")
        ).toBeVisible();

        await expect(
            orderCard(page, "Заказ №102")
        ).toBeVisible();

        await expect(
            orderCard(page, "Экспресс №201")
        ).toBeVisible();

        await expect(
            container.getByText("Всего:", {
                exact: true,
            })
        ).toHaveCount(0);
    });

    test(
        "открывает обычный заказ поверх списка заказов",
        async ({ page }) => {
            await page.getByRole("button", {
                name: "Обычный заказ",
                exact: true,
            }).click();

            await expect(page)
                .toHaveURL(/\/create-order/);

            const dialog = page.getByRole(
                "dialog",
                {
                    name: "Создать заказ",
                    exact: true,
                }
            );

            await expect(dialog)
                .toBeVisible();

            await expect(
                page.locator(".cc-my-orders")
            ).toBeAttached();

            await dialog.getByRole("button", {
                name: "Закрыть",
                exact: true,
            }).click();

            await expect(dialog)
                .not.toBeVisible();

            await expect(page)
                .toHaveURL(/\/my-orders\/1/);

            await expect(
                page.getByText("Заказ №101")
            ).toBeVisible();
        }
    );

    test(
        "открывает экспресс-заказ поверх списка заказов",
        async ({ page }) => {
            await page.getByRole("button", {
                name: "Экспресс-заказ",
                exact: true,
            }).click();

            await expect(page)
                .toHaveURL(/\/express/);

            const dialog = page.getByRole(
                "dialog",
                {
                    name: "Экспресс-заказ",
                    exact: true,
                }
            );

            await expect(dialog)
                .toBeVisible();

            await expect(
                page.locator(".cc-my-orders")
            ).toBeAttached();

            await dialog.getByRole("button", {
                name: "Закрыть",
                exact: true,
            }).click();

            await expect(dialog)
                .not.toBeVisible();

            await expect(page)
                .toHaveURL(/\/my-orders\/1/);
        }
    );

    test(
        "предлагает сохранить или удалить черновик при закрытии",
        async ({ page }) => {
            const draftKey =
                "cargocamp:regular-order-draft:v1:1";

            await page.route(
                "**/api/category/search?*",
                async (route) => {
                    expect(
                        route.request().method()
                    ).toBe("GET");

                    await route.fulfill({
                        status: 200,
                        json: {
                            results: [],
                        },
                    });
                }
            );

            await page.getByRole("button", {
                name: "Обычный заказ",
                exact: true,
            }).click();

            const dialog = page.getByRole(
                "dialog",
                {
                    name: "Создать заказ",
                    exact: true,
                }
            );

            await dialog.locator(
                "#order-service-search"
            ).fill(
                "Необходимо выполнить работу"
            );

            await expect(dialog).toBeVisible();

            await dialog.locator(
                "#order-service-search"
            ).blur();

            await expect(
                dialog.locator(".serviceSearchSpinner")
            ).toHaveCount(0);

            const closeButton = dialog.locator(
                ".cc-sheet__header .cc-sheet__close"
            );

            await expect(closeButton).toBeVisible();
            await expect(closeButton).toBeEnabled();

            await closeButton.click();

            const confirmation = page.getByRole(
                "dialog",
                {
                    name: "Сохранить черновик?",
                    exact: true,
                }
            );

            await expect(confirmation)
                .toBeVisible();

            await expect(
                confirmation.getByRole("button", {
                    name: "Сохранить и закрыть",
                    exact: true,
                })
            ).toBeVisible();

            await confirmation.getByRole("button", {
                name: "Продолжить редактирование",
                exact: true,
            }).click();

            await expect(
                page.locator(
                    "#order-service-search"
                )
            ).toHaveValue(
                "Необходимо выполнить работу"
            );

            await expect(dialog).toBeVisible();

            await dialog.locator(
                "#order-service-search"
            ).blur();

            await expect(closeButton).toBeVisible();
            await expect(closeButton).toBeEnabled();

            await closeButton.click();

            await confirmation.getByRole("button", {
                name: "Удалить черновик",
                exact: true,
            }).click();

            await expect(page)
                .toHaveURL(/\/my-orders\/1/);

            await expect(
                page.getByRole("dialog")
            ).toHaveCount(0);

            await expect.poll(
                () => page.evaluate(
                    (key) => localStorage.getItem(key),
                    draftKey
                )
            ).toBeNull();
        }
    );

    test("показывает данные обычного заказа", async ({ page }) => {
        const card = orderCard(page, "Заказ №101");

        await expect(card).toContainText("Грузоперевозка");
        await expect(card).toContainText("Опубликован");
        await expect(card).toContainText("1500 ₽");
        await expect(card).toContainText("Наличные");
        await expect(card).toContainText("Грузоперевозки");
        await expect(card).toContainText("Перевозка мебели");
        await expect(card).toContainText("Симферополь, улица Пушкина, 1");
        await expect(card).toContainText("Нужно аккуратно перевезти мебель");
    });

    test("показывает pending_payment заказ и кнопку оплаты", async ({ page }) => {
        const card = orderCard(page, "Заказ №102");

        await expect(card).toContainText("Ожидает оплаты");
        await expect(card).toContainText("Продвижение не оплачено");
        await expect(card.getByRole("button", { name: "Оплатить" })).toBeVisible();
    });

    test("создаёт оплату продвижения и переходит по ссылке", async ({ page }) => {
        let paymentRequestBody = null;

        const paymentNavigation = await mockPaymentNavigation(page);

        await page.route(
            "**/api/tbank-payments/order/promotion/create",
            async (route) => {
                paymentRequestBody = route.request().postDataJSON();

                await route.fulfill({
                    status: 200,
                    contentType: "application/json",
                    body: JSON.stringify({
                        success: true,
                        confirmationUrl:
                            "https://payment.example.test/confirm",
                    }),
                });
            }
        );

        await mockUnifiedPaymentMethods(page);

        const card = orderCard(page, "Заказ №102");

        await card
            .getByRole("button", { name: "Оплатить" })
            .click();

        await confirmUnifiedPayment(page);

        await expect
            .poll(() => paymentRequestBody, {
                timeout: 10000,
            })
            .toMatchObject({
                orderId: 102,
                paymentMode: "redirect",
            });

        await expect
            .poll(() => paymentNavigation.getOpenedUrl(), {
                timeout: 10000,
            })
            .toBe("https://payment.example.test/confirm");

        await expect(page).toHaveURL(
            "https://payment.example.test/confirm",
            {
                timeout: 10000,
            }
        );
    });

    test("показывает данные экспресс-заказа", async ({ page }) => {
        const card = orderCard(page, "Экспресс №201");

        await expect(card).toContainText("Экспресс • Такси");
        await expect(card).toContainText("Ожидает исполнителя");
        await expect(card).toContainText("700 ₽");
        await expect(card).toContainText("Наличные");
        await expect(card).toContainText("Откуда");
        await expect(card).toContainText("Симферополь, улица Пушкина, 1");
        await expect(card).toContainText("Куда");
        await expect(card).toContainText("Симферополь, проспект Кирова, 10");
        await expect(card).toContainText("Ожидаем, пока заказ примет исполнитель.");
    });

    test("разворачивает и скрывает список исполнителей", async ({ page }) => {
        const card = orderCard(page, "Заказ №101");

        await expect(card).toContainText("Запросы исполнителей");
        await expect(card).toContainText("Список скрыт");

        await card.getByRole("button", { name: "Показать" }).click();

        await expect(card).toContainText("executor1");
        await expect(card).toContainText("executor2");
        await expect(card).toContainText("4.8");
        await expect(card).toContainText("Сделаю быстро и аккуратно");
        await expect(
            card.getByText("Верифицирован", { exact: true })
        ).toBeVisible();

        await expect(
            card.getByText("Верифицирован", { exact: true }).locator("svg")
        ).toHaveCount(1);

        await card.getByRole("button", { name: "Скрыть" }).click();

        await expect(card).toContainText("Список скрыт");
    });

    test("открывает отзывы исполнителя в шторке без перехода", async ({ page }) => {
        const card = orderCard(page, "Заказ №101");
        const originalUrl = page.url();

        await card.getByRole("button", { name: "Показать" }).click();

        await card.getByRole("button", {
            name: "Отзывы",
            exact: true,
        }).first().click();

        const sheet = page.getByRole("dialog", {
            name: "Отзывы об исполнителе",
        });

        await expect(sheet).toBeVisible();

        await expect(
            sheet.getByText("executor1", { exact: true })
        ).toBeVisible();

        await expect(
            sheet.getByText("Пока нет отзывов.", {
                exact: true,
            })
        ).toBeVisible();

        await expect(
            sheet.getByRole("link", {
                name: "Посмотреть заказы пользователя",
            })
        ).toHaveCount(0);

        await expect(page).toHaveURL(originalUrl);

        await sheet.getByRole("button", {
            name: "Закрыть",
            exact: true,
        }).click();

        await expect(sheet).toBeHidden();

        await expect(page).toHaveURL(originalUrl);

        await expect(
            card.getByRole("button", {
                name: "Отзывы",
                exact: true,
            }).first()
        ).toBeVisible();
    });

    test("одобряет исполнителя и переходит в активные заказы", async ({ page }) => {
        let approveRequestBody = null;

        await page.route("**/api/orders/101/approve", async (route) => {
            approveRequestBody = route.request().postDataJSON();

            await route.fulfill({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify({
                    success: true,
                }),
            });
        });

        const card = orderCard(page, "Заказ №101");

        await card.getByRole("button", { name: "Показать" }).click();

        await card.getByRole("button", { name: "Одобрить" }).first().click();

        await expect
            .poll(() => approveRequestBody, {
                timeout: 10000,
            })
            .toEqual({
                executorId: 2,
            });

        await expect(page).toHaveURL(
            /\/active-orders\?view=created&orderId=101&orderType=regular&reason=approved/
        );
    });

    test("если одобрение вернуло confirmationUrl, переходит на оплату", async ({ page }) => {
        let approveRequestBody = null;

        const paymentNavigation = await mockPaymentNavigation(page);

        await page.route(
            "**/api/orders/101/approve",
            async (route) => {
                approveRequestBody = route.request().postDataJSON();

                await route.fulfill({
                    status: 200,
                    contentType: "application/json",
                    body: JSON.stringify({
                        success: true,
                        confirmationUrl:
                            "https://payment.example.test/guarantee",
                    }),
                });
            }
        );

        const card = orderCard(page, "Заказ №101");

        await card
            .getByRole("button", { name: "Показать" })
            .click();

        await card
            .getByRole("button", { name: "Одобрить" })
            .first()
            .click();

        await expect
            .poll(() => approveRequestBody, {
                timeout: 10000,
            })
            .toEqual({
                executorId: 2,
            });

        await expect
            .poll(() => paymentNavigation.getOpenedUrl(), {
                timeout: 10000,
            })
            .toBe("https://payment.example.test/guarantee");

        await expect(page).toHaveURL(
            "https://payment.example.test/guarantee",
            {
                timeout: 10000,
            }
        );
    });

    test("удаляет обычный заказ после подтверждения", async ({ page }) => {
        let hideCalled = false;

        await page.route("**/api/orders/101/hide-by-creator", async (route) => {
            hideCalled = true;

            await route.fulfill({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify({
                    success: true,
                }),
            });
        });

        await clickDeleteInCard(page, "Заказ №101");

        const confirmation = page.getByRole("dialog", {
            name: "Удалить заказ?",
            exact: true,
        });

        await expect(confirmation).toBeVisible();

        expect(hideCalled).toBe(false);

        await confirmation.getByRole("button", {
            name: "Удалить заказ",
            exact: true,
        }).click();


        await expect
            .poll(() => hideCalled, {
                timeout: 10000,
            })
            .toBe(true);

        await expect(confirmation).toBeHidden();

        await expect(orderCard(page, "Заказ №101")).toHaveCount(0);
    });

    test("не удаляет обычный заказ при отмене confirm", async ({ page }) => {
        let hideCalled = false;

        await page.route("**/api/orders/101/hide-by-creator", async (route) => {
            hideCalled = true;

            await route.fulfill({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify({
                    success: true,
                }),
            });
        });

        await clickDeleteInCard(page, "Заказ №101");

        const confirmation = page.getByRole("dialog", {
            name: "Удалить заказ?",
            exact: true,
        });

        await expect(confirmation).toBeVisible();

        expect(hideCalled).toBe(false);

        await confirmation.getByRole("button", {
            name: "Отмена",
            exact: true,
        }).click();

        await expect(confirmation).toBeHidden();


        expect(hideCalled).toBe(false);

        await expect(page.getByText("Заказ №101")).toBeVisible();
    });

    test("удаляет экспресс-заказ после подтверждения", async ({ page }) => {
        let hideCalled = false;

        await page.route("**/api/express/express-orders/201/hide-by-creator", async (route) => {
            hideCalled = true;

            await route.fulfill({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify({
                    success: true,
                }),
            });
        });

        await clickDeleteInCard(page, "Экспресс №201");

        const confirmation = page.getByRole("dialog", {
            name: "Удалить заказ?",
            exact: true,
        });

        await expect(confirmation).toBeVisible();

        expect(hideCalled).toBe(false);

        await confirmation.getByRole("button", {
            name: "Удалить заказ",
            exact: true,
        }).click();


        await expect
            .poll(() => hideCalled, {
                timeout: 10000,
            })
            .toBe(true);

        await expect(confirmation).toBeHidden();

        await expect(orderCard(page, "Экспресс №201")).toHaveCount(0);
    });

    test("открывает модалку изображения и переключает фото", async ({ page }) => {
        const card = orderCard(page, "Заказ №101");

        await card.locator("img").first().click();

        const modal = page.locator(".custom-modal-content").nth(0);
        const modalImage = page.locator(".custom-modal-image").nth(0);

        await expect(modal).toBeVisible();
        await expect(modalImage).toBeVisible();

        await expect(modalImage).toHaveAttribute("src", /photo1\.jpg/);

        await page.evaluate(() => {
            const button = Array.from(document.querySelectorAll(".custom-nav-button"))
                .find((item) => item.getAttribute("aria-label") === "Следующее изображение");

            if (!button) {
                throw new Error("Кнопка следующего изображения не найдена");
            }

            button.click();
        });

        await expect(modalImage).toHaveAttribute("src", /photo2\.jpg/);

        await page.evaluate(() => {
            const button = Array.from(document.querySelectorAll(".custom-nav-button"))
                .find((item) => item.getAttribute("aria-label") === "Предыдущее изображение");

            if (!button) {
                throw new Error("Кнопка предыдущего изображения не найдена");
            }

            button.click();
        });

        await expect(modalImage).toHaveAttribute("src", /photo1\.jpg/);

        await page.evaluate(() => {
            const button = document.querySelector(".custom-close-button");

            if (!button) {
                throw new Error("Кнопка закрытия модалки не найдена");
            }

            button.click();
        });

        await expect(modal).not.toBeVisible();
    });

    test("показывает пустое состояние, если заказов нет", async ({ page }) => {
        await openMyOrdersPage(page, {
            regular: [],
            express: [],
        });

        await expect(page.getByText("Пока нет заказов.")).toBeVisible();
    });

    test("редиректит на главную, если профиль другого пользователя", async ({ page }) => {
        await openMyOrdersPage(page, {
            profileBody: {
                id: 99,
                username: "other",
                role: "customer",
            },
            waitForPage: false,
        });

        await expect(page).toHaveURL(`${FRONT_URL}/`, {
            timeout: 10000,
        });
    });

    test("редиректит на login, если профиль не загрузился", async ({ page }) => {
        // Сервер отклонил попытку обновить сессию.
        await mockAnonymousRefresh(page);

        await openMyOrdersPage(page, {
            profileStatus: 401,
            profileBody: {
                message: "Unauthorized",
            },
            waitForPage: false,
        });

        await expect(page).toHaveURL(/\/login/, {
            timeout: 10000,
        });
    });

    test("поднимает целевой заказ наверх и раскрывает его", async ({ page }) => {
        await openMyOrdersPage(page, {
            query: "platform=web&orderId=101&expand=1",
        });

        const cards = page.locator(
            ".cc-my-orders .cc-my-order-card"
        );

        await expect(cards.first()).toContainText("Заказ №101");

        const firstCard = cards.first();

        await expect(firstCard).toContainText("executor1");
        await expect(firstCard).toContainText("Нужно аккуратно перевезти мебель");
    });
});

// ============================================================
// ЭТАП 6 — БРОНИРОВАНИЕ, ПЛАТЕЖИ И ОШИБКИ ЗАКАЗЧИКА
// ============================================================

const waitingExecutor = {
    ...requestedExecutors[101][0],
    sourceOrderId: 777,
    availableAt: "2035-04-12T18:30:00.000Z",
};

test.describe("MyOrdersPage — дополнительные сценарии", () => {

    test.beforeEach(async ({ page }) => {
        await openMyOrdersPage(page, {
            executors: {
                ...requestedExecutors,
                101: [waitingExecutor],
            },
        });
    });

    test(
        "показывает время освобождения занятого исполнителя",
        async ({ page }) => {
            const card = orderCard(page, "Заказ №101");

            await card.getByRole("button", {
                name: "Показать",
            }).click();

            await expect(card).toContainText(
                "Завершает предыдущий заказ"
            );

            await expect(card).toContainText(
                "Готов приступить"
            );

            await expect(
                card.getByRole("button", {
                    name: "Одобрить с ожиданием",
                })
            ).toBeVisible();
        }
    );

    test(
        "бронирует исполнителя после согласия заказчика",
        async ({ page }) => {
            let reserveBody = null;

            await page.route(
                "**/api/orders/101/reserve",
                async (route) => {
                    reserveBody = route.request().postDataJSON();

                    await route.fulfill({
                        status: 200,
                        json: {
                            success: true,
                        },
                    });
                }
            );

            const card = orderCard(page, "Заказ №101");

            await card.getByRole("button", {
                name: "Показать",
            }).click();


            await card.getByRole("button", {
                name: "Одобрить с ожиданием",
            }).click();



            const confirmation = page.getByRole("dialog", {
                name: "Подождать исполнителя?",
                exact: true,
            });

            await expect(confirmation).toBeVisible();

            expect(reserveBody).toBeNull();

            await confirmation.getByRole("button", {
                name: "Подтвердить ожидание",
                exact: true,
            }).click();

            await expect.poll(
                () => reserveBody
            ).toEqual({
                executorId: 2,
            });

            await expect(page).toHaveURL(
                /\/active-orders\?view=created&orderId=101&orderType=regular&reason=reserved/
            );
        }
    );

    test(
        "не бронирует исполнителя при отказе заказчика",
        async ({ page }) => {
            let reserveRequests = 0;

            await page.route(
                "**/api/orders/101/reserve",
                async (route) => {
                    reserveRequests++;

                    await route.fulfill({
                        status: 200,
                        json: {
                            success: true,
                        },
                    });
                }
            );

            const card = orderCard(page, "Заказ №101");

            await card.getByRole("button", {
                name: "Показать",
            }).click();


            await card.getByRole("button", {
                name: "Одобрить с ожиданием",
            }).click();

            const confirmation = page.getByRole("dialog", {
                name: "Подождать исполнителя?",
                exact: true,
            });

            await expect(confirmation).toBeVisible();

            await confirmation.getByRole("button", {
                name: "Отмена",
                exact: true,
            }).click();

            await expect(confirmation).toBeHidden();
            expect(reserveRequests).toBe(0);

            await expect(page).toHaveURL(
                /\/my-orders\/1/
            );

            await expect(card).toBeVisible();
        }
    );

    test(
        "не предлагает бронирование с ожиданием для гарантийного заказа",
        async ({ page }) => {
            await openMyOrdersPage(page, {
                regular: [
                    {
                        ...regularOrders[0],
                        paymentType: "guarantee",
                    },
                ],
                express: [],
                executors: {
                    101: [waitingExecutor],
                },
            });

            const card = orderCard(page, "Заказ №101");

            await card.getByRole("button", {
                name: "Показать",
            }).click();

            await expect(
                card.getByRole("button", {
                    name: "Одобрить",
                    exact: true,
                })
            ).toBeVisible();

            await expect(
                card.getByRole("button", {
                    name: "Одобрить с ожиданием",
                })
            ).toHaveCount(0);
        }
    );

    test(
        "успешно обрабатывает оплату сохранённой картой Т-Банка",
        async ({ page }) => {
            await openMyOrdersPage(page, {
                profileBody: {
                    ...testUser,
                    yookassaPaymentMethodId: null,
                    tbankCardBound: true,
                    tbankCardMask: "МИР •••• 1234",
                    autoCommissionProvider: "tbank",
                    cardLastFour: "1234",
                },
            });

            let paymentBody = null;

            await page.route(
                "**/api/tbank-payments/order/promotion/create",
                async (route) => {
                    paymentBody = route.request().postDataJSON();

                    await route.fulfill({
                        status: 200,
                        json: {
                            success: true,
                            paidBySavedCard: true,
                            paid: true,
                        },
                    });
                }
            );

            await mockUnifiedPaymentMethods(page, {
                    autoPaymentCard: {
                        mask: "МИР •••• 1234",
                    },
                });

            const card = orderCard(page, "Заказ №102");

            await card.getByRole("button", {
                name: "Оплатить",
            }).click();

            const paymentDialog = unifiedPaymentDialog(page);

            await expect(paymentDialog).toContainText(
                    "МИР •••• 1234"
                );

            await paymentDialog.locator(
                ".cc-payment-submit"
            ).click();

            await expect.poll(() => paymentBody).toMatchObject({
                orderId: 102,
                paymentMode: "saved_card",
            });

            await expect(
                page.getByRole("status")
            ).toContainText(
                "Продвижение оплачено"
            );
        }
    );


    test("оплачивает продвижение через Т-Банк", async ({ page }) => {
        let paymentBody = null;

        const navigation = await mockPaymentNavigation(page);

        await page.route(
            "**/api/tbank-payments/order/promotion/create",
            async (route) => {
                paymentBody = route.request().postDataJSON();

                await route.fulfill({
                    status: 200,
                    json: {
                        success: true,
                        provider: "tbank",
                        confirmationUrl:
                            "https://payment.example.test/confirm",
                    },
                });
            }
        );

        await mockUnifiedPaymentMethods(page);

        const card = orderCard(page, "Заказ №102");

        await card.getByRole("button", {
            name: "Оплатить",
        }).click();



        await confirmUnifiedPayment(page);

        await expect.poll(() => paymentBody).toMatchObject({ orderId: 102 });

        await expect.poll(
            () => navigation.getOpenedUrl()
        ).toBe("https://payment.example.test/confirm");
    });

    test("не создаёт повторный платёж, пока первый ожидает банк", async ({ page }) => {
        let createRequests = 0;
        let openedPreviousPayment = 0;

        await page.route(
            "https://payment.example.test/confirm",
            async route => {
                openedPreviousPayment++;
                await route.fulfill({
                    status: 200,
                    contentType: "text/html",
                    body: "<html><body>Payment page</body></html>",
                });
            }
        );

        await page.route(
            "**/api/payments/order/promotion/retry/prepare",
            async (route) => {
                await route.fulfill({
                    status: 200,
                    json: {
                        success: true,
                        ready: false,
                        provider: "yookassa",
                        status: "pending",
                        confirmationUrl:
                            "https://payment.example.test/confirm",
                    },
                });
            }
        );

        await page.route(
            "**/api/payments/order/promotion/create",
            async (route) => {
                createRequests++;
                await route.fulfill({
                    status: 200,
                    json: { success: true },
                });
            }
        );

        await page.route(
            "**/api/tbank-payments/order/promotion/create",
            async route => {
                createRequests += 1;

                await route.fulfill({
                    json: { success: false },
                });
            }
        );

        const card = orderCard(page, "Заказ №102");

        await card.getByRole("button", {
            name: "Оплатить",
        }).click();

        await expect.poll(
            () => openedPreviousPayment
        ).toBe(1);

        await expect(page).toHaveURL(
            "https://payment.example.test/confirm"
        );

        expect(createRequests).toBe(0);
    });

    test("открывает новую оплату после подтверждённой отмены", async ({ page }) => {
        let preparationBody = null;
        let paymentBody = null;

        await page.route(
            "**/api/payments/order/promotion/retry/prepare",
            async (route) => {
                preparationBody = route.request().postDataJSON();

                await route.fulfill({
                    status: 200,
                    json: {
                        success: true,
                        ready: true,
                        amountKopecks: 5000,
                        restarted: true,
                        previousPaymentId: "cancelled_1",
                    },
                });
            }
        );

        await page.route(
            "**/api/tbank-payments/order/promotion/create",
            async (route) => {
                paymentBody = route.request().postDataJSON();

                await route.fulfill({
                    status: 200,
                    json: {
                        success: true,
                        paymentId: "new_payment_2",
                        paidBySavedCard: true,
                        paid: false,
                    },
                });
            }
        );

        await mockUnifiedPaymentMethods(page);

        const card = orderCard(page, "Заказ №102");

        await card.getByRole("button", {
            name: "Оплатить",
        }).click();

        await confirmUnifiedPayment(page);

        await expect.poll(() => preparationBody).toMatchObject({ orderId: 102 });

        await expect.poll(() => paymentBody).toMatchObject({
                orderId: 102,
                paymentMode: "redirect",
            });
    });

});

test(
    "заказчик подтверждает предложение следующего экспресс-заказа",
    async ({ page }) => {
        let approvalBody = null;

        const createdOrders =
            structuredClone(expressOrders);

        const proposal = {
            id: 501,

            executor: {
                id: 20,

                username:
                    "Тестовый водитель",

                rating: 4.9,

                vehicleBrand:
                    "Toyota",

                vehicleModel:
                    "Camry",

                vehicleColor:
                    "Белый",
            },

            expiresAt:
                new Date(
                    Date.now() + 120000
                ).toISOString(),
        };

        await openMyOrdersPage(page, {
            express: createdOrders,

            expressReservationRequests: {
                201: [proposal],
            },

            onExpressReservationApprove:
                async (route) => {
                    approvalBody =
                        route.request()
                            .postDataJSON();

                    const index =
                        createdOrders.findIndex(
                            (order) =>
                                Number(order.id) === 201
                        );

                    if (index >= 0) {
                        createdOrders[index] = {
                            ...createdOrders[index],

                            status: "reserved",

                            executorId: 20,
                        };
                    }

                    await route.fulfill({
                        status: 200,

                        json: {
                            success: true,

                            order: {
                                id: 201,

                                status: "reserved",

                                executorId: 20,
                            },
                        },
                    });
                },
        });

        const card =
            orderCard(
                page,
                "Экспресс №201"
            );

        const proposals =
            card.locator(
                ".cc-express-requests"
            );

        await expect(
            proposals
        ).toBeVisible();

        await expect(
            proposals
        ).toContainText(
            "Тестовый водитель"
        );

        await expect(
            proposals
        ).toContainText(
            "Toyota Camry"
        );

        page.once(
            "dialog",
            (dialog) =>
                dialog.accept()
        );

        await proposals.getByRole(
            "button",
            {
                name:
                    "Согласиться подождать",

                exact: true,
            }
        ).click();

        await expect
            .poll(
                () => approvalBody
            )
            .toEqual({
                requestId: 501,
            });

        await expect(
            card
        ).toHaveCount(0);
    }
);


// ============================================================
// СОГЛАСОВАНИЕ ПОЧАСОВОГО ТАРИФА ЗАКАЗЧИКОМ
// ============================================================

const hourlyCustomerExecutor = {
    ...requestedExecutors[101][0],

    proposedSum: 3000,

    hourlyTermsHash:
        "a".repeat(64),

    hourlyAgreement: {
        schemaVersion: 1,

        mode: "hourly",

        calculator: "cargo_hourly",

        roundingMinutes: 30,

        minimumHalfHourBlocks: 4,

        minimumHours: 2,

        agreedMinimumPriceKopecks:
            300000,

        firstHourPriceKopecks:
            180000,

        nextHourPriceKopecks:
            120000,

        recommendedFirstHourPriceKopecks:
            150000,

        recommendedNextHourPriceKopecks:
            100000,

        priceConfigVersion: 1,
    },
};

async function prepareHourlyCustomerOrder(
    page,
    {
        waiting = false,
        reject = false,
    } = {}
) {
    const executor = {
        ...hourlyCustomerExecutor,

        ...(waiting
            ? {
                sourceOrderId: 99,

                availableAt:
                    "2035-04-12T18:30:00.000Z",
            }
            : {}),
    };

    const state = {
        calls: 0,
        body: null,
        alerts: [],
    };

    await openMyOrdersPage(page, {
        executors: {
            ...requestedExecutors,

            101: [executor],
        },
    });

    page.on("dialog", async (dialog) => {
        state.alerts.push(dialog.message());
        await dialog.accept();
    });

    const action = waiting
        ? "reserve"
        : "approve";

    await page.route(
        `**/api/orders/101/${action}`,
        async (route) => {
            expect(
                route.request().method()
            ).toBe("POST");

            state.calls++;

            state.body =
                route.request().postDataJSON();

            await route.fulfill({
                status: reject ? 409 : 200,

                json: reject
                    ? {
                        message:
                            "Почасовые условия изменились",
                    }
                    : {
                        success: true,
                    },
            });
        }
    );

    const card =
        orderCard(page, "Заказ №101");

    await card.getByRole("button", {
        name: "Показать",
        exact: true,
    }).click();

    const dialog = page.getByRole(
        "dialog",
        {
            name: "Согласование тарифа",
            exact: true,
        }
    );

    return {
        state,
        card,
        dialog,

        async openConsent() {
            await card.getByRole("button", {
                name: waiting
                    ? "Одобрить с ожиданием"
                    : "Одобрить",

                exact: true,
            }).click();

            await expect(dialog).toBeVisible();
        },
    };
}

test.describe(
    "MyOrdersPage — согласование почасового тарифа",
    () => {
        test(
            "назначает исполнителя только после согласования тарифа",
            async ({ page }) => {
                const {
                    state,
                    card,
                    dialog,
                    openConsent,
                } = await prepareHourlyCustomerOrder(page);

                await expect(card).toContainText(
                    "Минимальная стоимость"
                );

                await expect(card).toContainText(
                    "Почасовая оплата"
                );

                await expect(card).toContainText(
                    /1\s*200\s*₽/
                );

                await openConsent();

                const button =
                    dialog.getByRole("button", {
                        name: "Назначить исполнителя",
                        exact: true,
                    });

                await expect(button).toBeDisabled();

                expect(state.calls).toBe(0);

                await expect(
                    dialog.locator(
                        ".cc-hourly-terms__hero strong"
                    )
                ).toHaveText(/3\s*000\s*₽/);

                await dialog.getByRole(
                    "checkbox",
                    {
                        name:
                            /Согласен с условиями почасовой оплаты/,
                    }
                ).check();

                await expect(button).toBeEnabled();

                await button.click();

                await expect.poll(
                    () => state.calls
                ).toBe(1);

                expect(state.body).toEqual({
                    executorId: 2,

                    acceptedHourlyTermsHash:
                        "a".repeat(64),
                });

                await expect(page).toHaveURL(
                    /\/active-orders\?view=created&orderId=101&orderType=regular&reason=approved/
                );
            }
        );

        test(
            "закрытие шторки сбрасывает согласие заказчика",
            async ({ page }) => {
                const {
                    state,
                    dialog,
                    openConsent,
                } = await prepareHourlyCustomerOrder(page);

                await openConsent();

                const consent = dialog.getByRole(
                    "checkbox",
                    {
                        name:
                            /Согласен с условиями почасовой оплаты/,
                    }
                );

                await consent.check();

                await dialog.getByRole("button", {
                    name: "Отмена",
                    exact: true,
                }).click();

                await expect(dialog).toBeHidden();

                expect(state.calls).toBe(0);

                await openConsent();

                await expect(consent).not.toBeChecked();

                await expect(
                    dialog.getByRole("button", {
                        name: "Назначить исполнителя",
                        exact: true,
                    })
                ).toBeDisabled();

                expect(state.calls).toBe(0);
            }
        );

        test(
            "бронирует занятого исполнителя с согласованным тарифом",
            async ({ page }) => {
                const {
                    state,
                    dialog,
                    openConsent,
                } = await prepareHourlyCustomerOrder(
                    page,
                    { waiting: true }
                );

                await openConsent();

                await expect(dialog).toContainText(
                    "Исполнитель завершает предыдущий"
                );

                const button =
                    dialog.getByRole("button", {
                        name: "Подтвердить ожидание",
                        exact: true,
                    });

                await expect(button).toBeDisabled();

                expect(state.calls).toBe(0);

                await dialog.getByRole(
                    "checkbox",
                    {
                        name:
                            /Согласен с условиями почасовой оплаты/,
                    }
                ).check();

                await button.click();

                await expect.poll(
                    () => state.calls
                ).toBe(1);

                expect(state.body).toEqual({
                    executorId: 2,

                    acceptedHourlyTermsHash:
                        "a".repeat(64),
                });

                await expect(page).toHaveURL(
                    /\/active-orders\?view=created&orderId=101&orderType=regular&reason=reserved/
                );
            }
        );

        test(
            "отклонённый тариф требует повторного согласования",
            async ({ page }) => {
                const {
                    state,
                    card,
                    dialog,
                    openConsent,
                } = await prepareHourlyCustomerOrder(
                    page,
                    { reject: true }
                );

                await openConsent();

                await dialog.getByRole(
                    "checkbox",
                    {
                        name:
                            /Согласен с условиями почасовой оплаты/,
                    }
                ).check();

                await dialog.getByRole("button", {
                    name: "Назначить исполнителя",
                    exact: true,
                }).click();

                await expect.poll(
                    () => state.alerts.some(
                        message => message.includes(
                            "Почасовые условия изменились"
                        )
                    )
                ).toBe(true);

                await expect(dialog).toBeHidden();

                await expect(page).toHaveURL(
                    /\/my-orders\/1/
                );

                expect(state.calls).toBe(1);

                await expect(
                    card.getByRole("button", {
                        name: "Одобрить",
                        exact: true,
                    })
                ).toBeVisible();

                await openConsent();

                await expect(
                    dialog.getByRole("checkbox")
                ).not.toBeChecked();

                await expect(
                    dialog.getByRole("button", {
                        name: "Назначить исполнителя",
                        exact: true,
                    })
                ).toBeDisabled();

                expect(state.calls).toBe(1);
            }
        );
    }
);
