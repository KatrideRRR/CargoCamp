import {
    mockUnifiedPaymentMethods,
    unifiedPaymentDialog,
    confirmUnifiedPayment,
} from "./helpers/unifiedPaymentMocks";

import { test, expect } from "./fixtures/safeTest";

import {
    mockOrderAssets,
} from "./utils/mockOrderAssets";
import {
    mockNotificationSocket,
} from "./utils/mockNotificationSocket";
import {
    mockDebtPayment,
} from "./utils/mockDebtPayment";
import { createMockJwt } from "./utils/mockAuthSession";

const FRONT_URL = "http://localhost:3100";

const viewer = {
    id: 2,
    username: "Артем",
    role: "executor",
    debt: 0,
    locationLat: 44.9521,
    locationLng: 34.1024,
    locationAddress: "Симферополь, улица Пушкина, 1",
    preferredCategoryIds: [1],
};

const creator = {
    id: 1,
    username: "Иван",
    rating: 4.7,
    complaintsCount: 2,
};

const categories = [
    { id: 1, name: "Грузы" },
    { id: 2, name: "Ремонт" },
    { id: 3, name: "Такси" },
    { id: 4, name: "Курьер" },
];

const subcategories = [
    { id: 10, name: "Мебель", categoryId: 1 },
    { id: 11, name: "Вывоз мусора", categoryId: 1 },
];

const regularOrders = [
    {
        id: 101,
        type: "Доставка",
        description: "Привезти груз",
        address: "Симферополь, улица Ленина, 5",
        paymentType: "cash",
        proposedSum: 500,
        creatorId: 1,
        executorId: null,
        images: ["/uploads/orders/101/photo1.jpg", "/uploads/orders/101/photo2.jpg"],
        categoryId: 1,
        subcategoryId: 10,
        category: { id: 1, name: "Грузы" },
        subcategory: { id: 10, name: "Мебель" },
        service: { name: "Перевозка" },
        coordinates: "44.9530,34.1030",
        createdAt: "2026-07-01T10:00:00.000Z",
        status: "pending",
        is_recommended: true,
        is_highlighted: true,
        taxi_courier: false,
    },
    {
        id: 102,
        type: "Ремонт",
        description: "Починить розетку",
        address: "Симферополь, Киевская 10",
        paymentType: "guarantee",
        proposedSum: 1500,
        creatorId: 1,
        executorId: null,
        images: [],
        categoryId: 2,
        subcategoryId: 20,
        category: { id: 2, name: "Ремонт" },
        subcategory: { id: 20, name: "Электрика" },
        service: null,
        coordinates: "44.9540,34.1040",
        createdAt: "2026-07-02T10:00:00.000Z",
        status: "pending",
        is_recommended: false,
        is_highlighted: false,
        taxi_courier: false,
    },
    {
        id: 103,
        type: "Далеко",
        description: "Дальний заказ не должен попадать в радиус",
        address: "Москва",
        paymentType: "cash",
        proposedSum: 9999,
        creatorId: 1,
        executorId: null,
        images: [],
        categoryId: 1,
        subcategoryId: 10,
        category: { id: 1, name: "Грузы" },
        subcategory: { id: 10, name: "Мебель" },
        service: null,
        coordinates: "55.7558,37.6176",
        createdAt: "2026-07-03T10:00:00.000Z",
        status: "pending",
        is_recommended: false,
        is_highlighted: false,
        taxi_courier: false,
    },
    {
        id: 104,
        type: "Свой заказ",
        description: "Это мой заказ",
        address: "Симферополь, рядом",
        paymentType: "cash",
        proposedSum: 1000,
        creatorId: 2,
        executorId: null,
        images: [],
        categoryId: 1,
        subcategoryId: 10,
        category: { id: 1, name: "Грузы" },
        subcategory: { id: 10, name: "Мебель" },
        service: null,
        coordinates: "44.9535,34.1035",
        createdAt: "2026-07-04T10:00:00.000Z",
        status: "pending",
        is_recommended: false,
        is_highlighted: false,
        taxi_courier: false,
    },
];

const expressOrders = [
    {
        id: 201,
        type: "taxi",
        status: "created",
        creatorId: 1,
        executorId: null,
        createdAt: "2026-07-05T10:00:00.000Z",
        totalPrice: 700,
        paymentType: "cash",
        fromAddress: "Симферополь, улица Пушкина, 1",
        toAddress: "Симферополь, проспект Кирова, 10",
        fromLat: 44.9525,
        fromLng: 34.1028,
        toLat: 44.9489,
        toLng: 34.0987,
        description: "Нужно такси",
        subcategory: null,
    },
    {
        id: 202,
        type: "courier",
        status: "created",
        creatorId: 1,
        executorId: null,
        createdAt: "2026-07-06T10:00:00.000Z",
        totalPrice: 500,
        paymentType: "cash",
        fromAddress: "Симферополь, центр",
        toAddress: "Симферополь, вокзал",
        fromLat: 44.9526,
        fromLng: 34.1029,
        toLat: 44.9500,
        toLng: 34.1000,
        description: "Доставить документы",
        subcategory: "Документы",
    },
];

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

async function setupOrdersMocks(page, options = {}) {
    const {
        profileBody = viewer,
        creatorBody = creator,
        profileStatus = 200,
        orders = regularOrders,
        express = expressOrders,
        categoriesBody = categories,
        subcategoriesBody = subcategories,
        activeRegular = [],
        activeExpress = [],
        statusDebt = 0,
        requestPostStatus = 200,
        requestPostBody = { success: true },
        acceptStatus = 200,
        acceptBody = { success: true },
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

    /*
 * Переход со списка в детальную страницу
 * обычного заказа.
 */
    await page.route(
        "**/api/orders/101",
        async (route) => {
            await route.fulfill({
                status: 200,
                json: regularOrders[0],
            });
        }
    );

    /*
     * Переход со списка в детальную страницу
     * экспресс-заказа.
     */
    await page.route(
        "**/api/express/express-orders/201",
        async (route) => {
            await route.fulfill({
                status: 200,
                json: {
                    success: true,
                    order: expressOrders[0],
                },
            });
        }
    );

    /*
     * Переход на страницу отзывов заказчика.
     */
    await page.route(
        "**/api/auth/user/1",
        async (route) => {
            await route.fulfill({
                status: 200,
                json: creatorBody,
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

    await page.route("**/api/auth/profile", async (route) => {
        await route.fulfill({
            status: profileStatus,
            contentType: "application/json",
            body: JSON.stringify(profileBody),
        });
    });

    await page.route("**/api/orders/all", async (route) => {
        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify(orders),
        });
    });

    await page.route("**/api/express/express-orders/available", async (route) => {
        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
                success: true,
                orders: express,
            }),
        });
    });

    await page.route("**/api/category", async (route) => {
        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify(categoriesBody),
        });
    });

    await page.route("**/api/category/subcategory/*", async (route) => {
        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify(subcategoriesBody),
        });
    });

    await page.route("**/api/auth/1", async (route) => {
        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify(creatorBody),
        });
    });

    await page.route("**/api/auth/2", async (route) => {
        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
                ...viewer,
                username: "Артем",
            }),
        });
    });

    await page.route("**/api/orders/active-orders", async (route) => {
        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
                orders: activeRegular,
            }),
        });
    });


    await page.route(
        "**/api/orders/pending-act-signatures",
        async (route) => {
            await route.fulfill({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify({
                    acts: [],
                    missingOrderIds: [],
                }),
            });
        }
    );


    await page.route("**/api/express/express-orders/me?mode=active", async (route) => {
        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
                orders: activeExpress,
            }),
        });
    });

    await page.route("**/api/orders/me/status", async (route) => {
        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
                debt: statusDebt,
            }),
        });
    });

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

    await page.route("**/api/payments/status**", async (route) => {
        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
                status: "succeeded",
            }),
        });
    });

    await page.route("https://geocode-maps.yandex.ru/1.x/**", async (route) => {
        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
                response: {
                    GeoObjectCollection: {
                        featureMember: [
                            {
                                GeoObject: {
                                    metaDataProperty: {
                                        GeocoderMetaData: {
                                            text: "Россия, Республика Крым, Симферополь, улица Пушкина, 1",
                                        },
                                    },
                                    name: "Симферополь, улица Пушкина, 1",
                                    Point: {
                                        pos: "34.1024 44.9521",
                                    },
                                },
                            },
                        ],
                    },
                },
            }),
        });
    });
}

async function openAvailableOrder(page, orderText) {
    const cardText = orderText.replace(
        /^Экспресс №/,
        "Заказ №"
    );

    const card = page
        .locator(".cc-available-order")
        .filter({
            hasText: cardText,
        });

    await expect(card).toBeVisible();

    await card.locator(
        ".cc-available-order__button"
    ).click();

    const dialog = page.getByRole(
        "dialog",
        {
            name: "Подробности заказа",
            exact: true,
        }
    );

    await expect(dialog).toBeVisible();

    await expect(dialog).toContainText(
        orderText
    );

    return dialog;
}

async function openDetailsFromCard(page, card) {
    await card.locator(
        ".cc-available-order__button"
    ).click();

    const dialog = page.getByRole(
        "dialog",
        {
            name: "Подробности заказа",
            exact: true,
        }
    );

    await expect(dialog).toBeVisible();

    return dialog;
}

async function openOrdersPage(page, options = {}) {
    await setFakeAuth(page, options.profileBody || viewer);
    await setupOrdersMocks(page, options);

    const query = options.query || "platform=web";

    await page.goto(`${FRONT_URL}/orders?${query}`, {

        waitUntil: "domcontentloaded",

        timeout: 30000,

    });

    if (options.waitForPage === false) return;

    await expect(page.locator(".orders-page")).toBeVisible({
        timeout: 15000,
    });
}

function orderCard(page, text) {
    return page.locator(".orders-list > .cc-available-order").filter({
        hasText: text,
    });
}

async function openFilters(page) {
    await page.getByRole("button", { name: /Фильтры/i }).click();

    await expect(
        page.getByRole("dialog", {
            name: "Фильтры",
            exact: true,
        })
    ).toBeVisible({
        timeout: 10000,
    });
}

async function openRequestModal(page, cardText = "Заказ №101") {
    const card = orderCard(page, cardText);

    await card.locator(
        ".cc-available-order__button"
    ).click();

    const details = page.getByRole(
        "dialog",
        {
            name: "Подробности заказа",
            exact: true,
        }
    );

    await expect(details).toBeVisible();

    await details.getByRole("button", {
        name: "Запросить выполнение",
        exact: true,
    }).click();

    await expect(page.locator(".request-order-content")).toBeVisible({
        timeout: 10000,
    });
}

async function clickByDom(page, selector, textIncludes) {
    await page.evaluate(({ selector, textIncludes }) => {
        const items = Array.from(document.querySelectorAll(selector));
        const element = textIncludes
            ? items.find((item) => item.textContent?.includes(textIncludes))
            : items[0];

        if (!element) {
            throw new Error(`Элемент не найден: ${selector} ${textIncludes || ""}`);
        }

        element.click();
    }, {
        selector,
        textIncludes,
    });
}

test.describe("OrdersPage", () => {
    test.beforeEach(async ({ page }) => {
        await openOrdersPage(page);
    });

    test("отображает страницу всех заказов", async ({ page }) => {
        await expect(page.locator(".orders-page")).toBeVisible();
        await expect(
            page.locator(".orders-title")
        ).toHaveCount(0);

        await expect(
            page.getByRole("button", {
                name: "Местоположение",
                exact: true,
            })
        ).toBeVisible();

        await expect(page.locator(".orders-subtitle")).toContainText("Радиус:");
        await expect(page.locator(".orders-subtitle")).toContainText("50 км");
        await expect(page.locator(".orders-subtitle")).toContainText("Найдено:");

        await expect(page.getByRole("button", { name: /Карта/i })).toBeVisible();
        await expect(page.getByRole("button", { name: /Фильтры/i })).toBeVisible();
    });

    test("ставит web-класс при platform=web", async ({ page }) => {
        await openOrdersPage(page, {
            query: "platform=web",
        });

        await expect(page.locator(".orders-page")).toHaveClass(/orders-page--web/);
    });

    test("ставит ios-класс при platform=ios", async ({ page }) => {
        await openOrdersPage(page, {
            query: "platform=ios",
        });

        await expect(page.locator(".orders-page")).toHaveClass(/orders-page--ios/);
    });

    test("ставит android-класс при platform=android", async ({ page }) => {
        await openOrdersPage(page, {
            query: "platform=android",
        });

        await expect(page.locator(".orders-page")).toHaveClass(/orders-page--android/);
    });

    test(
        "активный экспресс-заказ блокирует отклик на обычный",
        async ({ page }) => {
            await openOrdersPage(page, {
                activeExpress: [
                    {
                        id: 909,
                        executorId: 2,
                        status: "accepted",
                    },
                ],
            });

            const card = orderCard(
                page,
                "Заказ №101"
            );

        await card.locator(
            ".cc-available-order__button"
        ).click();

        const details = page.getByRole("dialog", {
            name: "Подробности заказа",
            exact: true,
        });

        await expect(details).toBeVisible();


            await expect(
                details.getByRole(
                    "button",
                    {
                        name: "Запросить выполнение",
                    }
                )
            ).toBeDisabled();

            await expect(
                details.locator(".blocked-order-hint")
            ).toContainText(
                "активный экспресс-заказ"
            );
        }
    );

    test(
        "активный обычный заказ блокирует принятие экспресс-заказа",
        async ({ page }) => {
            await openOrdersPage(page, {
                activeRegular: [
                    {
                        id: 777,
                        executorId: 2,
                        status: "active",
                    },
                ],
            });

            const card = orderCard(
                page,
                "Заказ №201"
            );

        await card.locator(
            ".cc-available-order__button"
        ).click();

        const details = page.getByRole("dialog", {
            name: "Подробности заказа",
            exact: true,
        });

        await expect(details).toBeVisible();


            await expect(
                details.getByRole(
                    "button",
                    {
                        name: "Принять",
                    }
                )
            ).toBeDisabled();

            await expect(
                details.locator(".blocked-order-hint")
            ).toContainText(
                "активный обычный заказ"
            );
        }
    );

    test("показывает обычные заказы в радиусе", async ({ page }) => {
        const card = orderCard(page, "Заказ №101");

        await expect(card).toBeVisible();
        await expect(card).toContainText("Привезти груз");
        await expect(card).toContainText("Симферополь, улица Ленина, 5");
        await expect(card).toContainText("Грузы • Мебель • Перевозка");
        await expect(card.locator(".pay-price")).toHaveText("500 ₽");

        await expect(page.getByText("Заказ №103")).not.toBeVisible();
        await expect(page.getByText("Дальний заказ не должен попадать в радиус")).not.toBeVisible();
    });

    test("показывает express-заказы как обычные карточки", async ({ page }) => {
        const taxiCard = orderCard(page, "Заказ №201");
        const courierCard = orderCard(page, "Заказ №202");

        await expect(taxiCard).toBeVisible();
        await expect(taxiCard).toContainText("Нужно такси");
        await expect(taxiCard).toContainText("Такси");
        await expect(taxiCard.locator(".pay-price")).toHaveText("700 ₽");

        await expect(courierCard).toBeVisible();
        await expect(courierCard).toContainText("Доставить документы");
        await expect(courierCard).toContainText("Курьер");
    });

    test("показывает расстояние до заказов", async ({ page }) => {
        const card = orderCard(page, "Заказ №101");

        await expect(card.locator(".badge-distance")).toContainText("км");
    });

    test("подсвечивает рекомендованный и выделенный заказ", async ({ page }) => {
        const card = orderCard(page, "Заказ №101");

        await expect(card).toHaveClass(/recommended/);
        await expect(card).toHaveClass(/highlighted/);
        await expect(card).toContainText("В приоритете");
    });


    test("собственные заказы исключены из списка и счетчика", async ({ page }) => {
        await openOrdersPage(page, {
            profileBody: {
                ...viewer,
                preferredCategoryIds: [],
            },

            orders: regularOrders,

            express: [
                ...expressOrders,
                {
                    ...expressOrders[0],
                    id: 203,
                    creatorId: viewer.id,
                    description: "Мой экспресс-заказ",
                },
            ],
        });

        await expect(
            orderCard(page, "Заказ №101")
        ).toBeVisible();

        for (const id of [104, 203, 103]) {
            await expect(
                orderCard(page, `Заказ №${id}`)
            ).toHaveCount(0);
        }

        await expect(
            page.locator(".orders-list > .cc-available-order")
        ).toHaveCount(4);

        await expect(
            page.locator(".orders-subtitle")
        ).toContainText(/Найдено:\s*4/);

        await expect(
            page.locator(".orders-subtitle")
        ).not.toContainText("Всего:");
    });

    test("чужой обычный pending заказ можно запросить", async ({ page }) => {
        const card = orderCard(page, "Заказ №101");

        await card.locator(
            ".cc-available-order__button"
        ).click();

        const details = page.getByRole("dialog", {
            name: "Подробности заказа",
            exact: true,
        });

        await expect(details).toBeVisible();


        await expect(details.locator(".order-card")).toHaveClass(/can-take/);
        await expect(details).toContainText("Можно взять");
        await expect(details.getByRole("button", { name: "Запросить выполнение" })).toBeVisible();
    });

    test(
        "открывает подробности обычного заказа без перехода",
        async ({ page }) => {
            const previousUrl = page.url();

            const dialog = await openAvailableOrder(
                page,
                "Заказ №101"
            );

            await expect(dialog)
                .toContainText("500 ₽");

            await expect(page)
                .toHaveURL(previousUrl);

            await dialog.getByRole("button", {
                name: "Закрыть",
                exact: true,
            }).click();

            await expect(dialog)
                .not.toBeVisible();

            await expect(page)
                .toHaveURL(previousUrl);
        }
    );

    test(
        "открывает подробности экспресс-заказа без перехода",
        async ({ page }) => {
            const previousUrl = page.url();

            const dialog = await openAvailableOrder(
                page,
                "Экспресс №201"
            );

            await expect(dialog)
                .toContainText("700 ₽");

            await expect(page)
                .toHaveURL(previousUrl);

            await dialog.getByRole("button", {
                name: "Закрыть",
                exact: true,
            }).click();

            await expect(dialog)
                .not.toBeVisible();
        }
    );

    test(
        "показывает предварительную комиссию исполнителя",
        async ({ page }) => {
            const card = page
                .locator(".cc-available-order")
                .filter({
                    hasText: "Заказ №101",
                });

            await expect(card)
                .toBeVisible();

            await expect(
                card.locator(
                    ".cc-order-commission-label"
                )
            ).toContainText("Комиссия");

            await expect(
                card.locator(
                    ".cc-order-commission-label strong"
                )
            ).toHaveText("100 ₽");

            await expect(
                card.locator(".cc-order-commission-label del")
            ).toHaveText("200 ₽");
        }
    );

    test(
        "выбранная категория сохраняется при повторном открытии фильтров",
        async ({ page }) => {
            await openFilters(page);

            const dialog = page.getByRole("dialog", {
                name: "Фильтры",
                exact: true,
            });

            const category = dialog.getByRole("button", {
                name: "Грузы",
                exact: true,
            });

            await category.click();

            await expect(category).toHaveAttribute(
                "aria-pressed",
                "true"
            );

            await expect(
                dialog.getByRole("switch", {
                    name: "Мои профессии",
                    exact: true,
                })
            ).not.toBeChecked();

            await dialog.getByRole("button", {
                name: /^Показать \(\d+\)$/,
            }).click();

            await expect(dialog).not.toBeVisible();

            await expect(
                orderCard(page, "Заказ №101")
            ).toBeVisible();

            await expect(
                orderCard(page, "Заказ №102")
            ).toHaveCount(0);

            await openFilters(page);

            await expect(category).toHaveAttribute(
                "aria-pressed",
                "true"
            );
        }
    );

    test("переходит на страницу жалоб", async ({ page }) => {
        const card = orderCard(page, "Заказ №101");

        await card.locator(
            ".cc-available-order__button"
        ).click();

        const details = page.getByRole("dialog", {
            name: "Подробности заказа",
            exact: true,
        });

        await expect(details).toBeVisible();


        const link = details.getByRole("link", {
            name: /Жалобы/i,
        });

        await expect(link).toHaveAttribute("href", "/complaints/1");

        await link.click();

        await expect(page).toHaveURL(/\/complaints\/1/);
    });

    test("переключает вкладку В приоритете", async ({ page }) => {
        await page.getByRole("button", { name: "В приоритете" }).click();

        await expect(page.getByRole("button", { name: "В приоритете" })).toHaveClass(/active/);

        await expect(page.getByText("Заказ №101")).toBeVisible();
        await expect(page.getByText("Заказ №102")).not.toBeVisible();
        await expect(page.getByText("Заказ №201")).not.toBeVisible();
    });

    test("переключает вкладку Курьер / Такси", async ({ page }) => {
        await page.getByRole("button", { name: "Курьер / Такси" }).click();

        await expect(page.getByRole("button", { name: "Курьер / Такси" })).toHaveClass(/active/);

        await expect(page.getByText("Заказ №201")).toBeVisible();
        await expect(page.getByText("Заказ №202")).toBeVisible();
        await expect(page.getByText("Заказ №101")).not.toBeVisible();
    });

    test(
        "открывает и закрывает шторку фильтров",
        async ({ page }) => {
            await page.getByRole("button", {
                name: "Фильтры",
                exact: true,
            }).click();

            const dialog = page.getByRole(
                "dialog",
                {
                    name: "Фильтры",
                    exact: true,
                }
            );

            await expect(dialog)
                .toBeVisible();

            await expect(dialog)
                .toContainText("Профессии");

            await dialog.getByRole("button", {
                name: "Закрыть",
                exact: true,
            }).click();

            await expect(dialog)
                .not.toBeVisible();
        }
    );

    test("показывает профессии из профиля в фильтрах", async ({ page }) => {
        await openFilters(page);

        await expect(page.locator(".cc-market-filter-professions")).toContainText("Профессии из профиля");
        await expect(page.locator(".cc-market-filter-professions")).toContainText("Грузы");
        await expect(
            page.getByRole("switch", {
                name: "Мои профессии",
                exact: true,
            })
        ).toBeChecked();
    });

    test("не дублирует Такси и Курьер в обычных категориях", async ({ page }) => {
        await openFilters(page);

        const categories = page.getByRole("dialog", {
            name: "Фильтры",
            exact: true,
        }).locator(".cc-market-filter-categories");

        for (const name of ["Грузы", "Ремонт"]) {
            await expect(
                categories.getByRole("button", {
                    name,
                    exact: true,
                })
            ).toBeVisible();
        }

        for (const name of ["Такси", "Курьер"]) {
            await expect(
                categories.getByRole("button", {
                    name,
                    exact: true,
                })
            ).toHaveCount(0);
        }
    });

    test(
        "фильтрует по категории и подкатегории",
        async ({ page }) => {
            await openFilters(page);

            const dialog = page.getByRole("dialog", {
                name: "Фильтры",
                exact: true,
            });

            const category = dialog.getByRole("button", {
                name: "Грузы",
                exact: true,
            });

            await category.click();

            await expect(category).toHaveAttribute(
                "aria-pressed",
                "true"
            );

            const subcategories = dialog.locator(
                '[aria-label="Выбор подкатегории"]'
            );

            await expect(subcategories).toBeVisible();

            const furniture = subcategories.getByRole(
                "button",
                {
                    name: "Мебель",
                    exact: true,
                }
            );

            const garbage = subcategories.getByRole(
                "button",
                {
                    name: "Вывоз мусора",
                    exact: true,
                }
            );

            await expect(furniture).toBeVisible();
            await expect(garbage).toBeVisible();

            await furniture.click();

            await expect(furniture).toHaveAttribute(
                "aria-pressed",
                "true"
            );

            await expect(garbage).toHaveAttribute(
                "aria-pressed",
                "false"
            );

            await dialog.getByRole("button", {
                name: /^Показать \(\d+\)$/,
            }).click();

            await expect(
                orderCard(page, "Заказ №101")
            ).toBeVisible();

            await expect(
                orderCard(page, "Заказ №102")
            ).toHaveCount(0);

            // Выбираем подкатегорию, в которой нет заказов.
            // Это подтверждает работу именно подкатегории,
            // а не только фильтра основной категории.

            await openFilters(page);

            await expect(furniture).toHaveAttribute(
                "aria-pressed",
                "true"
            );

            await garbage.click();

            await expect(garbage).toHaveAttribute(
                "aria-pressed",
                "true"
            );

            await expect(furniture).toHaveAttribute(
                "aria-pressed",
                "false"
            );

            await dialog.getByRole("button", {
                name: /^Показать \(\d+\)$/,
            }).click();

            await expect(
                orderCard(page, "Заказ №101")
            ).toHaveCount(0);

            await expect(
                orderCard(page, "Заказ №104")
            ).toHaveCount(0);
        }
    );

    test(
        "кнопка Все заказы без фильтров очищает фильтры",
        async ({ page }) => {
            await openFilters(page);

            const dialog = page.getByRole("dialog", {
                name: "Фильтры",
                exact: true,
            });

            await dialog.getByRole("button", {
                name: "Грузы",
                exact: true,
            }).click();

            const furniture = dialog.locator(
                '[aria-label="Выбор подкатегории"]'
            ).getByRole("button", {
                name: "Мебель",
                exact: true,
            });

            await furniture.click();

            await expect(furniture).toHaveAttribute(
                "aria-pressed",
                "true"
            );

            await dialog.getByRole("button", {
                name: "Все заказы без фильтров",
                exact: true,
            }).click();

            await expect(dialog).not.toBeVisible();

            await expect(
                orderCard(page, "Заказ №101")
            ).toBeVisible();

            await expect(
                orderCard(page, "Заказ №102")
            ).toBeVisible();

            await expect(
                orderCard(page, "Заказ №201")
            ).toBeVisible();

            await openFilters(page);

            await expect(
                dialog.locator(
                    '.cc-market-category-option[aria-pressed="true"]'
                )
            ).toHaveCount(0);

            await expect(
                dialog.locator(
                    '[aria-label="Выбор подкатегории"]'
                )
            ).toHaveCount(0);

            await expect(
                dialog.getByRole("switch", {
                    name: "Мои профессии",
                    exact: true,
                })
            ).not.toBeChecked();
        }
    );

    test("сброс профессий временно отключает фильтр по профессиям", async ({ page }) => {
        await openFilters(page);

        const professions = page.getByRole("switch", {
            name: "Мои профессии",
            exact: true,
        });

        await professions.uncheck();

        await expect(professions).not.toBeChecked();
        await expect(page.locator(".orders-subtitle")).toContainText("все категории");
    });

    test("Показать всё сбрасывает вкладку и фильтры", async ({ page }) => {
        await page.getByRole("button", { name: "В приоритете" }).click();

        await openFilters(page);

        await page.getByRole("button", {
            name: "Все заказы без фильтров",
            exact: true,
        }).click();

        const filters = page.getByRole("dialog", {
            name: "Фильтры",
            exact: true,
        });

        await expect(filters).not.toBeVisible();


        await expect(page.getByRole("button", { name: "Все" })).toHaveClass(/active/);
        await expect(page.locator(".orders-subtitle")).toContainText("все категории");
    });

    test("открывает модалку запроса выполнения", async ({ page }) => {
        await openRequestModal(page);

        await expect(
            page.getByRole("dialog", {
                name: "Запросить выполнение",
                exact: true,
            })
        ).toBeVisible();
        await expect(page.getByPlaceholder("Например: 2500")).toBeVisible();
        await expect(page.getByPlaceholder("Например: могу приехать сегодня после 18:00")).toBeVisible();

        await page.getByRole("button", { name: "Отмена" }).click();

        await expect(page.locator(".request-order-content")).not.toBeVisible();
    });

    test("в поле суммы заявки пропускает только цифры", async ({ page }) => {
        await openRequestModal(page);

        const input = page.getByPlaceholder("Например: 2500");

        await input.fill("25abc00");

        await expect(input).toHaveValue("2500");
    });

    test(
        "кнопка отправки заявки отключена без суммы",
        async ({ page }) => {
            await openRequestModal(page);

            const amount = page.getByPlaceholder(
                "Например: 2500"
            );

            await expect(amount).not.toBeEmpty();

            await amount.fill("");

            await expect(
                page.getByRole("button", {
                    name: "Отправить запрос",
                })
            ).toBeDisabled();
        }
    );

    test("успешно отправляет заявку на обычный заказ", async ({ page }) => {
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

        await page.getByPlaceholder("Например: 2500").fill("2500");
        await page
            .getByPlaceholder("Например: могу приехать сегодня после 18:00")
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

        await expect(page.locator(".request-order-content")).not.toBeVisible();
    });

    test("при ошибке отправки заявки модалка остаётся открытой", async ({ page }) => {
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

        await page.getByPlaceholder("Например: 2500").fill("2500");

        await page.getByRole("button", { name: "Отправить запрос" }).click();

        await expect(page.locator(".request-order-content")).toBeVisible({
            timeout: 10000,
        });
    });

    test("если нет токена, при заявке уводит на login", async ({ page }) => {
        await page.evaluate(() => {
            localStorage.removeItem("authToken");
        });

        const card = orderCard(page, "Заказ №101");

        await card.locator(
            ".cc-available-order__button"
        ).click();

        const details = page.getByRole("dialog", {
            name: "Подробности заказа",
            exact: true,
        });

        await expect(details).toBeVisible();


        await details.getByRole("button", { name: "Запросить выполнение" }).click();

        await expect(page).toHaveURL(/\/login/);
    });

    test(
        "при активном обычном заказе разрешает бронь с временем освобождения",
        async ({ page }) => {
            await openOrdersPage(page, {
                activeRegular: [
                    {
                        id: 777,
                        executorId: 2,
                        status: "active",
                    },
                ],
            });

            const card = orderCard(
                page,
                "Заказ №101"
            );

        await card.locator(
            ".cc-available-order__button"
        ).click();

        const details = page.getByRole("dialog", {
            name: "Подробности заказа",
            exact: true,
        });

        await expect(details).toBeVisible();


            await expect(
                details.locator(".blocked-order-hint")
            ).toContainText(
                "предварительный отклик"
            );

            const button = details.getByRole(
                "button",
                {
                    name: "Запросить выполнение",
                }
            );

            await expect(button).toBeEnabled();

            await button.click();

            await expect(
                page.locator(".request-order-content")
            ).toBeVisible();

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

            await page
                .getByPlaceholder("Например: 2500")
                .fill("2500");

            // Без времени освобождения
            // предварительный отклик не отправляется.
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

            expect(requestBody).toBeNull();

            // Указываем время освобождения.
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

    test("принимает express-заказ после confirm", async ({ page }) => {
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

        const card = orderCard(page, "Заказ №201");

        await card.locator(
            ".cc-available-order__button"
        ).click();

        const details = page.getByRole("dialog", {
            name: "Подробности заказа",
            exact: true,
        });

        await expect(details).toBeVisible();


        page.once("dialog", async (dialog) => {
            expect(dialog.message()).toContain("экспресс-заказ №201");
            await dialog.accept();
        });

        await details.getByRole("button", { name: "Принять" }).click();

        await expect
            .poll(() => acceptCalled, {
                timeout: 10000,
            })
            .toBe(true);

        await expect(page).toHaveURL(/\/active-orders/);
    });

    test("не принимает express-заказ при отмене confirm", async ({ page }) => {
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

        const card = orderCard(page, "Заказ №201");

        await card.locator(
            ".cc-available-order__button"
        ).click();

        const details = page.getByRole("dialog", {
            name: "Подробности заказа",
            exact: true,
        });

        await expect(details).toBeVisible();


        page.once("dialog", async (dialog) => {
            await dialog.dismiss();
        });

        await details.getByRole("button", { name: "Принять" }).click();

        expect(acceptCalled).toBe(false);
        await expect(page).not.toHaveURL(/\/active-orders/);
    });

    test("открывает модалку изображения и переключает фото", async ({ page }) => {
        const card = orderCard(page, "Заказ №101");

        await card.locator(
            ".cc-available-order__button"
        ).click();

        const details = page.getByRole("dialog", {
            name: "Подробности заказа",
            exact: true,
        });

        await expect(details).toBeVisible();


        await details.locator(".thumb").first().click();

        const modalImage = page.locator(".img-full");

        await expect(modalImage).toBeVisible();
        await expect(modalImage).toHaveAttribute("src", /photo1\.jpg/);

        await page.getByRole("button", {
            name: "Следующее изображение",
            exact: true,
        }).click();

        await expect(modalImage).toHaveAttribute("src", /photo2\.jpg/);

        await page.getByRole("button", {
            name: "Предыдущее изображение",
            exact: true,
        }).click();

        await expect(modalImage).toHaveAttribute("src", /photo1\.jpg/);

        const photos = page.getByRole("dialog", {
            name: "Фотографии",
            exact: true,
        });

        await photos.getByRole("button", {
            name: "Закрыть",
            exact: true,
        }).click();

        await expect(photos).not.toBeVisible();

        await expect(details).toBeVisible();

        await expect(modalImage).not.toBeVisible();
    });

    test(
        "пользователь без сохранённых координат получает заказы после определения GPS",
        async ({ page, context }) => {
            await context.grantPermissions(["geolocation"]);

            await context.setGeolocation({
                latitude: 44.9521,
                longitude: 34.1024,
                accuracy: 10,
            });

            await openOrdersPage(page, {
                profileBody: {
                    ...viewer,
                    locationLat: null,
                    locationLng: null,
                    locationAddress: "",
                },
            });

            await expect(
                orderCard(page, "Заказ №101")
            ).toBeVisible({
                timeout: 30000,
            });

            await expect(
                orderCard(page, "Заказ №201")
            ).toBeVisible();
        }
    );

    test("если нет координат пользователя, показывает пустое состояние местоположения", async ({ page }) => {
        await openOrdersPage(page, {
            profileBody: {
                ...viewer,
                locationLat: null,
                locationLng: null,
                locationAddress: "",
            },
        });

        await expect(page.locator(".cc-market-empty__title")).toHaveText("Нужно местоположение");
        await expect(page.getByPlaceholder("Введите адрес")).toBeVisible();
    });

    test("ручной адрес геокодится и сохраняется в профиль", async ({ page }) => {
        let saveLocationBody = null;
        let manualGeocodeCalls = 0;

        // Проверяем ручной ввод адреса независимо
        // от системного GPS и разрешений браузера.
        await page.addInitScript(() => {
            Object.defineProperty(
                navigator.geolocation,
                "getCurrentPosition",
                {
                    configurable: true,

                    value: (_success, error) => {
                        if (typeof error === "function") {
                            error({
                                code: 1,

                                message:
                                    "Geolocation permission denied",

                                PERMISSION_DENIED: 1,
                                POSITION_UNAVAILABLE: 2,
                                TIMEOUT: 3,
                            });
                        }
                    },
                }
            );
        });

        await openOrdersPage(page, {
            profileBody: {
                ...viewer,
                locationLat: null,
                locationLng: null,
                locationAddress: "",
            },
        });

        await page.route(
            "https://geocode-maps.yandex.ru/1.x/**",
            async (route) => {
                const url = new URL(
                    route.request().url()
                );

                expect(
                    url.searchParams.get("geocode")
                ).toBe("Симферополь Пушкина 1");

                manualGeocodeCalls++;

                await route.fulfill({
                    status: 200,

                    json: {
                        response: {
                            GeoObjectCollection: {
                                featureMember: [
                                    {
                                        GeoObject: {
                                            Point: {
                                                pos: "34.1024 44.9521",
                                            },
                                        },
                                    },
                                ],
                            },
                        },
                    },
                });
            }
        );

        await page.route("**/api/auth/location/me", async (route) => {
            expect(
                route.request().method()
            ).toBe("POST");

            saveLocationBody = route.request().postDataJSON();

            await route.fulfill({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify({
                    location: {
                        locationAddress: saveLocationBody.address,
                        locationLat: saveLocationBody.lat,
                        locationLng: saveLocationBody.lng,
                    },
                }),
            });
        });

        const addressInput = page.getByPlaceholder("Введите адрес");

        await addressInput.clear();
        await addressInput.fill("Симферополь Пушкина 1");

        const applyButton =
            page.getByRole("button", {
                name: "Применить",
                exact: true,
            });

        await expect(addressInput).toHaveValue(
            "Симферополь Пушкина 1"
        );

        await expect(applyButton).toBeEnabled();

        await applyButton.click();

        await expect
            .poll(() => saveLocationBody, {
                timeout: 10000,
            })
            .not.toBeNull();

        expect(manualGeocodeCalls).toBe(1);

        expect(saveLocationBody).toMatchObject({
            lat: 44.9521,
            lng: 34.1024,
            source: "manual",
        });

        expect(saveLocationBody.address).toContain(
            "Симферополь"
        );

        expect(saveLocationBody.address).toContain(
            "Пушкина"
        );
    });

    test("открывает меню местоположения и подтягивает адрес из профиля", async ({ page }) => {
        await page.getByLabel("Местоположение").click();

        await expect(page.locator(".cc-market-location__options")).toBeVisible();

        await page.getByRole("button", { name: "Из профиля" }).click();

        await expect(page.locator(".cc-market-location__text")).toContainText(
            "Симферополь, улица Пушкина, 1"
        );
    });

    test(
        "открывает карту заказов внутри шторки",
        async ({ page }) => {
            const previousUrl = page.url();

            await page.getByRole("button", {
                name: "Карта заказов",
                exact: true,
            }).click();

            const dialog = page.getByRole(
                "dialog",
                {
                    name: "Заказы на карте",
                    exact: true,
                }
            );

            await expect(dialog)
                .toBeVisible();

            await expect(
                dialog.locator(".cc-embedded-map")
            ).toBeVisible();

            const legend = dialog.locator(".cc-map-legend");

            await expect(legend).toBeVisible();

            await expect(
                legend.locator(":scope > span")
            ).toHaveText([
                "Обычные",
                "Выделенные",
                "Приоритетные",
                "Льготные",
                "Такси",
                "Курьеры",
            ]);

            await expect(
                page.locator(
                    ".yandex-map-modal-overlay"
                )
            ).toHaveCount(0);

            await dialog.getByRole("button", {
                name: "Закрыть",
                exact: true,
            }).click();

            await expect(dialog)
                .not.toBeVisible();

            await expect(page)
                .toHaveURL(previousUrl);
        }
    );

    test("показывает пустое состояние, если доступных заказов нет", async ({ page }) => {
        await openOrdersPage(page, {
            orders: [],
            express: [],
        });

        await expect(page.locator(".cc-market-empty__title")).toHaveText("Нет доступных заказов");
        await expect(page.locator(".cc-market-empty__description")).toContainText(/в радиусе 50 км/i);
    });

    test("promoReturn чистит URL после проверки платежа", async ({ page }) => {
        await openOrdersPage(page, {
            query: "platform=web&promoReturn=1&paymentId=pay_123",
        });

        await expect
            .poll(() => page.url(), {
                timeout: 10000,
            })
            .not.toContain("promoReturn=1");

        expect(page.url()).not.toContain("paymentId=pay_123");
    });

    test("pull-to-refresh повторно загружает данные и вызывает done", async ({ page }) => {
        let ordersCalls = 0;
        let expressCalls = 0;

        await setFakeAuth(page);
        await setupOrdersMocks(page);

        await page.route("**/api/orders/all", async (route) => {
            ordersCalls += 1;

            await route.fulfill({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify(regularOrders),
            });
        });

        await page.route("**/api/express/express-orders/available", async (route) => {
            expressCalls += 1;

            await route.fulfill({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify({
                    success: true,
                    orders: expressOrders,
                }),
            });
        });

        await page.goto(`${FRONT_URL}/orders?platform=web`, {

            waitUntil: "domcontentloaded",

            timeout: 30000,

        });

        await expect(page.locator(".orders-page")).toBeVisible({
            timeout: 15000,
        });

        await expect
            .poll(() => ordersCalls, {
                timeout: 10000,
            })
            .toBeGreaterThanOrEqual(1);

        await expect
            .poll(() => expressCalls, {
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
            .poll(() => ordersCalls, {
                timeout: 10000,
            })
            .toBeGreaterThanOrEqual(2);

        await expect
            .poll(() => expressCalls, {
                timeout: 10000,
            })
            .toBeGreaterThanOrEqual(2);

        await expect
            .poll(async () => {
                return await page.evaluate(() => window.__pullDone === true);
            }, {
                timeout: 10000,
            })
            .toBe(true);
    });
});

// ============================================================
// ЭТАП 4 — ДОПОЛНИТЕЛЬНЫЕ E2E-ТЕСТЫ СПИСКА ЗАКАЗОВ
// ============================================================

test.describe("OrdersPage — фильтры, время и ограничения", () => {

    test(
        "можно отключить и повторно включить профессии из профиля",
        async ({ page }) => {
            await openOrdersPage(page);

            await expect(
                orderCard(page, "Заказ №101")
            ).toBeVisible();

            await expect(
                orderCard(page, "Заказ №102")
            ).toHaveCount(0);

            await expect(
                orderCard(page, "Заказ №201")
            ).toBeVisible();

            await expect(
                orderCard(page, "Заказ №202")
            ).toBeVisible();

            await openFilters(page);

            const dialog = page.getByRole("dialog", {
                name: "Фильтры",
                exact: true,
            });

            const professions = dialog.getByRole(
                "switch",
                {
                    name: "Мои профессии",
                    exact: true,
                }
            );

            await expect(professions).toBeChecked();

            await professions.uncheck();

            await expect(professions).not.toBeChecked();

            await dialog.getByRole("button", {
                name: /^Показать \(\d+\)$/,
            }).click();

            await expect(
                orderCard(page, "Заказ №102")
            ).toBeVisible();

            await expect(
                orderCard(page, "Заказ №201")
            ).toBeVisible();

            await openFilters(page);

            await professions.check();

            await expect(professions).toBeChecked();

            await dialog.getByRole("button", {
                name: /^Показать \(\d+\)$/,
            }).click();

            await expect(
                orderCard(page, "Заказ №101")
            ).toBeVisible();

            await expect(
                orderCard(page, "Заказ №102")
            ).toHaveCount(0);

            await expect(
                orderCard(page, "Заказ №201")
            ).toBeVisible();

            await expect(
                orderCard(page, "Заказ №202")
            ).toBeVisible();
        }
    );

    test(
        "сортирует ближайшие заказы по расстоянию, а не по продвижению",
        async ({ page }) => {
            await openOrdersPage(page, {
                profileBody: {
                    ...viewer,
                    preferredCategoryIds: [],
                },
                orders: [
                    {
                        ...regularOrders[0],
                        coordinates: "44.9700,34.1300",
                        is_recommended: true,
                    },
                    {
                        ...regularOrders[1],
                        coordinates: "44.9523,34.1026",
                        is_recommended: false,
                    },
                ],
                express: [],
            });

            // Ближайший заказ должен идти первым,
            // хотя другой имеет продвижение.
            await expect(
                page.locator(
                    ".orders-list .order-number"
                )
            ).toHaveText([
                "Заказ №102",
                "Заказ №101",
            ]);
        }
    );

    test(
        "различает срочные и запланированные заказы",
        async ({ page }) => {
            await openOrdersPage(page, {
                profileBody: {
                    ...viewer,
                    preferredCategoryIds: [],
                },
                orders: [
                    {
                        ...regularOrders[0],
                        isAsap: true,
                    },
                    {
                        ...regularOrders[1],
                        isAsap: false,
                        workTime: "2035-04-12T12:00:00Z",
                    },
                ],
                express: [],
            });

            const urgent = orderCard(
                page,
                "Заказ №101"
            );

            const scheduled = orderCard(
                page,
                "Заказ №102"
            );


            await urgent.locator(
                ".cc-available-order__button"
            ).click();

            const details = page.getByRole("dialog", {
                name: "Подробности заказа",
                exact: true,
            });

            await expect(details).toBeVisible();

            await expect(
                details.locator(".order-time-box--asap")
            ).toContainText("Как можно скорее");

            await details.getByRole("button", {
                name: "Закрыть",
                exact: true,
            }).click();

            await expect(details).not.toBeVisible();

            await scheduled.locator(
                ".cc-available-order__button"
            ).click();

            await expect(details).toBeVisible();

            await expect(
                details.locator(".order-time-box--scheduled")
            ).toContainText("Выполнить к");

            await expect(
                details.locator(".order-time-box--scheduled")
            ).toContainText("2035");
        }
    );

    test(
        "показывает скидку 50 процентов на комиссию для заказа пенсионера",
        async ({ page }) => {
            await openOrdersPage(page, {
                profileBody: {
                    ...viewer,
                    preferredCategoryIds: [],
                },
                creatorBody: {
                    ...creator,
                    hasSocialBenefit: true,
                },
                orders: [
                    regularOrders[0],
                    {
                        ...regularOrders[1],
                        paymentType: "cash",
                    },
                ],
                express: [],
            });

            const recommended = orderCard(
                page,
                "Заказ №101"
            );

            const standard = orderCard(
                page,
                "Заказ №102"
            );

            await expect(
                recommended.locator(".badge-pensioner-order")
            ).toHaveText("Льготная комиссия");

            await expect(
                recommended.locator(".cc-order-commission-label del")
            ).toHaveText("200 ₽");

            await expect(
                recommended.locator(".cc-order-commission-label strong")
            ).toHaveText("50 ₽");

            await expect(
                standard.locator(".badge-pensioner-order")
            ).toHaveText("Льготная комиссия");

            await expect(
                standard.locator(".cc-order-commission-label del")
            ).toHaveText("200 ₽");

            await expect(
                standard.locator(".cc-order-commission-label strong")
            ).toHaveText("100 ₽");
        }
    );


    test("показывает социальную скидку для экспресс-заказа", async ({ page }) => {
        await openOrdersPage(page, {
            profileBody: {
                ...viewer,
                preferredCategoryIds: [],
            },
            creatorBody: {
                ...creator,
                hasSocialBenefit: true,
            },
            orders: [],
            express: [expressOrders[0]],
        });

        const card = orderCard(
            page,
            "Заказ №201"
        );

        await expect(
                card.locator(".badge-pensioner-order")
            ).toHaveText("Льготная комиссия");

            await expect(
                card.locator(".cc-order-commission-label del")
            ).toHaveText("70 ₽");

            await expect(
                card.locator(".cc-order-commission-label strong")
            ).toHaveText("35 ₽");
    });

    test("зафиксированное отсутствие льготы важнее текущего статуса", async ({ page }) => {
        await openOrdersPage(page, {
            profileBody: {
                ...viewer,
                preferredCategoryIds: [],
            },
            creatorBody: {
                ...creator,
                hasSocialBenefit: true,
            },
            orders: [{
                ...regularOrders[0],
                creatorSocialBenefitAtCreation: false,
            }],
            express: [],
        });

        await expect(
            orderCard(page, "Заказ №101")
                .locator(".badge-pensioner-order")
        ).toHaveCount(0);
    });

    test(
        "при задолженности передаёт отклик платёжному намерению",
        async ({ page }) => {
            await openOrdersPage(page, {
                statusDebt: 25000,

                profileBody: {
                    ...viewer,
                    debt: 25000,

                    yookassaPaymentMethodId: null,
                    tbankCardBound: true,
                    tbankCardMask: "МИР •••• 4832",

                    cardType: "МИР",
                    cardLastFour: "4832",

                    autoCommissionProvider:
                        "tbank",
                },
            });

            const payment =
                await mockDebtPayment(page, {
                    provider: "tbank",
                });

            await openRequestModal(
                page,
                "Заказ №101"
            );

            await page.getByPlaceholder(
                "Например: 2500"
            ).fill("2500");

            await page.getByPlaceholder(
                "Например: могу приехать сегодня после 18:00"
            ).fill("Могу приехать вечером");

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

            await expect(
                sheet.getByRole("heading", {
                    name: "Задолженность",
                    exact: true,
                })
            ).toBeVisible();

            // До подтверждения пользователем
            // банковский платёж не создаётся.

            expect(
                payment.calls.create
            ).toBe(0);

            expect(
                payment.calls.directRequest
            ).toBe(0);

            await expect(
                sheet.getByRole("button", {
                    name: "Оплатить и запросить",
                    exact: true,
                })
            ).toBeEnabled();

            await mockUnifiedPaymentMethods(page, {
                    autoPaymentCard: {
                        mask: "МИР •••• 4832",
                    },
                });

            await sheet.getByRole("button", {
                name: "Оплатить и запросить",
                exact: true,
            }).click();

            const paymentDialog = unifiedPaymentDialog(page);
            await expect(paymentDialog).toBeVisible();


            await expect(
                paymentDialog.locator(".cc-payment-submit")
            ).toBeEnabled();

            await expect(
                paymentDialog.getByText(
                    "МИР •••• 4832"
                )
            ).toBeVisible();

            // Даже открытие экрана выбора карты
            // ещё не инициирует списание.

            expect(
                payment.calls.create
            ).toBe(0);

            await confirmUnifiedPayment(page, {
                    method: "saved_card",
                    cardMask: /МИР •••• 4832/,
                });

            await expect.poll(
                () => payment.calls.create
            ).toBe(1);

            expect(
                payment.calls.bodies[0]
            ).toMatchObject({
                paymentMode: "saved_card",

                expectedAmountKopecks:
                    25000,

                returnPath:
                    "/orders",

                request: {
                    orderId: 101,
                    proposedSum: 2500,

                    comment:
                        "Могу приехать вечером",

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

            await expect.poll(
                async () =>
                    page.evaluate(() =>
                        sessionStorage.getItem(
                            "pendingOrderRequestAfterDebtPayment"
                        )
                    )
            ).toBeNull();

            await sheet.getByRole("button", {
                name: "Понятно",
                exact: true,
            }).click();

            await expect(sheet).not.toBeVisible();
        }
    );

    test(
        "при отсутствии карты предлагает разовую оплату без привязки",
        async ({ page }) => {
            await openOrdersPage(page, {
                statusDebt: 25000,

                profileBody: {
                    ...viewer,
                    debt: 25000,

                    yookassaPaymentMethodId:
                        null,

                    tbankCardBound: false,

                    autoCommissionProvider:
                        "none",
                },
            });

            const payment =
                await mockDebtPayment(page, {
                    provider: "tbank",
                });

            await openRequestModal(
                page,
                "Заказ №101"
            );

            await page.getByPlaceholder(
                "Например: 2500"
            ).fill("2500");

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



            await mockUnifiedPaymentMethods(page);

            await sheet.getByRole("button", {
                name: "Оплатить и запросить",
            }).click();

            const paymentDialog = unifiedPaymentDialog(page);
            await expect(paymentDialog).toBeVisible();


            await expect(
                paymentDialog.getByText(
                    "Оплата через Т-Банк",
                    {
                        exact: true,
                    }
                )
            ).toBeVisible();

            await expect(
                paymentDialog.getByText(
                    "Сохранённая карта",
                    {
                        exact: true,
                    }
                )
            ).toHaveCount(0);

            await expect(
                paymentDialog.getByRole("button", {
                    name: /привязать карту/i,
                })
            ).toHaveCount(0);

            expect(
                payment.calls.create
            ).toBe(0);

            expect(
                payment.calls.directRequest
            ).toBe(0);

            await paymentDialog.getByRole("button", {
                    name: "Закрыть",
                    exact: true,
                }).click();

            await expect(
                sheet.getByRole("button", {
                    name: "Оплатить и запросить",
                })
            ).toBeVisible();
        }
    );
});

test.describe(
    "Глобальные внутренние уведомления",
    () => {
        let notificationSocket;

        const bannerSelector =
            ".cc-inapp-notification";

        function createNotification(
            overrides = {}
        ) {
            return {
                id: 7001,

                notificationId: 7001,

                userId: viewer.id,

                type: "order_request",

                title:
                    "Новый отклик на заказ",

                body:
                    "Исполнитель хочет выполнить заказ №101.",

                orderId: 101,

                orderType: "regular",

                isRead: false,

                createdAt:
                    new Date().toISOString(),

                data: {
                    creatorId: viewer.id,

                    executorId: 8,

                    proposedSum: 2500,
                },

                ...overrides,
            };
        }

        async function sendForeground(
            page,
            notification
        ) {
            await page.evaluate(
                (payload) => {
                    window.dispatchEvent(
                        new CustomEvent(
                            "cargocamp:foreground-notification",
                            {
                                detail: payload,
                            }
                        )
                    );
                },
                notification
            );
        }

        test.beforeEach(
            async ({ page }) => {
                notificationSocket =
                    await mockNotificationSocket(
                        page
                    );

                await openOrdersPage(page);

                await expect.poll(
                    () =>
                        notificationSocket
                            .isConnected()
                ).toBe(true);
            }
        );

        test(
            "показывает новый отклик без центрального модального окна",
            async ({ page }) => {
                notificationSocket.notification(
                    createNotification()
                );

                const banner =
                    page.locator(
                        bannerSelector
                    );

                await expect(
                    banner
                ).toBeVisible();

                await expect(
                    banner.locator(
                        ".cc-inapp-notification__title"
                    )
                ).toHaveText(
                    "Новый отклик на заказ"
                );

                await expect(
                    banner
                ).toContainText(
                    "Исполнитель хочет выполнить заказ №101."
                );

                await expect(
                    page.locator(
                        ".modal-overlay"
                    ).filter({
                        hasText:
                            "Новый отклик на заказ",
                    })
                ).toHaveCount(0);

                await expect(
                    page.locator(
                        ".orders-page"
                    )
                ).toBeVisible();
            }
        );

        test(
            "не дублирует одно уведомление из Socket.IO и push",
            async ({ page }) => {
                const notification =
                    createNotification();

                notificationSocket.notification(
                    notification
                );

                const banner =
                    page.locator(
                        bannerSelector
                    );

                await expect(
                    banner
                ).toBeVisible();

                await sendForeground(
                    page,
                    {
                        ...notification,

                        id:
                            String(
                                notification.id
                            ),

                        notificationId:
                            String(
                                notification.notificationId
                            ),
                    }
                );

                notificationSocket.notification(
                    notification
                );

                await expect(
                    banner
                ).toHaveCount(1);

                await expect(
                    banner.locator(
                        ".cc-inapp-notification__counter"
                    )
                ).toHaveCount(0);

                await banner.getByRole(
                    "button",
                    {
                        name:
                            "Скрыть уведомление",
                    }
                ).click();

                await expect(
                    banner
                ).toHaveCount(0);

                // Повторная доставка после
                // закрытия баннера также
                // не должна его восстановить.

                await sendForeground(
                    page,
                    notification
                );

                await expect(
                    banner
                ).toHaveCount(0);
            }
        );

        test(
            "последовательно отображает очередь уведомлений",
            async ({ page }) => {
                notificationSocket.notification([
                    createNotification({
                        id: 7101,
                        notificationId: 7101,

                        title:
                            "Первое уведомление",
                    }),

                    createNotification({
                        id: 7102,
                        notificationId: 7102,

                        title:
                            "Второе уведомление",
                    }),

                    createNotification({
                        id: 7103,
                        notificationId: 7103,

                        title:
                            "Третье уведомление",
                    }),
                ]);

                const banner =
                    page.locator(
                        bannerSelector
                    );

                const title =
                    banner.locator(
                        ".cc-inapp-notification__title"
                    );

                const close =
                    banner.getByRole(
                        "button",
                        {
                            name:
                                "Скрыть уведомление",
                        }
                    );

                await expect(
                    title
                ).toHaveText(
                    "Первое уведомление"
                );

                await expect(
                    banner.locator(
                        ".cc-inapp-notification__counter"
                    )
                ).toHaveText("+2");

                await close.click();

                await expect(
                    title
                ).toHaveText(
                    "Второе уведомление"
                );

                await close.click();

                await expect(
                    title
                ).toHaveText(
                    "Третье уведомление"
                );

                await close.click();

                await expect(
                    banner
                ).toHaveCount(0);
            }
        );

        test(
            "отображает foreground push без socket-уведомления",
            async ({ page }) => {
                await sendForeground(
                    page,
                    createNotification({
                        id: 7201,
                        notificationId: 7201,

                        title:
                            "Платёж подтверждён",

                        body:
                            "Задолженность погашена.",

                        type:
                            "debt_order_request_sent",
                    })
                );

                const banner =
                    page.locator(
                        bannerSelector
                    );

                await expect(
                    banner
                ).toBeVisible();

                await expect(
                    banner
                ).toContainText(
                    "Платёж подтверждён"
                );
            }
        );

        test(
            "игнорирует прочитанные старые и чужие уведомления",
            async ({ page }) => {
                await sendForeground(
                    page,
                    createNotification({
                        id: 7301,
                        notificationId: 7301,

                        isRead: true,

                        title:
                            "Прочитанное уведомление",
                    })
                );

                await sendForeground(
                    page,
                    createNotification({
                        id: 7302,
                        notificationId: 7302,

                        createdAt:
                            new Date(
                                Date.now() -
                                10 * 60 * 1000
                            ).toISOString(),

                        title:
                            "Старое уведомление",
                    })
                );

                await sendForeground(
                    page,
                    createNotification({
                        id: 7303,
                        notificationId: 7303,

                        userId: 9999,

                        title:
                            "Чужое уведомление",
                    })
                );

                // Контрольное корректное
                // уведомление подтверждает,
                // что обработчик работает.

                await sendForeground(
                    page,
                    createNotification({
                        id: 7304,
                        notificationId: 7304,

                        title:
                            "Разрешённое уведомление",
                    })
                );

                const banner =
                    page.locator(
                        bannerSelector
                    );

                await expect(
                    banner.locator(
                        ".cc-inapp-notification__title"
                    )
                ).toHaveText(
                    "Разрешённое уведомление"
                );

                await expect(
                    banner.locator(
                        ".cc-inapp-notification__counter"
                    )
                ).toHaveCount(0);
            }
        );

        test(
            "автоматически скрывает уведомление",
            async ({ page }) => {
                await sendForeground(
                    page,
                    createNotification()
                );

                const banner =
                    page.locator(
                        bannerSelector
                    );

                await expect(
                    banner
                ).toBeVisible();

                await expect(
                    banner
                ).toHaveCount(
                    0,
                    {
                        timeout: 10000,
                    }
                );
            }
        );

        test(
            "скрывает уведомление жестом вверх",
            async ({ page }) => {
                await page.emulateMedia({
                    reducedMotion:
                        "no-preference",
                });

                await sendForeground(
                    page,
                    createNotification()
                );

                const banner =
                    page.locator(
                        bannerSelector
                    );

                await expect(
                    banner
                ).toBeVisible();

                await expect.poll(
                    async () => {
                        const rect =
                            await banner.boundingBox();

                        return rect?.y ?? -1000;
                    }
                ).toBeGreaterThanOrEqual(0);

                const handle =
                    banner.locator(
                        ".cc-inapp-notification__handle"
                    );

                const box =
                    await handle.boundingBox();

                expect(box).not.toBeNull();

                const startX =
                    box.x + box.width / 2;

                const startY =
                    box.y + box.height / 2;

                await page.mouse.move(
                    startX,
                    startY
                );

                await page.mouse.down();

                await page.mouse.move(
                    startX,
                    startY - 85,
                    {
                        steps: 8,
                    }
                );

                await page.mouse.up();

                await expect(
                    banner
                ).toHaveCount(0);

                // Жест закрытия не должен
                // открывать заказ.

                expect(
                    new URL(
                        page.url()
                    ).pathname
                ).toBe("/orders");
            }
        );

        test(
            "очищает баннеры после изменения аккаунта",
            async ({ page }) => {
                await sendForeground(
                    page,
                    createNotification()
                );

                const banner =
                    page.locator(
                        bannerSelector
                    );

                await expect(
                    banner
                ).toBeVisible();

                const otherUserToken =
                    createMockJwt({
                        ...viewer,
                        id: 9999,
                    });

                await page.evaluate(
                    (token) => {
                        localStorage.setItem(
                            "authToken",
                            token
                        );

                        window.dispatchEvent(
                            new Event(
                                "cargocamp:auth-changed"
                            )
                        );
                    },
                    otherUserToken
                );

                await expect(
                    banner
                ).toHaveCount(0);

                await sendForeground(
                    page,
                    createNotification({
                        id: 7401,
                        notificationId: 7401,

                        title:
                            "Уведомление предыдущего аккаунта",
                    })
                );

                await expect(
                    banner
                ).toHaveCount(0);
            }
        );
    }
);

// ============================================================
// ПОЧАСОВОЙ ОТКЛИК И ОПЛАТА ЗАДОЛЖЕННОСТИ
// ============================================================

import {
    hourlyServiceDetails,
    hourlyQuoteHash,
    mockHourlyRequestQuote,
} from "./utils/mockHourlyRequest";

test.describe(
    "OrdersPage — hourly-enabled",
    () => {
        async function prepareHourlyOrder(
            page,
            options = {}
        ) {
            await openOrdersPage(page, {
                orders: regularOrders.map(
                    order => order.id === 101
                        ? {
                            ...order,

                            serviceDetails:
                                hourlyServiceDetails,
                        }
                        : order
                ),

                statusDebt: 25000,

                profileBody: {
                    ...viewer,

                    debt: 25000,

                    yookassaPaymentMethodId:
                        "test-hourly-card",

                    cardType:
                        "МИР",

                    cardLastFour:
                        "4832",

                    tbankCardBound: true,
                        tbankCardMask: "МИР •••• 4832",

                    autoCommissionProvider:
                        "tbank",
                },
            });

            const quote =
                await mockHourlyRequestQuote(
                    page,

                    {
                        reject:
                            options.rejectQuote === true,
                    }
                );

            const payment =
                await mockDebtPayment(
                    page,

                    {
                        provider:
                            "tbank",

                        requestStatus:
                            options.requestStatus || "sent",
                    }
                );

            await openRequestModal(
                page,
                "Заказ №101"
            );

            await page.getByPlaceholder(
                "Например: 2500"
            ).fill("3000");

            await page.getByPlaceholder(
                "Например: могу приехать сегодня после 18:00"
            ).fill("Могу приехать вечером");

            return {
                quote,
                payment,
            };
        }

        test(
            "Т-Банк сохраняет согласованный тариф при оплате долга",
            async ({ page }) => {
                const {
                    quote,
                    payment,
                } = await prepareHourlyOrder(page);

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

                expect(payment.calls.create).toBe(0);
                expect(payment.calls.directRequest).toBe(0);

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
                    sheet.getByLabel(
                        "Согласованный почасовой тариф"
                    )
                ).toBeVisible();

                await expect(
                    sheet.locator(
                        ".cc-debt-hourly-summary"
                    )
                ).toContainText(
                    /3\s*000/
                );

                await expect(
                    sheet.locator(
                        ".cc-debt-hourly-summary"
                    )
                ).toContainText(
                    /1\s*200/
                );

                expect(payment.calls.create).toBe(0);

                await mockUnifiedPaymentMethods(page, {
                    autoPaymentCard: {
                        mask: "МИР •••• 4832",
                    },
                });

            await sheet.getByRole("button", {
                    name: "Оплатить и запросить",
                    exact: true,
                }).click();

            const paymentDialog = unifiedPaymentDialog(page);
            await expect(paymentDialog).toBeVisible();


                await expect(
                    paymentDialog.getByText("МИР •••• 4832")
                ).toBeVisible();

                expect(payment.calls.create).toBe(0);

                await confirmUnifiedPayment(page, {
                    method: "saved_card",
                    cardMask: /МИР •••• 4832/,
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
                        "/orders",

                    request: {
                        orderId: 101,

                        proposedSum: 3000,

                        comment:
                            "Могу приехать вечером",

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

        test(
            "ошибка предварительного тарифа не создаёт платёж",
            async ({ page }) => {
                const {
                    quote,
                    payment,
                } = await prepareHourlyOrder(
                    page,

                    {
                        rejectQuote: true,
                    }
                );

                await page.getByRole("button", {
                    name: "Проверить тариф",
                    exact: true,
                }).click();

                await expect(
                    page.getByText(
                        "Почасовой тариф недоступен",
                        {
                            exact: true,
                        }
                    )
                ).toBeVisible();

                expect(quote.calls).toHaveLength(1);

                expect(payment.calls.create).toBe(0);
                expect(payment.calls.directRequest).toBe(0);

                await expect(
                    page.getByRole("dialog", {
                        name: "Оплата задолженности",
                        exact: true,
                    })
                ).toBeHidden();
            }
        );

        test(
            "возврат к изменению суммы сбрасывает согласованный тариф",
            async ({ page }) => {
                const {
                    quote,
                    payment,
                } = await prepareHourlyOrder(page);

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

                await consent.getByRole("checkbox", {
                    name:
                        /Согласен с условиями почасовой оплаты/,
                }).check();

                await consent.getByRole("button", {
                    name: "Изменить сумму",
                    exact: true,
                }).click();

                await page.getByPlaceholder(
                    "Например: 2500"
                ).fill("3500");

                await expect(
                    page.getByRole("button", {
                        name: "Проверить тариф",
                        exact: true,
                    })
                ).toBeVisible();

                await expect(consent).toBeHidden();

                expect(quote.calls).toHaveLength(1);
                expect(payment.calls.create).toBe(0);
                expect(payment.calls.directRequest).toBe(0);
            }
        );
    }
);


test.describe("OrdersPage — комиссии и оформление карточек", () => {

    async function expectCommission(card, current, original = null) {
        await expect(card).toBeVisible();

        const label = card.locator(
            ".cc-order-commission-label"
        );

        await expect(label).toBeVisible();

        await expect(
            label.locator("strong")
        ).toHaveText(`${current} ₽`);

        if (original === null) {
            await expect(
                label.locator("del")
            ).toHaveCount(0);
        } else {
            await expect(
                label.locator("del")
            ).toHaveText(`${original} ₽`);
        }
    }

    test("показывает фактические комиссии обычных и экспресс-заказов", async ({ page }) => {
        await openOrdersPage(page, {
            profileBody: {
                ...viewer,
                preferredCategoryIds: [],
            },
            orders: [
                regularOrders[0],
                {
                    ...regularOrders[1],
                    paymentType: "cash",
                },
            ],
            express: expressOrders,
        });

        await expectCommission(orderCard(page, "Заказ №101"), 100, 200);
        await expectCommission(orderCard(page, "Заказ №102"), 200);
        await expectCommission(orderCard(page, "Заказ №201"), 70);
        await expectCommission(orderCard(page, "Заказ №202"), 50);
    });

    test("Premium обнуляет комиссии обычных и экспресс-заказов", async ({ page }) => {
        await openOrdersPage(page, {
            profileBody: {
                ...viewer,
                preferredCategoryIds: [],
                subscriptionType: "premium",
                subscriptionExpiresAt: "2099-01-01T00:00:00Z",
            },
            orders: [
                regularOrders[0],
                {
                    ...regularOrders[1],
                    paymentType: "cash",
                },
            ],
            express: expressOrders,
        });

        for (const [id, original] of [
            [101, 200],
            [102, 200],
            [201, 70],
            [202, 50],
        ]) {
            const card = orderCard(page, `Заказ №${id}`);

            await expectCommission(card, 0, original);

            await expect(
                card.locator(".cc-order-commission-premium")
            ).toHaveText("Premium");
        }

        const details = await openDetailsFromCard(
            page,
            orderCard(page, "Заказ №101")
        );

        await expect(
            details.locator(".cc-order-commission-label strong")
        ).toHaveText("0 ₽");
    });

    test("истекший Premium не обнуляет комиссию", async ({ page }) => {
        await openOrdersPage(page, {
            profileBody: {
                ...viewer,
                preferredCategoryIds: [],
                subscriptionType: "premium",
                subscriptionExpiresAt: "2000-01-01T00:00:00Z",
            },
            orders: [regularOrders[0]],
            express: [],
        });

        const card = orderCard(page, "Заказ №101");

        await expectCommission(card, 100, 200);

        await expect(
            card.locator(".cc-order-commission-premium")
        ).toHaveCount(0);
    });

    test("выделение не уменьшает комиссию", async ({ page }) => {
        await openOrdersPage(page, {
            profileBody: {
                ...viewer,
                preferredCategoryIds: [],
            },
            orders: [{
                ...regularOrders[0],
                is_recommended: false,
                is_highlighted: true,
            }],
            express: [],
        });

        const card = orderCard(page, "Заказ №101");

        await expect(card).toHaveClass(/highlighted/);
        await expect(card).toContainText("Выделенный");

        await expectCommission(card, 200);

        await expect(card).toHaveCSS(
            "border-top-color",
            "rgb(234, 203, 134)"
        );
    });

    test("приоритетная рамка важнее социальной и выделенной", async ({ page }) => {
        await openOrdersPage(page, {
            profileBody: {
                ...viewer,
                preferredCategoryIds: [],
            },
            creatorBody: {
                ...creator,
                hasSocialBenefit: true,
            },
            orders: [regularOrders[0]],
            express: [],
        });

        const card = orderCard(page, "Заказ №101");

        await expect(card).toHaveClass(/recommended/);
        await expect(card).toHaveClass(/highlighted/);
        await expect(card).toHaveClass(/cc-order-social/);
        await expect(card).toContainText("Льготная комиссия");

        await expectCommission(card, 50, 200);

        await expect(card).toHaveCSS(
            "border-top-color",
            "rgb(148, 98, 217)"
        );
    });

    test("такси и курьер имеют разные рамки", async ({ page }) => {
        await openOrdersPage(page, {
            orders: [],
            express: expressOrders,
        });

        const taxi = orderCard(page, "Заказ №201");
        const courier = orderCard(page, "Заказ №202");

        await expect(taxi).toHaveClass(/cc-order-taxi/);
        await expect(courier).toHaveClass(/cc-order-courier/);

        await expect(taxi).toHaveCSS(
            "border-top-color",
            "rgb(157, 188, 233)"
        );

        await expect(courier).toHaveCSS(
            "border-top-color",
            "rgb(197, 181, 229)"
        );
    });
});
