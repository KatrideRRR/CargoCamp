import {
    mockUnifiedPaymentMethods,
    unifiedPaymentDialog,
    confirmUnifiedPayment,
} from "./helpers/unifiedPaymentMocks";

import { test, expect } from "./fixtures/safeTest";

import { createMockJwt } from "./utils/mockAuthSession";

const FRONT_URL = "http://localhost:3100";

const testUser = {
    id: 1,
    username: "creator",
    role: "customer",
};

const categories = [
    { id: 1, name: "Грузоперевозки" },
    { id: 2, name: "Ремонт" },
    { id: 3, name: "Такси" },
    { id: 4, name: "Курьер" },
];

const subcategories = [
    { id: 10, name: "Перевозка мебели", price: 1500 },
    { id: 11, name: "Вывоз мусора", price: 2000 },
];

const profileLocation = {
    locationAddress: "Симферополь, улица Пушкина, 1",
    locationLat: 44.9521,
    locationLng: 34.1024,
};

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

async function setFakeAuth(page) {
    const fakeToken = createMockJwt(testUser);

    await page.addInitScript(({ token, user }) => {
        localStorage.setItem("authToken", token);
        localStorage.setItem("user", JSON.stringify(user));
        localStorage.setItem("currentUser", JSON.stringify(user));
        localStorage.setItem("userData", JSON.stringify(user));
    }, {
        token: fakeToken,
        user: testUser,
    });
}

async function setupCreateOrderMocks(page, options = {}) {
    const {
        location = profileLocation,
        createOrderStatus = 200,
        createOrderBody = { id: 777, success: true },
        promotionPaymentBody = {
            success: true,
            confirmationUrl: "https://payment.example.test/confirm",
        },
    } = options;

    // Список обычных заказов.
    await page.route(
        "**/api/orders/all",
        async (route) => {
            await route.fulfill({
                status: 200,
                json: [],
            });
        }
    );

// Доступные экспресс-заказы.
    await page.route(
        "**/api/express/express-orders/available",
        async (route) => {
            await route.fulfill({
                status: 200,
                json: {
                    orders: [],
                },
            });
        }
    );

// Активные обычные заказы.
    await page.route(
        "**/api/orders/active-orders",
        async (route) => {
            await route.fulfill({
                status: 200,
                json: {
                    orders: [],
                },
            });
        }
    );

// Активные экспресс-заказы.
    await page.route(
        "**/api/express/express-orders/me?mode=active",
        async (route) => {
            await route.fulfill({
                status: 200,
                json: {
                    orders: [],
                },
            });
        }
    );

    // Яндекс.Карты: внешний JavaScript не загружаем.
    await page.route(
        "https://api-maps.yandex.ru/2.1/**",
        async (route) => {
            await route.fulfill({
                status: 200,
                contentType: "application/javascript",
                body: "",
            });
        }
    );

// Google Fonts: исключаем внешний запрос.
    await page.route(
        "https://fonts.googleapis.com/**",
        async (route) => {
            await route.fulfill({
                status: 200,
                contentType: "text/css",
                body: "",
            });
        }
    );

// Профиль вымышленного пользователя.
    await page.route(
        "**/api/auth/profile",
        async (route) => {
            await route.fulfill({
                status: 200,
                json: {
                    ...testUser,
                    ...profileLocation,
                    debt: 0,
                },
            });
        }
    );

// Задолженности нет.
    await page.route(
        "**/api/orders/me/status",
        async (route) => {
            await route.fulfill({
                status: 200,
                json: {
                    debt: 0,
                },
            });
        }
    );

// Гарантийная оплата пока недоступна.
    await page.route(
        "**/api/payments/guarantee/capabilities",
        async (route) => {
            await route.fulfill({
                status: 200,
                json: {
                    verified: true,
                    available: false,
                    operational: false,
                },
            });
        }
    );

    // Актуальный поиск услуг CargoCamp.
    await page.route(
        "**/api/category/search**",
        async (route) => {
            const results = [
                {
                    type: "subcategory",
                    categoryId: 1,
                    categoryName: "Грузоперевозки",
                    subcategoryId: 10,
                    subcategoryName: "Перевозка мебели",
                    label: "Перевозка мебели",
                    formConfig: null,
                    pricingConfig: null,
                },
                {
                    type: "subcategory",
                    categoryId: 1,
                    categoryName: "Грузоперевозки",
                    subcategoryId: 11,
                    subcategoryName: "Вывоз мусора",
                    label: "Вывоз мусора",
                    formConfig: null,
                    pricingConfig: null,
                },
                {
                    type: "subcategory",
                    categoryId: 2,
                    categoryName: "Ремонт",
                    subcategoryId: 20,
                    subcategoryName: "Электрика",
                    label: "Электрика",
                    formConfig: null,
                    pricingConfig: null,
                },

                // Намеренно возвращаем экспресс-категории.
                // Фронтенд обязан самостоятельно их скрыть.
                {
                    type: "category",
                    categoryId: 3,
                    categoryName: "Такси",
                    label: "Такси",
                },
                {
                    type: "category",
                    categoryId: 4,
                    categoryName: "Курьер",
                    label: "Курьер",
                },
            ];

            await route.fulfill({
                status: 200,
                json: {
                    success: true,
                    results,
                },
            });
        }
    );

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

    page.on("requestfailed", (request) => {
        const url = request.url();

        if (
            url.includes("yastatic.net") ||
            url.includes("maps-front") ||
            url.includes("geocode-maps.yandex.ru")
        ) {
            return;
        }

        console.log("[REQUEST FAILED]", url, request.failure()?.errorText);
    });

    await page.route("**/api/auth/location/me", async (route) => {
        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
                location,
            }),
        });
    });

    await page.route("**/api/category", async (route) => {
        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify(categories),
        });
    });

    await page.route("**/api/category/subcategory/1", async (route) => {
        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify(subcategories),
        });
    });

    await page.route("**/api/category/subcategory/2", async (route) => {
        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify([
                { id: 20, name: "Электрика", price: 1000 },
            ]),
        });
    });

    await page.route("**/api/orders/", async (route) => {
        await route.fulfill({
            status: createOrderStatus,
            contentType: "application/json",
            body: JSON.stringify(createOrderBody),
        });
    });

    await page.route("**/api/payments/order/promotion/create", async (route) => {
        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify(promotionPaymentBody),
        });
    });

    await page.route("**/api/tbank-payments/order/promotion/create", async (route) => {
        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify(promotionPaymentBody),
        });
    });

    await page.route("https://geocode-maps.yandex.ru/1.x/**", async (route) => {
        const url = route.request().url();

        const isSuggestionRequest = url.includes("results=10");

        const address = isSuggestionRequest
            ? "Россия, Республика Крым, Симферополь, улица Киевская, 10"
            : "Россия, Республика Крым, Симферополь, улица Пушкина, 1";

        const pos = isSuggestionRequest
            ? "34.1200 44.9600"
            : "34.1024 44.9521";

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
                                            text: address,
                                        },
                                    },
                                    name: address,
                                    Point: {
                                        pos,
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

async function openCreateOrderPage(page, options = {}) {
    await setFakeAuth(page);
    await setupCreateOrderMocks(page, options);

    await page.goto(`${FRONT_URL}/create-order`, {

        waitUntil: "domcontentloaded",

        timeout: 30000,

    });

    if (page.url().includes("/login")) {
        await page.screenshot({
            path: "create-order-redirected-to-login.png",
            fullPage: true,
        });

        throw new Error("После fake JWT произошёл редирект на /login.");
    }

    await expect(page.locator(".create-page")).toBeVisible({
        timeout: 15000,
    });

    await expect(
        page.getByRole("dialog", {
            name: "Создать заказ",
            exact: true,
        })
    ).toBeVisible({
        timeout: 15000,
    });
}

async function goToOrderStep(page, step) {
    const dialog = page.getByRole("dialog", {
        name: "Создать заказ",
        exact: true,
    });

    const currentStep = dialog.locator(
        `[data-order-step="${step}"]`
    );

    if (!(await currentStep.isVisible())) {
        await dialog.getByRole("button", {
            name: new RegExp(`^Шаг ${step}:`),
        }).click();
    }

    await expect(currentStep).toBeVisible();

    return dialog;
}


async function confirmPromotionPayment(
    page,
    amount
) {
    await mockUnifiedPaymentMethods(page);

    await clickCreateOrderButton(page);

    const dialog = unifiedPaymentDialog(page);

    await expect(dialog).toBeVisible();

    await expect(
        dialog.locator(".cc-payment-total")
    ).toContainText(
        `${amount.toLocaleString("ru-RU")} ₽`
    );

    await confirmUnifiedPayment(page);
}

async function clickCreateOrderButton(page) {
    const dialog =
        await goToOrderStep(page, 4);

    const button = dialog.getByRole(
        "button",
        {
            name: "Создать заказ",
            exact: true,
        }
    );

    await expect(button).toBeEnabled();

    await button.click({
        noWaitAfter: true,
    });
}

async function clickAddressCard(page) {
    await goToOrderStep(page, 2);

    const button = page.locator(
        ".miniCardBtn"
    );

    await expect(button).toBeVisible();

    await button.click();
}

async function clickAsapToggle(page) {
    await goToOrderStep(page, 2);

    const toggle = page.getByRole("switch", {
        name: "Как можно скорее",
        exact: true,
    });

    if (await toggle.isChecked()) {
        await toggle.uncheck();
    } else {
        await toggle.check();
    }
}

async function selectTestService(
    page,
    serviceName = "Перевозка мебели",
    description = "мебель"
) {
    await goToOrderStep(page, 1);
    const search = page.getByRole("textbox", {
        name: "Что нужно сделать?",
    });

    await search.fill(description);

    const suggestion = page
        .locator(".serviceSuggestionItem")
        .filter({
            hasText: serviceName,
        });

    await expect(suggestion).toBeVisible({
        timeout: 10000,
    });

    await suggestion.click();

    await expect(
        page.locator(".selectedServiceCard")
    ).toContainText(serviceName);
}


async function openOrderParameters(page) {
    await goToOrderStep(page, 1);

    await expect(
        page.locator("#order-service-search")
    ).toBeVisible();
}

async function openOrderPhotos(page) {
    await goToOrderStep(page, 1);

    await expect(
        page.locator('input[aria-label="Добавить фотографии"]')
    ).toHaveCount(1);
}

async function backToOrder(page) {
    await expect(
        page.getByRole("dialog", {
            name: "Создать заказ",
            exact: true,
        })
    ).toBeVisible();
}


async function openPromotionOptions(page) {
    await goToOrderStep(page, 4);

    const details = page.locator(
        ".cc-publication-promotion"
    );

    await expect(details).toBeVisible();

    if ((await details.getAttribute("open")) === null) {
        await details.locator("summary").click();
    }

    await expect(
        details.locator(".promoOptions")
    ).toBeVisible();
}

async function fillRequiredOrderFields(page) {
    await selectTestService(
        page,
        "Перевозка мебели",
        "Нужно перевезти мебель аккуратно"
    );

    await goToOrderStep(page, 3);

    await page
        .locator("#order-proposed-sum")
        .fill("1500");
}

test.describe("CreateOrderPage", () => {

    test("мастер использует компактный мобильный viewport", async ({ page }) => {
        await page.setViewportSize({
            width: 390,
            height: 844,
        });

        await goToOrderStep(page, 3);

        const wizard = page.locator(".cc-order-wizard");
        const body = wizard.locator(".cc-sheet__body");
        const field = page.locator("#order-proposed-sum");

        await expect(field).toBeVisible();

        const fontSize = await field.evaluate(
            element => parseFloat(
                getComputedStyle(element).fontSize
            )
        );

        expect(fontSize).toBeGreaterThanOrEqual(16);

        await expect(body).toHaveCount(1);

        const geometry = await body.evaluate(element => ({
            clientWidth: element.clientWidth,
            scrollWidth: element.scrollWidth,
            clientHeight: element.clientHeight,
            scrollHeight: element.scrollHeight,
        }));

        expect(
            geometry.scrollWidth - geometry.clientWidth
        ).toBeLessThanOrEqual(1);

        expect(
            geometry.clientHeight
        ).toBeGreaterThan(0);

        await expect(
            wizard.locator(".cc-sheet__footer")
        ).toBeVisible();
    });

    test.beforeEach(async ({ page }) => {
        await openCreateOrderPage(page);
    });

    test(
        "@release-smoke обычный заказ: поля доступны на узком экране",
        async ({ page }) => {
            await expect(
                page.getByRole("dialog", {
                    name: "Создать заказ",
                    exact: true,
                })
            ).toBeVisible();

            await selectTestService(
                page,
                "Перевозка мебели",
                "Проверка формы на мобильном экране"
            );

            await goToOrderStep(page, 3);

            await page.locator(
                "#order-proposed-sum"
            ).fill("1500");

            await expect(
                page.locator(
                    "#order-proposed-sum"
                )
            ).toHaveValue("1500");

            await goToOrderStep(page, 1);

            await expect(
                page.locator(
                    "#order-service-search"
                )
            ).toHaveValue(
                "Проверка формы на мобильном экране"
            );

            for (const step of [1, 2, 3, 4]) {
                const dialog =
                    await goToOrderStep(page, step);

                const overflow =
                    await dialog.evaluate(
                        (element) =>
                            element.scrollWidth -
                            element.clientWidth
                    );

                expect(overflow)
                    .toBeLessThanOrEqual(2);
            }
        }
    );

    test(
        "отображает страницу создания заказа",
        async ({ page }) => {
            const dialog = page.getByRole(
                "dialog",
                {
                    name: "Создать заказ",
                    exact: true,
                }
            );

            await expect(dialog)
                .toBeVisible();

            await expect(dialog)
                .toContainText("Шаг 1 из 4");

            await expect(
                dialog.getByRole("textbox", {
                    name: "Что нужно сделать?",
                })
            ).toBeVisible();

            await expect(
                dialog.locator(
                    "#order-service-search"
                )
            ).toBeVisible();

            await expect(
                dialog.locator(
                    "#order-service-search"
                )
            ).toHaveAttribute(
                "placeholder",
                "Напишите, что нужно сделать…"
            );

            await expect(
                dialog.getByRole("button", {
                    name: "Создать заказ",
                    exact: true,
                })
            ).toHaveCount(0);

            await goToOrderStep(page, 2);

            await expect(dialog)
                .toContainText(
                    "Как можно скорее"
                );

            await goToOrderStep(page, 3);

            await expect(
                dialog.locator(
                    "#order-proposed-sum"
                )
            ).toBeVisible();



            await goToOrderStep(page, 4);

            await expect(
                dialog.locator(".cc-publication-total > strong")
            ).toHaveText("0 ₽");

            await expect(
                dialog.getByRole("button", {
                    name: "Создать заказ",
                    exact: true,
                })
            ).toBeVisible();
        }
    );

    test(
        "проходит четыре шага и создаёт заказ с описанием из поиска услуги",
        async ({ page }) => {
            let createCalls = 0;
            let submittedBody = null;

            await page.route(
                "**/api/orders/",
                async (route) => {
                    createCalls += 1;

                    submittedBody =
                        route.request().postData();

                    await route.fulfill({
                        status: 200,
                        json: {
                            success: true,
                            id: 777,
                        },
                    });
                }
            );

            const dialog = page.getByRole(
                "dialog",
                {
                    name: "Создать заказ",
                    exact: true,
                }
            );

            const next = dialog.getByRole(
                "button",
                {
                    name: "Продолжить",
                    exact: true,
                }
            );

            // Без услуги нельзя продолжить.
            await next.click();

            await expect(
                dialog.getByRole("alert")
            ).toContainText(
                "Выберите подходящую услугу"
            );

            await expect(dialog)
                .toContainText("Шаг 1 из 4");

            expect(createCalls).toBe(0);

            await selectTestService(page);

            // Поисковый запрос становится описанием задачи.
            await expect(
                page.locator("#order-service-search")
            ).toHaveValue("мебель");

            await next.click();

            await expect(dialog)
                .toContainText("Шаг 2 из 4");

            await expect(dialog)
                .toContainText(
                    "Пушкина"
                );

            await expect(dialog)
                .toContainText(
                    "Как можно скорее"
                );

            await next.click();

            await expect(dialog)
                .toContainText("Шаг 3 из 4");

            await page.locator(
                "#order-proposed-sum"
            ).fill("1500");

            await next.click();

            await expect(dialog)
                .toContainText("Шаг 4 из 4");

            await expect(dialog)
                .toContainText(
                    "Перевозка мебели"
                );

            await goToOrderStep(page, 1);

            await expect(
                page.locator("#order-service-search")
            ).toHaveValue("мебель");

            await goToOrderStep(page, 4);

            await expect(
                dialog.getByRole("button", {
                    name: "Создать заказ",
                    exact: true,
                })
            ).toBeVisible();

            await expect(
                dialog.getByRole("button", {
                    name: "Изменить: Стоимость",
                    exact: true,
                })
            ).toContainText(/1[\s\u00a0]?500 ₽/);

            await expect(
                dialog.getByText("Нужно купить материалы", {
                    exact: true,
                })
            ).toHaveCount(0);

            expect(createCalls).toBe(0);

            page.once(
                "dialog",
                nativeDialog =>
                    nativeDialog.accept()
            );

            await dialog.getByRole("button", {
                name: "Создать заказ",
                exact: true,
            }).click();

            await expect.poll(
                () => createCalls
            ).toBe(1);

            expect(submittedBody).toMatch(
                /name="description"\r?\n\r?\nмебель\r?\n/
            );

            await expect(page)
                .toHaveURL(/\/orders/);
        }
    );

    test(
        "возвращается из проверки к редактированию без потери данных",
        async ({ page }) => {
            await fillRequiredOrderFields(page);

            const dialog =
                await goToOrderStep(page, 4);

            await dialog.getByRole("button", {
                name: "Изменить: Услуга",
                exact: true,
            }).click();

            await expect(
                page.locator("#order-service-search")
            ).toHaveValue(
                "Нужно перевезти мебель аккуратно"
            );

            await selectTestService(
                page,
                "Перевозка мебели",
                "Обновлённое описание: перевозка мебели"
            );

            await goToOrderStep(page, 4);

            await goToOrderStep(page, 1);

            await expect(
                page.locator("#order-service-search")
            ).toHaveValue(
                "Обновлённое описание: перевозка мебели"
            );

            await goToOrderStep(page, 4);

            await expect(dialog)
                .toContainText(
                    /1[\s\u00a0]?500 ₽/
                );
        }
    );


    test(
        "из итогового экрана открывает редактирование стоимости",
        async ({ page }) => {
            await fillRequiredOrderFields(page);

            const dialog =
                await goToOrderStep(page, 4);

            await dialog.getByRole("button", {
                name: "Изменить: Стоимость",
                exact: true,
            }).click();

            await expect(dialog)
                .toContainText("Шаг 3 из 4");

            const price = page.locator(
                "#order-proposed-sum"
            );

            await expect(price)
                .toBeVisible();

            await expect(price)
                .toHaveValue("1500");

            await price.fill("1850");

            await goToOrderStep(page, 4);

            await expect(
                dialog.getByRole("button", {
                    name: "Изменить: Стоимость",
                    exact: true,
                })
            ).toContainText(/1[\s\u00a0]?850 ₽/);
        }
    );

    test(
        "позволяет удалить фотографию до публикации",
        async ({ page }) => {
            await openOrderPhotos(page);

            const input = page.locator(
                'input[aria-label="Добавить фотографии"]'
            );

            await expect(input).toHaveCount(1);

            await input.setInputFiles({
                name: "photo.png",
                mimeType: "image/png",

                buffer: Buffer.from(
                    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=",
                    "base64"
                ),
            });

            await expect(
                page.locator(".cc-order-photo")
            ).toHaveCount(1);

            await page.getByRole("button", {
                name: "Удалить фото 1",
                exact: true,
            }).click();

            await expect(
                page.locator(".cc-order-photo")
            ).toHaveCount(0);
        }
    );

    test("загружает адрес из профиля", async ({ page }) => {
        await goToOrderStep(page, 2);

        await expect(page.getByText("Адрес заказа", { exact: true })).toBeVisible({
            timeout: 10000,
        });

        await expect(page.locator(".miniSub").filter({ hasText: /Пушкина.*1/ })).toBeVisible();
    });

    test("открывает и закрывает блок адреса", async ({ page }) => {
        await clickAddressCard(page);

        await expect(page.getByPlaceholder("Введите адрес")).toBeVisible();

        await clickAddressCard(page);

        await expect(page.getByPlaceholder("Введите адрес")).not.toBeVisible();
    });

    test("показывает подсказки адреса и выбирает адрес", async ({ page }) => {
        await clickAddressCard(page);

        const addressInput = page.getByPlaceholder("Введите адрес");

        await addressInput.fill("Киевская 10");

        await expect(page.locator(".suggestions li").first()).toBeVisible({
            timeout: 10000,
        });

        await page.locator(".suggestions li").first().click();

        await expect(addressInput).toHaveValue(
            "Симферополь, улица Киевская, 10"
        );

        const confirm = page.getByRole("button", {
            name: "Подтвердить адрес",
            exact: true,
        });

        await expect(confirm).toBeEnabled();
        await confirm.click();

        await expect(addressInput).not.toBeVisible();

        await expect(
            page.locator(".miniSub")
        ).toContainText(/Киевская.*10/);
    });

    test("переключает адрес в ручной режим", async ({ page }) => {
        await clickAddressCard(page);

        await page.getByRole("button", { name: "Изменить" }).click();

        await expect(page.getByRole("button", { name: "На карте" })).toBeVisible();
        await expect(page.getByRole("button", { name: "GPS" })).toBeVisible();
    });

    test("переключает срочно / ко времени", async ({ page }) => {
        await goToOrderStep(page, 2);

        await expect(page.getByText("Как можно скорее")).toBeVisible();

        await clickAsapToggle(page);

        await expect(page.locator(".cc-task-time-tile > strong")).toHaveText("Ко времени");
        await expect(
            page.locator('.cc-task-date-card input[type="date"]')
        ).toBeVisible();

        await expect(
            page.locator('.cc-task-date-card input[type="time"]')
        ).toBeVisible();

        await expect(
            page.getByRole("button", {
                name: "Подтвердить время",
                exact: true,
            })
        ).toBeEnabled();

        await clickAsapToggle(page);

        await expect(page.locator(".cc-task-time-tile > strong")).toHaveText("Как можно скорее");
        await expect(page.locator('.cc-task-date-card input[type="date"]')).not.toBeVisible();
    });

    test(
        "поиск услуг скрывает Такси и Курьер",
        async ({ page }) => {
            const search = page.getByRole("textbox", {
                name: "Что нужно сделать?",
            });

            await search.fill("мебель");

            const suggestions = page.locator(
                ".serviceSuggestionList"
            );

            await expect(suggestions).toBeVisible();

            await expect(suggestions).toContainText(
                "Перевозка мебели"
            );

            await expect(suggestions).toContainText(
                "Вывоз мусора"
            );

            await expect(suggestions).not.toContainText(
                "Такси"
            );

            await expect(suggestions).not.toContainText(
                "Курьер"
            );
        }
    );

    test(
        "выбирает услугу и сохраняет категорию",
        async ({ page }) => {
            await selectTestService(
                page,
                "Перевозка мебели"
            );

            const selected = page.locator(
                ".selectedServiceCard"
            );

            await expect(selected).toContainText(
                "Перевозка мебели"
            );

            await expect(selected).toContainText(
                "Категория: Грузоперевозки"
            );

            await expect(
                page.locator(".serviceSuggestionPanel")
            ).not.toBeVisible();
        }
    );

    test("ограничивает сумму максимумом 300000", async ({ page }) => {
        await goToOrderStep(page, 3);

        const amountInput = page.locator("#order-proposed-sum");

        await amountInput.fill("999999");

        await expect(amountInput).toHaveValue("300000");
    });

    test("очищает отрицательную сумму", async ({ page }) => {
        await goToOrderStep(page, 3);

        const amountInput = page.locator("#order-proposed-sum");

        await amountInput.fill("-10");

        await expect(amountInput).toHaveValue("");
    });

    test("показывает ошибку, если адрес пустой", async ({ page }) => {
        await selectTestService(page);

        await clickAddressCard(page);

        await page.getByPlaceholder("Введите адрес").fill("");

        await clickCreateOrderButton(page);

        await expect(
            page.locator(".createOrderErrorToast__message")
        ).toContainText("Адрес обязателен");
    });

    test("показывает ошибку, если адрес является координатами", async ({ page }) => {
        await selectTestService(page);

        await clickAddressCard(page);

        await page.getByPlaceholder("Введите адрес").fill("Координаты: 44.9, 34.1");

        await clickCreateOrderButton(page);

        await expect(
            page.locator(".createOrderErrorToast__message")
        ).toContainText("Нужно указать адрес текстом");
    });

    test(
        "не создаёт заказ без выбранной услуги",
        async ({ page }) => {
        await goToOrderStep(page, 3);

            await page.locator("#order-proposed-sum")
                .fill("1500");

            await clickCreateOrderButton(page);

            await expect(
                page.locator(".createOrderErrorToast__message")
            ).toContainText(
                "Выберите подходящую услугу из подсказки"
            );
        }
    );

    test(
        "не создаёт заказ с некорректной суммой",
        async ({ page }) => {
            await selectTestService(page);

            await clickCreateOrderButton(page);

            await expect(
                page.locator(".createOrderErrorToast__message")
            ).toContainText(
                "Укажите корректную сумму за работу"
            );
        }
    );

    test("успешно создаёт заказ без продвижения", async ({ page }) => {
        let createOrderRequest = null;

        await page.route("**/api/orders/", async (route) => {
            createOrderRequest = route.request();

            await route.fulfill({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify({
                    id: 777,
                    success: true,
                }),
            });
        });

        let alertText = "";

        page.once("dialog", async (dialog) => {
            alertText = dialog.message();
            await dialog.accept();
        });

        await fillRequiredOrderFields(page);

        await clickCreateOrderButton(page);

        await expect
            .poll(() => createOrderRequest, {
                timeout: 10000,
            })
            .not.toBeNull();

        expect(createOrderRequest.method()).toBe("POST");

        const postData = createOrderRequest.postData() || "";

        expect(postData).toContain("Нужно перевезти мебель аккуратно");
        expect(postData).toContain("Симферополь");
        expect(postData).toContain("1500");
        expect(postData).toContain("cash");
        expect(postData).toContain("44.9521,34.1024");

        await expect
            .poll(() => alertText, {
                timeout: 5000,
            })
            .toContain("Заказ успешно создан");

        await expect(page).toHaveURL(/\/orders/);
    });

    test("показывает ошибку, если создание заказа не удалось", async ({ page }) => {
        await page.route("**/api/orders/", async (route) => {
            await route.fulfill({
                status: 500,
                contentType: "application/json",
                body: JSON.stringify({
                    message: "Ошибка сервера при создании заказа",
                }),
            });
        });

        await fillRequiredOrderFields(page);

        await clickCreateOrderButton(page);

        await expect(
            page.locator(".createOrderErrorToast__message")
        ).toContainText(
            "Ошибка сервера при создании заказа"
        );
    });

    test(
        "при выбранном продвижении показывает сумму к оплате",
        async ({ page }) => {
        await openPromotionOptions(page);

            const highlight = page
                .locator(".promoOptions .promoOption")
                .filter({
                    hasText: "Выделить цветом",
                });

            await expect(highlight).toBeVisible();

            await expect(
                page.locator(".cc-publication-total > strong")
            ).toHaveText("0 ₽");

            await highlight.click();

            await expect(
                highlight.locator('input[type="checkbox"]')
            ).toBeChecked();

            await expect(
                page.locator(".cc-publication-total > strong")
            ).toHaveText("50 ₽");

            // Повторное нажатие отключает продвижение.
            await highlight.click();

            await expect(
                highlight.locator('input[type="checkbox"]')
            ).not.toBeChecked();

            await expect(
                page.locator(".cc-publication-total > strong")
            ).toHaveText("0 ₽");
        }
    );

    test("создаёт заказ с продвижением и открывает ссылку оплаты", async ({ page }) => {
        await openPromotionOptions(page);

        const highlight = page
            .locator(".promoOptions .promoOption")
            .filter({
                hasText: "Выделить цветом",
            });

        await expect(highlight).toBeVisible();

        let promotionPaymentRequest = null;

        const paymentNavigation = await mockPaymentNavigation(page);

        await page.route(
            "**/api/tbank-payments/order/promotion/create",
            async (route) => {
                promotionPaymentRequest = route.request();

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

        await highlight.click();

        await expect(
            highlight.locator('input[type="checkbox"]')
        ).toBeChecked();

        await expect(
            page.locator(".cc-publication-total > strong")
        ).toHaveText("50 ₽");

        await fillRequiredOrderFields(page);

        await confirmPromotionPayment(page, 50);

        await expect
            .poll(() => promotionPaymentRequest, {
                timeout: 10000,
            })
            .not.toBeNull();

        expect(promotionPaymentRequest.method()).toBe("POST");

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

    test("загружает фото и показывает превью", async ({ page }) => {
        const tinyPngBase64 =
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=";

        await openOrderPhotos(page);

        await page.locator('input[type="file"]').setInputFiles({
            name: "photo.png",
            mimeType: "image/png",
            buffer: Buffer.from(tinyPngBase64, "base64"),
        });

        await expect(page.getByAltText("Фото 1")).toBeVisible({
            timeout: 15000,
        });
    });
});

// ============================================================
// CARGOCAMP: DYNAMIC ORDER FORM E2E
// Полностью изолированные сценарии.
// ============================================================

const DYNAMIC_TEST_SERVICE = {
    type: "subcategory",

    categoryId: 2,
    categoryName: "Ремонт",

    subcategoryId: 20,
    subcategoryName: "Ремонт сантехники",

    label: "Ремонт сантехники",

    formConfig: {
        fields: [
            {
                key: "workType",
                label: "Тип работы",
                type: "select",
                required: true,

                options: [
                    {
                        value: "faucet",
                        label: "Замена смесителя",
                    },
                    {
                        value: "pipes",
                        label: "Ремонт труб",
                    },
                ],
            },

            {
                key: "tasksCount",
                label: "Количество точек",
                type: "number",
                required: true,
                min: 1,
                max: 5,
            },

            {
                key: "needAssistant",
                label: "Нужен помощник",
                type: "boolean",
            },

            {
                key: "assistantNote",
                label: "Комментарий помощнику",
                type: "textarea",
                required: true,

                showWhen: {
                    field: "needAssistant",
                    equals: true,
                },
            },
        ],
    },

    pricingConfig: {
        enabled: true,
        calculator: "fixed_service",

        visitPrice: 500,

        workTypePrices: {
            faucet: 700,
            pipes: 1000,
        },

        quantityField: "tasksCount",
        quantityLabel: "Количество точек",
        pricePerUnit: 100,

        minimumPrice: 0,
        maximumPrice: 300000,
        rangePercent: 10,
    },
};

/**
 * Подменяет поиск услуг.
 *
 * Все результаты вымышленные.
 * Реальный API не вызывается.
 */
async function selectDynamicTestService(page) {
    await page.route(
        "**/api/category/search**",
        async (route) => {
            await route.fulfill({
                status: 200,

                json: {
                    success: true,
                    results: [
                        DYNAMIC_TEST_SERVICE,
                    ],
                },
            });
        }
    );

    await goToOrderStep(page, 1);

    const search = page.getByRole(
        "textbox",
        {
            name: "Что нужно сделать?",
        }
    );

    await search.fill("смеситель");

    const suggestion = page
        .locator(".serviceSuggestionItem")
        .filter({
            hasText: "Ремонт сантехники",
        });

    await expect(suggestion).toBeVisible({
        timeout: 10000,
    });

    await suggestion.click();

    await expect(
        page.locator(".selectedServiceCard")
    ).toContainText(
        "Ремонт сантехники"
    );

    await goToOrderStep(page, 2);

    await expect(
        page.locator(".dynamicServiceFields")
    ).toBeVisible();
}

/**
 * Заполняет стоимость и параметры услуги.
 */
async function fillDynamicTestFields(
    page,
    {
        count = 2,
        amount = "1500",
    } = {}
) {
    const fields = page.locator(
        ".dynamicServiceFields"
    );

    await fields
        .locator(".field")
        .filter({
            hasText: "Тип работы",
        })
        .locator("select")
        .selectOption("faucet");

    if (count !== null) {
        await fields
            .locator(".field")
            .filter({
                hasText: "Количество точек",
            })
            .locator('input[type="number"]')
            .fill(String(count));
    }

    await backToOrder(page);

    await goToOrderStep(page, 3);

    await page
        .locator("#order-proposed-sum")
        .fill(amount);

    await goToOrderStep(page, 2);
}

/**
 * Извлекает JSON из FormData-запроса.
 *
 * Используется для проверки serviceDetails,
 * которые реально передаются фронтендом.
 */
function readMultipartJson(request, fieldName) {
    const body = request.postData() || "";

    const match = body.match(
        new RegExp(
            `name="${fieldName}"\\r?\\n\\r?\\n([^\\r\\n]+)`
        )
    );

    if (!match) {
        throw new Error(
            `Поле ${fieldName} отсутствует в FormData`
        );
    }

    return JSON.parse(match[1]);
}

test.describe(
    "CreateOrderPage — динамические поля и оплата",
    () => {
        test.beforeEach(async ({ page }) => {
            await openCreateOrderPage(page);
        });


        test(
            "динамические поля используют подсказки без верхних подписей",
            async ({ page }) => {
                await selectDynamicTestService(page);

                const fields = page.locator(".dynamicServiceFields");

                await expect(fields.locator(".label")).toHaveCount(0);

                const workType = fields.getByRole("combobox", {
                    name: "Тип работы",
                });

                await expect(workType).toBeVisible();

                await expect(
                    workType.locator('option[value=""]')
                ).toHaveText("Выберите: Тип работы");

                const count = fields.getByRole("spinbutton", {
                    name: "Количество точек",
                });

                await expect(count).toHaveAttribute(
                    "placeholder",
                    "Количество точек"
                );

                await fields.getByRole("checkbox", {
                    name: "Нужен помощник",
                }).check();

                const note = fields.getByRole("textbox", {
                    name: "Комментарий помощнику",
                });

                await expect(note).toBeVisible();

                await expect(note).toHaveAttribute(
                    "placeholder",
                    "Комментарий помощнику"
                );
            }
        );

        // ------------------------------------------------
        // 1. ОБЯЗАТЕЛЬНЫЕ ПОЛЯ
        // ------------------------------------------------

        test(
            "не создаёт заказ без обязательного динамического поля",
            async ({ page }) => {
                await selectDynamicTestService(page);

                await fillDynamicTestFields(page, {
                    count: null,
                });

                let createRequests = 0;

                await page.route(
                    "**/api/orders/",
                    async (route) => {
                        createRequests++;

                        await route.fulfill({
                            status: 200,
                            json: {
                                success: true,
                                id: 777,
                            },
                        });
                    }
                );

                await clickCreateOrderButton(page);

                await expect(
                    page.locator(".createOrderErrorToast__message")
                ).toContainText(
                    "Заполните поле «Количество точек»"
                );

                expect(createRequests).toBe(0);
            }
        );

        // ------------------------------------------------
        // 2. ОГРАНИЧЕНИЯ ЧИСЛОВОГО ПОЛЯ
        // ------------------------------------------------

        test(
            "не принимает число больше максимума",
            async ({ page }) => {
                await selectDynamicTestService(page);

                await fillDynamicTestFields(page, {
                    count: 7,
                });

                await clickCreateOrderButton(page);

                await expect(
                    page.locator(".createOrderErrorToast__message")
                ).toContainText(
                    "Максимальное значение поля «Количество точек» — 5"
                );
            }
        );

        // ------------------------------------------------
        // 3. УСЛОВНО ОБЯЗАТЕЛЬНОЕ ПОЛЕ
        // ------------------------------------------------

        test(
            "требует комментарий только при выборе помощника",
            async ({ page }) => {
                await selectDynamicTestService(page);

                await fillDynamicTestFields(page);

                const assistant = page
                    .locator(".dynamicBooleanField")
                    .filter({
                        hasText: "Нужен помощник",
                    })
                    .locator('input[type="checkbox"]');

                await expect(assistant).not.toBeChecked();

                await assistant.check();

                const note = page
                    .locator(".dynamicServiceFields .field")
                    .filter({
                        hasText: "Комментарий помощнику",
                    });

                await expect(note).toBeVisible();

                await clickCreateOrderButton(page);

                await expect(
                    page.locator(".createOrderErrorToast__message")
                ).toContainText(
                    "Заполните поле «Комментарий помощнику»"
                );
            }
        );

        // ------------------------------------------------
        // 4. ОЧИСТКА СКРЫТЫХ ПОЛЕЙ
        // ------------------------------------------------

        test(
            "удаляет скрытое поле из отправляемого заказа",
            async ({ page }) => {
                await selectDynamicTestService(page);

                await fillDynamicTestFields(page);

                const assistant = page
                    .locator(".dynamicBooleanField")
                    .filter({
                        hasText: "Нужен помощник",
                    })
                    .locator('input[type="checkbox"]');

                await assistant.check();

                const note = page
                    .locator(".dynamicServiceFields .field")
                    .filter({
                        hasText: "Комментарий помощнику",
                    })
                    .locator("textarea");

                await note.fill(
                    "Помощнику потребуется инструмент"
                );

                await assistant.uncheck();

                await expect(
                    page.locator(".dynamicServiceFields .field")
                        .filter({
                            hasText: "Комментарий помощнику",
                        })
                ).toHaveCount(0);

                let createRequest = null;

                await page.route(
                    "**/api/orders/",
                    async (route) => {
                        createRequest = route.request();

                        await route.fulfill({
                            status: 200,
                            json: {
                                success: true,
                                id: 777,
                            },
                        });
                    }
                );

                page.once(
                    "dialog",
                    async (dialog) => {
                        await dialog.accept();
                    }
                );

                await clickCreateOrderButton(page);

                await expect.poll(
                    () => createRequest
                ).not.toBeNull();

                const details = readMultipartJson(
                    createRequest,
                    "serviceDetails"
                );

                expect(details).toMatchObject({
                    workType: "faucet",
                    tasksCount: 2,
                    needAssistant: false,
                });

                expect(details).not.toHaveProperty(
                    "assistantNote"
                );
            }
        );

        // ------------------------------------------------
        // 5. РЕКОМЕНДУЕМАЯ ЦЕНА
        // ------------------------------------------------

        test(
            "рассчитывает стоимость и подставляет сумму",
            async ({ page }) => {
                await selectDynamicTestService(page);

                await fillDynamicTestFields(page);

                /*
                 * Тестовая формула:
                 *
                 * Выезд: 500 ₽
                 * Замена смесителя: 700 ₽
                 * 2 точки × 100 ₽: 200 ₽
                 *
                 * Итого: 1400 ₽
                 */
                await goToOrderStep(page, 3);

                await expect(
                    page.locator(".cc-budget-card".concat(":has(.cc-budget-range)"))
                ).toBeVisible();

                await expect(
                    page.locator(".cc-budget-range")
                ).toContainText(
                    /1[\s\u00a0]?300/
                );

                await expect(
                    page.locator(".cc-budget-range")
                ).toContainText(
                    /1[\s\u00a0]?500/
                );

                await page.getByRole(
                    "button",
                    {
                        name: /Использовать рекомендацию|Рекомендация применена/,
                    }
                ).click();

                await expect(
                    page.locator("#order-proposed-sum")
                ).toHaveValue("1400");
            }
        );

        // ------------------------------------------------
        // 6. ВЫБОР Т-БАНКА
        // ------------------------------------------------

        test(
            "выбирает Т-Банк и создаёт платёж через его API",
            async ({ page }) => {
        await openPromotionOptions(page);

                const highlight = page
                    .locator(".promoOptions .promoOption")
                    .filter({
                        hasText: "Выделить цветом",
                    });

                await highlight.click();

                await expect(
                    page.locator(".cc-publication-total > strong")
                ).toHaveText("50 ₽");



                const paymentNavigation =
                    await mockPaymentNavigation(page);

                let tbankRequest = null;
                let yooRequests = 0;

                await page.route(
                    "**/api/tbank-payments/order/promotion/create",
                    async (route) => {
                        tbankRequest = route.request();

                        await route.fulfill({
                            status: 200,
                            json: {
                                success: true,
                                confirmationUrl:
                                    "https://payment.example.test/confirm",
                            },
                        });
                    }
                );

                await page.route(
                    "**/api/payments/order/promotion/create",
                    async (route) => {
                        yooRequests++;

                        await route.fulfill({
                            status: 500,
                            json: {
                                success: false,
                            },
                        });
                    }
                );

                await fillRequiredOrderFields(page);

                await confirmPromotionPayment(page, 50);

                await expect.poll(
                    () => tbankRequest
                ).not.toBeNull();

                expect(
                    tbankRequest.method()
                ).toBe("POST");

                expect(
                    tbankRequest.postDataJSON()
                ).toMatchObject({
                    orderId: 777,
                    paymentMode: "redirect",
                });

                expect(yooRequests).toBe(0);

                await expect
                    .poll(
                        () => paymentNavigation.getOpenedUrl()
                    )
                    .toBe(
                        "https://payment.example.test/confirm"
                    );

                await expect(page).toHaveURL(
                    "https://payment.example.test/confirm"
                );
            }
        );

        // ------------------------------------------------
        // 7. СОХРАНЁННАЯ КАРТА
        // ------------------------------------------------

        test(
            "после успешной оплаты сохранённой картой Т-Банка открывает заказы",
            async ({ page }) => {
        await openPromotionOptions(page);

                await page.route(
                    "**/api/auth/profile",
                    async (route) => {
                        await route.fulfill({
                            status: 200,
                            json: {
                                ...testUser,
                                ...profileLocation,
                                debt: 0,
                                yookassaPaymentMethodId: null,
                                tbankCardBound: true,
                                tbankCardMask: "МИР •••• 1234",
                                autoCommissionProvider: "tbank",
                            },
                        });
                    }
                );

                let paymentRequests = 0;

                await page.route(
                    "**/api/tbank-payments/order/promotion/create",
                    async (route) => {
                        paymentRequests++;

                        expect(
                            route.request().postDataJSON()
                        ).toMatchObject({
                    orderId: 777,
                            paymentMode: "saved_card",
                        });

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

                const messages = [];

                page.on(
                    "dialog",
                    async (dialog) => {
                        messages.push(
                            dialog.message()
                        );

                        await dialog.accept();
                    }
                );

                await page
                    .locator(".promoOptions .promoOption")
                    .filter({
                        hasText: "Выделить цветом",
                    })
                    .click();

                await fillRequiredOrderFields(page);

                await mockUnifiedPaymentMethods(page, {
                    autoPaymentCard: {
                        mask: "МИР •••• 1234",
                    },
                });

                await clickCreateOrderButton(page);


                await expect.poll(
                    () =>
                        messages.some((message) =>
                            message.includes(
                                "продвижение оплачено"
                            )
                        )
                ).toBe(true);

                await expect(page).toHaveURL(
                    /\/orders(?:\?|$)/
                );

                expect(paymentRequests).toBe(1);
            }
        );

        // ------------------------------------------------
        // 8. ОШИБКА ПЛАТЁЖНОГО ПРОВАЙДЕРА
        // ------------------------------------------------

        test(
            "при отказе банка сохраняет заказ и предлагает повторную оплату",
            async ({ page }) => {
        await openPromotionOptions(page);

                let paymentRequests = 0;
                let paymentBody = null;

                await page.route(
                    "**/api/tbank-payments/order/promotion/create",
                    async (route) => {
                        paymentRequests++;

                        paymentBody =
                            route.request().postDataJSON();

                        await route.fulfill({
                            status: 200,
                            json: {
                                success: false,
                                provider: "tbank",
                                paymentId: "failed_promotion_777",
                                status: "REJECTED",
                                paid: false,
                                paymentProcessing: false,
                                error: "Тестовый платёж отклонён",
                            },
                        });
                    }
                );

                await page.route(
                    "**/api/orders/creator/1",
                    async (route) => {
                        await route.fulfill({
                            status: 200,
                            json: [],
                        });
                    }
                );

                await page.route(
                    "**/api/express/express-orders/me?mode=created",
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

                await page
                    .locator(".promoOptions .promoOption")
                    .filter({
                        hasText: "Выделить цветом",
                    })
                    .click();

                await fillRequiredOrderFields(page);

                await confirmPromotionPayment(page, 50);

                await expect(page).toHaveURL(
                    /\/my-orders\/1(?:\?|$)/
                );

                await expect(
                    page.getByText(
                        "Заказ сохранён, но продвижение не оплачено. Повторите оплату. До её подтверждения заказ не виден исполнителям.",
                        { exact: true }
                    )
                ).toBeVisible();

                await expect.poll(
                    () => paymentRequests
                ).toBe(1);

                expect(paymentBody).toMatchObject({
                    orderId: 777,
                    paymentMode: "redirect",
                });

                await expect(page).not.toHaveURL(
                    /payment\.example\.test/
                );
            }
        );
    }
);

// ============================================================
// ДОПОЛНИТЕЛЬНЫЕ E2E-ТЕСТЫ ОБЫЧНОГО ЗАКАЗА
// Границы оплаты, координаты и данные отправки.
// ============================================================

function readMultipartText(request, fieldName) {
    const body = request.postData() || "";

    const pattern = new RegExp(
        `name="${fieldName}"\\r?\\n\\r?\\n([^\\r\\n]*)`
    );

    const match = body.match(pattern);

    if (!match) {
        throw new Error(
            `Поле "${fieldName}" отсутствует в FormData`
        );
    }

    return match[1];
}

test.describe(
    "CreateOrderPage — дополнительные проверки",
    () => {
        test.beforeEach(async ({ page }) => {
            await openCreateOrderPage(page);
        });

        test("в релизе доступна только прямая оплата", async ({ page }) => {
            await fillRequiredOrderFields(page);
            await goToOrderStep(page, 4);

            await expect(
                page.locator(
                    'input[name="paymentType"][value="guarantee"]'
                )
            ).toHaveCount(0);

            await expect(
                page.locator(".cc-publication-price")
            ).toContainText(
                "Оплата напрямую исполнителю"
            );

            await expect(
                page.getByText("Предварительный расчёт гарантии")
            ).toHaveCount(0);

            await expect(
                page.getByRole("button", {
                    name: "Создать заказ",
                    exact: true,
                })
            ).toBeEnabled();
        });

        test(
            "не отправляет заказ с адресом без подтверждённых координат",
            async ({ page }) => {
                let createRequests = 0;

                await page.route(
                    "**/api/orders/",
                    async (route) => {
                        createRequests++;

                        await route.fulfill({
                            status: 200,
                            json: {
                                success: true,
                                id: 777,
                            },
                        });
                    }
                );

                await fillRequiredOrderFields(page);

                await clickAddressCard(page);

                const addressInput = page.getByPlaceholder(
                    "Введите адрес"
                );

                // Меняем адрес, но не выбираем
                // географическую подсказку.
                await addressInput.fill(
                    "Симферополь, неизвестная улица, 999"
                );

                await clickCreateOrderButton(page);

                await expect(
                    page.locator(
                        ".createOrderErrorToast__message"
                    )
                ).toContainText(
                    "Не удалось определить координаты адреса"
                );

                expect(createRequests).toBe(0);
            }
        );

        test(
            "передаёт основные поля заказа через multipart",
            async ({ page }) => {
                let createRequest = null;

                await page.route(
                    "**/api/orders/",
                    async (route) => {
                        createRequest = route.request();

                        await route.fulfill({
                            status: 200,
                            json: {
                                success: true,
                                id: 777,
                            },
                        });
                    }
                );

                page.on("dialog", (dialog) => {
                    dialog.accept();
                });

                await fillRequiredOrderFields(page);

                await clickCreateOrderButton(page);

                await expect.poll(
                    () => createRequest
                ).not.toBeNull();

                expect(createRequest.method()).toBe("POST");

                expect(
                    createRequest.headers()["content-type"]
                ).toContain("multipart/form-data");

                expect(
                    readMultipartText(createRequest, "categoryId")
                ).toBe("1");

                expect(
                    readMultipartText(createRequest, "subcategoryId")
                ).toBe("10");

                expect(
                    readMultipartText(createRequest, "proposedSum")
                ).toBe("1500");

                expect(
                    readMultipartText(createRequest, "paymentType")
                ).toBe("cash");

                expect(
                    readMultipartText(createRequest, "isAsap")
                ).toBe("true");

                expect(
                    readMultipartText(createRequest, "coordinates")
                ).toBe("44.9521,34.1024");

                expect(
                    readMultipartText(createRequest, "description")
                ).toBe(
                    "Нужно перевезти мебель аккуратно"
                );

                expect(
                    readMultipartJson(createRequest, "promotion")
                ).toEqual({
                    highlight: false,
                    recommended: false,
                    push: false,
                });
            }
        );

        test(
            "при заказе ко времени передаёт дату выполнения",
            async ({ page }) => {
                let createRequest = null;

                await page.route(
                    "**/api/orders/",
                    async (route) => {
                        createRequest = route.request();

                        await route.fulfill({
                            status: 200,
                            json: {
                                success: true,
                                id: 777,
                            },
                        });
                    }
                );

                page.on("dialog", (dialog) => {
                    dialog.accept();
                });

                await fillRequiredOrderFields(page);

                await clickAsapToggle(page);

                await expect(
                    page.locator(".cc-task-time-tile > strong")
                ).toHaveText("Ко времени");

                await clickCreateOrderButton(page);

                await expect.poll(
                    () => createRequest
                ).not.toBeNull();

                expect(
                    readMultipartText(createRequest, "isAsap")
                ).toBe("false");

                const workTime = readMultipartText(
                    createRequest,
                    "workTime"
                );

                expect(workTime).toMatch(
                    /^\d{4}-\d{2}-\d{2}T/
                );

                expect(
                    Number.isNaN(Date.parse(workTime))
                ).toBe(false);
            }
        );

        test(
            "суммирует три продвижения и отправляет их в платёж",
            async ({ page }) => {
        await openPromotionOptions(page);

                const promotionNames = [
                    "Выделить цветом",
                    "Рекомендуемый заказ",
                    "Push-уведомление исполнителям",
                ];

                for (const name of promotionNames) {
                    const option = page
                        .locator(".promoOptions .promoOption")
                        .filter({ hasText: name });

                    await option.click();

                    await expect(
                        option.locator('input[type="checkbox"]')
                    ).toBeChecked();
                }

                await expect(
                    page.locator(".cc-publication-total > strong")
                ).toHaveText("300 ₽");

                let createRequest = null;
                let paymentBody = null;

                await page.route(
                    "**/api/orders/",
                    async (route) => {
                        createRequest = route.request();

                        await route.fulfill({
                            status: 200,
                            json: {
                                success: true,
                                id: 777,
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
                                paidBySavedCard: true,
                                paid: true,
                            },
                        });
                    }
                );

                page.on("dialog", (dialog) => {
                    dialog.accept();
                });

                await fillRequiredOrderFields(page);

                await confirmPromotionPayment(page, 300);

                await expect.poll(
                    () => createRequest
                ).not.toBeNull();

                expect(
                    readMultipartJson(createRequest, "promotion")
                ).toEqual({
                    highlight: true,
                    recommended: true,
                    push: true,
                });

                await expect.poll(
                    () => paymentBody
                ).toMatchObject({
                    orderId: 777,
                    paymentMode: "redirect",
                });

                await expect(page).toHaveURL(
                    /\/orders(?:\?|$)/
                );
            }
        );
    }
);

test.describe("Черновики обычных заказов", () => {

    test.beforeEach(async ({ page }) => {
        await openCreateOrderPage(page);
    });

    test(
        "восстанавливает задачу, категорию, материалы и бюджет",
        async ({ page }) => {

            const draftKey =
                "cargocamp:regular-order-draft:v1:1";

            const task =
                "мебель";

            await selectTestService(page);

            const search = page.locator(
                "#order-service-search"
            );

            await expect(search)
                .toHaveValue(task);

            await openOrderParameters(page);

            await page.getByRole("switch", {
                name: "Нужно купить материалы",
                exact: true,
            }).check();

            await backToOrder(page);

            await goToOrderStep(page, 3);

            await page.locator(
                "#order-proposed-sum"
            ).fill("1750");

            // Проверяем фактическую запись.

            await expect.poll(async () => {
                return page.evaluate((key) => {
                    const raw =
                        localStorage.getItem(key);

                    if (!raw) return null;

                    const draft =
                        JSON.parse(raw);

                    return {
                        description:
                        draft.data.formData.description,

                        materialsRequired:
                        draft.data.materialsRequired,

                        proposedSum:
                        draft.data.formData.proposedSum,

                        wizardStep:
                        draft.data.wizardStep,
                    };

                }, draftKey);
            }).toEqual({
                description: task,
                materialsRequired: true,
                proposedSum: "1750",
                wizardStep: 3,
            });

            // Имитируем повторный запуск формы.

            await page.reload({
                waitUntil: "domcontentloaded",
            });

            const dialog = page.getByRole("dialog", {
                name: "Создать заказ",
                exact: true,
            });

            await expect(dialog)
                .toBeVisible();

            await expect(dialog)
                .toContainText("Шаг 3 из 4");

            await expect(
                page.locator("#order-proposed-sum")
            ).toHaveValue("1750");

            await goToOrderStep(page, 1);

            await expect(
                page.locator("#order-service-search")
            ).toHaveValue(task);

            await expect(
                page.locator(".selectedServiceCard")
            ).toContainText("Перевозка мебели");

            await openOrderParameters(page);

            await expect(
                page.getByRole("switch", {
                    name: "Нужно купить материалы",
                    exact: true,
                })
            ).toBeChecked();
        }
    );

});


test.describe("Regular order — destination and cargo UX", () => {
    const deliveryService = {
        type: "subcategory",
        categoryId: 3,
        categoryName: "Грузоперевозки",
        subcategoryId: 53,
        subcategoryName: "Доставка стройматериалов",
        label: "Доставка стройматериалов",
        pricingConfig: null,
        formConfig: {
            fields: [
                {
                    key: "destinationAddress",
                    type: "address",
                    label: "Куда доставить",
                    required: true,
                    coordinatesKey: "destinationCoordinates",
                },
                {
                    key: "cargoType",
                    type: "text",
                    label: "Что нужно перевезти",
                    required: true,
                    maxLength: 500,
                },
                {
                    key: "problemDescription",
                    type: "textarea",
                    label: "Дополнительные сведения",
                    maxLength: 1500,
                },
            ],
        },
    };

    async function openDelivery(page, width = 390) {
        await page.setViewportSize({
            width,
            height: 844,
        });

        await setFakeAuth(page);
        await setupCreateOrderMocks(page);

        await page.route("**/api/category/search**", route =>
            route.fulfill({
                status: 200,
                json: {
                    success: true,
                    results: [deliveryService],
                },
            })
        );

        await page.goto(`${FRONT_URL}/create-order`);

        await selectTestService(
            page,
            "Доставка стройматериалов",
            "Доставка стройматериалов"
        );

        await goToOrderStep(page, 2);

        await expect(
            page.locator("#dynamic-address-destinationAddress")
        ).toBeVisible();
    }

    test("@release-smoke two addresses retain compact mobile layout", async ({ page }) => {
        await openDelivery(page, 360);

        await expect(page.locator(".miniCardBtn"))
            .toContainText("Откуда?");

        await expect(page.locator(".cc-destination-caption"))
            .toHaveText("Куда?");

        await expect(
            page.getByRole("button", {
                name: "Выбрать второй адрес на карте",
            })
        ).toBeVisible();

        await expect(
            page.locator(".cc-destination-quick-actions")
        ).toBeVisible();

        for (const key of [
            "vehicleType",
            "estimatedWeightKg",
            "cargoWeight",
            "weightKg",
            "weight_kg",
        ]) {
            await expect(
                page.locator(`#dynamic-field-${key}`)
            ).toHaveCount(0);
        }

        const body = page.locator(
            ".cc-order-wizard .cc-sheet__body"
        );

        await expect.poll(
            () => body.evaluate(
                el => el.scrollWidth - el.clientWidth
            ),
            {
                timeout: 5000,
                message: "Mobile layout must not overflow",
            }
        ).toBeLessThanOrEqual(2);

        await expect(
            page.locator(".cc-order-wizard .cc-sheet__footer")
        ).toBeVisible();
    });


    test.describe("Mobile browser keyboard regression", () => {
        test.use({
            viewport: { width: 390, height: 844 },
            screen: { width: 390, height: 844 },
        });

        test("keeps focused field visible and restores layout", async (
            { page },
            testInfo
        ) => {
            const mobile = [
                "ios-webkit",
                "android-chromium",
            ].includes(testInfo.project.name);


            await openDelivery(page);

            const field = page.locator(
                "textarea#dynamic-field-cargoType"
            );

            const wizard = page.locator(
                ".cc-order-wizard"
            );

            const footer = wizard.locator(
                ".cc-sheet__footer"
            );

            await expect(field).toBeVisible();
            await expect(footer).toBeVisible();

            await field.focus();
            await expect(field).toBeFocused();

            const dimensions = await page.evaluate(() => {
                const viewport = window.visualViewport;

                const initialHeight = viewport.height;
                const keyboardHeight = initialHeight - 330;

                Object.defineProperty(viewport, "height", {
                    configurable: true,
                    get: () => keyboardHeight,
                });

                viewport.dispatchEvent(new Event("resize"));

                return { initialHeight, keyboardHeight };
            });

            if (mobile) {
                await expect(wizard).toHaveClass(
                    /cc-web-keyboard-open/
                );

                await expect(footer).toBeHidden();

                await expect.poll(
                    () => field.evaluate((element) => {
                        const rect = element.getBoundingClientRect();
                        const body = element.closest(".cc-sheet__body");
                        const bounds = body.getBoundingClientRect();

                        return (
                            rect.top >= Math.max(0, bounds.top) - 2 &&
                            rect.bottom <= Math.min(
                                bounds.bottom,
                                window.visualViewport.height
                            ) + 2
                        );
                    })
                ).toBe(true);
            } else {
                await expect(wizard).not.toHaveClass(
                    /cc-web-keyboard-open/
                );

                await expect(footer).toBeVisible();
            }

            await field.fill("Цемент и кирпич");

            await expect(field).toHaveValue("Цемент и кирпич");

            await page.evaluate(({ initialHeight }) => {
                const viewport = window.visualViewport;

                Object.defineProperty(viewport, "height", {
                    configurable: true,
                    get: () => initialHeight,
                });

                viewport.dispatchEvent(new Event("resize"));
            }, dimensions);

            await expect(wizard).not.toHaveClass(
                /cc-web-keyboard-open/
            );

            await expect(footer).toBeVisible();

            await expect(field).toHaveValue("Цемент и кирпич");

            await field.blur();
        });
    });

    test("cargo description grows and shrinks automatically", async ({ page }) => {
        await openDelivery(page);

        const field = page.locator(
            "textarea#dynamic-field-cargoType"
        );

        await expect(field).toBeVisible();

        const height = () => field.evaluate(
            el => el.getBoundingClientRect().height
        );

        const initialHeight = await height();

        await field.fill(
            "Цемент, кирпич, доски и листы ОСБ. ".repeat(10)
        );

        await expect.poll(height)
            .toBeGreaterThan(initialHeight);

        const contentOverflow = await field.evaluate(
            el => el.scrollHeight - el.clientHeight
        );

        expect(contentOverflow).toBeLessThanOrEqual(2);

        await field.fill("Цемент");

        await expect.poll(height)
            .toBeLessThanOrEqual(initialHeight + 2);

        await expect(field).toHaveAttribute("maxlength", "500");
    });

    test("profile address changes only destination", async ({ page }) => {
        await openDelivery(page);

        const pickup = page.locator(".miniCardBtn .miniSub");
        const originalPickup = await pickup.innerText();

        const actions = page.locator(
            ".cc-destination-quick-actions"
        );

        await actions.getByRole("button", {
            name: "Из профиля",
            exact: true,
        }).click();

        await expect(
            page.locator("#dynamic-address-destinationAddress")
        ).toHaveValue(/Пушкина/);

        await expect(
            page.locator(".dynamicAddressConfirmed")
        ).toBeVisible();

        await expect(pickup).toHaveText(originalPickup);
    });


    test("publication preserves independent pickup and destination coordinates", async ({ page }) => {
        await page.addInitScript(() => {
            Object.defineProperty(navigator, "geolocation", {
                configurable: true,
                value: {
                    getCurrentPosition(success) {
                        success({
                            coords: {
                                latitude: 44.9700,
                                longitude: 34.1300,
                                accuracy: 10,
                            },
                        });
                    },
                },
            });
        });

        await openDelivery(page);

        await page.route(
            "https://geocode-maps.yandex.ru/1.x/**",
            route => route.fulfill({
                status: 200,
                json: {
                    response: {
                        GeoObjectCollection: {
                            featureMember: [{
                                GeoObject: {
                                    name: "Симферополь, улица Киевская, 10",
                                    Point: {
                                        pos: "34.1300 44.9700",
                                    },
                                },
                            }],
                        },
                    },
                },
            })
        );

        await page.locator(".cc-destination-quick-actions")
            .getByRole("button", {
                name: "GPS",
                exact: true,
            })
            .click();

        await expect(
            page.locator("#dynamic-address-destinationAddress")
        ).toHaveValue(/Киевская/);

        await page.locator("#dynamic-field-cargoType")
            .fill("Цемент, кирпич и доски");

        await goToOrderStep(page, 3);

        await page.locator("#order-proposed-sum")
            .fill("2000");

        let createRequest = null;

        await page.route(
            "**/api/orders/",
            async route => {
                createRequest = route.request();

                await route.fulfill({
                    status: 200,
                    json: {
                        success: true,
                        id: 777,
                    },
                });
            }
        );

        page.on("dialog", dialog => dialog.accept());

        await clickCreateOrderButton(page);

        await expect.poll(
            () => createRequest
        ).not.toBeNull();

        expect(
            readMultipartText(createRequest, "coordinates")
        ).toBe("44.9521,34.1024");

        const details = readMultipartJson(
            createRequest,
            "serviceDetails"
        );

        expect(details.destinationAddress)
            .toContain("Киевская");

        expect(details.destinationCoordinates)
            .toEqual({
                lat: 44.97,
                lng: 34.13,
            });

        expect(details.cargoType)
            .toBe("Цемент, кирпич и доски");

        for (const key of [
            "vehicleType",
            "estimatedWeightKg",
            "cargoWeight",
            "weightKg",
            "weight_kg",
        ]) {
            expect(details).not.toHaveProperty(key);
        }
    });

    test("GPS changes only destination", async ({ page }) => {
        await page.addInitScript(() => {
            Object.defineProperty(navigator, "geolocation", {
                configurable: true,
                value: {
                    getCurrentPosition(success) {
                        success({
                            coords: {
                                latitude: 44.9700,
                                longitude: 34.1300,
                                accuracy: 10,
                            },
                        });
                    },
                },
            });
        });

        await openDelivery(page);

        const pickup = page.locator(".miniCardBtn .miniSub");
        const originalPickup = await pickup.innerText();

        await page.route(
            "https://geocode-maps.yandex.ru/1.x/**",
            route => route.fulfill({
                status: 200,
                json: {
                    response: {
                        GeoObjectCollection: {
                            featureMember: [{
                                GeoObject: {
                                    name: "Симферополь, улица Киевская, 10",
                                    Point: {
                                        pos: "34.1300 44.9700",
                                    },
                                },
                            }],
                        },
                    },
                },
            })
        );

        await page.locator(".cc-destination-quick-actions")
            .getByRole("button", {
                name: "GPS",
                exact: true,
            })
            .click();

        await expect(
            page.locator("#dynamic-address-destinationAddress")
        ).toHaveValue(/Киевская/);

        await expect(
            page.locator(".dynamicAddressConfirmed")
        ).toBeVisible();

        await expect(pickup).toHaveText(originalPickup);
    });
});
