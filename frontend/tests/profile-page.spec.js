import {
    mockUnifiedPaymentMethods,
    unifiedPaymentDialog,
    confirmUnifiedPayment,
} from "./helpers/unifiedPaymentMocks";

import { test, expect } from "./fixtures/safeTest";

import {
    createMockJwt,
    mockAnonymousRefresh,
} from "./utils/mockAuthSession";

import { mockOrderAssets } from "./utils/mockOrderAssets";

const FRONT_URL = "http://localhost:3100";

const profile = {
    id: 123,
    username: "testuser",
    rating: 4.2,
    role: "customer",
    userStatus: "verified",
    subscriptionType: "basic",
    subscriptionExpiresAt: null,
    yookassaPaymentMethodId: null,
    tbankCardBound: true,
    tbankCardMask: "МИР •••• 1234",
    autoCommissionProvider: "none",
    cardType: "VISA",
    cardLastFour: "1234",
    avatar: "/uploads/avatars/avatar_123.jpg",
    documentPhotos: [
        "/uploads/documents/passport_1.jpg",
        "/uploads/documents/passport_2.pdf",
    ],
    preferredCategoryIds: [1, 12],
    locationLat: 44.9521,
    locationLng: 34.1024,
    locationAddress: "Симферополь, улица Пушкина, 1",
    locationSource: "manual",
};

const profileWithoutCard = {
    ...profile,
    tbankCardBound: false,
    tbankCardMask: null,
    autoCommissionProvider: "none",
    yookassaPaymentMethodId: null,
    cardType: null,
    cardLastFour: null,
};

const profileWithoutDocs = {
    ...profile,
    documentPhotos: [],
};

const categories = [
    { id: 1, name: "Грузы" },
    { id: 2, name: "Ремонт" },
    { id: 12, name: "Такси" },
    { id: 13, name: "Курьер" },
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

async function setFakeAuth(page, user = profile) {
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

async function setupProfileMocks(page, options = {}) {
    const {
        profileBody = profile,
        profileStatus = 200,
        debt = 0,
        categoriesBody = categories,
        saveCategoriesBody = { preferredCategoryIds: [1, 2] },
        uploadAvatarBody = { avatar: "/uploads/avatars/new_avatar.jpg" },
        uploadDocumentsBody = { success: true },
        saveLocationBody = null,
        bindCardBody = {
            success: true,
            confirmationUrl: "https://payment.example.test/bind-card",
        },
        unbindCardBody = {
            success: true,
        },
        premiumBody = {
            success: true,
            confirmationUrl: "https://payment.example.test/premium",
        },
        debtBody = {
            success: true,
            confirmationUrl: "https://payment.example.test/debt",
        },
        identityBody = {
            success: true,
            verification: null,
        },
        benefitsBody = {
            success: true,
            benefits: [],
        },
    } = options;

    await mockUnifiedPaymentMethods(page);

    await page.route(
        "**/api/payments/debt/intent/active",
        async route => {
            expect(route.request().method()).toBe("GET");

            await route.fulfill({
                json: {
                    success: true,
                    intent: null,
                },
            });
        }
    );

    await page.route(
        "**/api/tbank-payments/debt/intent/create",
        async route => {
            expect(route.request().method()).toBe("POST");

            const body = route.request().postDataJSON();

            expect(body.paymentMode).toBe("redirect");
            expect(body.expectedAmountKopecks).toBe(debt);

            await route.fulfill({
                json: {
                    ...debtBody,
                    intentId: 9001,
                    provider: "tbank",
                    paymentMode: "redirect",
                    paymentStatus: "pending",
                    paymentProcessing: true,
                    paid: false,
                },
            });
        }
    );

    await mockOrderAssets(page);
    await mockAnonymousRefresh(page);

// Аватары подменяем настоящим локальным PNG.
// Реальный сервер изображений не вызывается.
    const mockAvatar = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=",
        "base64"
    );

    for (const filename of [
        "avatar_123.jpg",
        "new_avatar.jpg",
    ]) {
        await page.route(
            `**/uploads/avatars/${filename}`,
            async (route) => {
                if (route.request().method() !== "GET") {
                    await route.fallback();
                    return;
                }

                await route.fulfill({
                    status: 200,
                    contentType: "image/png",
                    body: mockAvatar,
                });
            }
        );
    }

// Актуальная верификация личности.
    await page.route("**/api/identity/me", async (route) => {
        if (route.request().method() !== "GET") {
            await route.fallback();
            return;
        }

        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify(identityBody),
        });
    });

    await page.route(
        "**/api/account-deletion/status",
        async (route) => {
            await route.fulfill({
                status: 200,

                json: {
                    success: true,
                    request: null,
                },
            });
        }
    );

    await page.route(
        "**/api/account-deletion/request",
        async (route) => {
            await route.fulfill({
                status: 201,

                json: {
                    success: true,
                    requested: true,
                    alreadyRequested: false,
                },
            });
        }
    );

    await page.route(
        "**/api/legal/consents/*",
        async (route) => {
            const url = new URL(
                route.request().url()
            );

            const code =
                url.pathname.split("/").pop();

            await route.fulfill({
                status: 200,

                json: {
                    success: true,

                    document: {
                        code,

                        version: "2026-11-25",

                        sha256: "a".repeat(64),

                        text:
                            "Тестовое согласие на обработку персональных данных.",
                    },
                },
            });
        }
    );

// Актуальные социальные льготы.
    await page.route("**/api/benefits/me", async (route) => {
        if (route.request().method() !== "GET") {
            await route.fallback();
            return;
        }

        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify(benefitsBody),
        });
    });

// Загрузка данных на страницах, куда ведут кнопки профиля.
    const linkedPageResponses = [
        ["**/api/support/messages", []],
        ["**/api/auth/user/123", profile],
        ["**/api/auth/reviews/user/123", { reviews: [] }],
        ["**/api/auth/reviews/my", { reviews: [] }],
        ["**/api/orders/completed/123", []],
        ["**/api/express/express-orders/me*", { orders: [] }],
    ];

    for (const [pattern, body] of linkedPageResponses) {
        await page.route(pattern, async (route) => {
            if (route.request().method() !== "GET") {
                await route.fallback();
                return;
            }

            await route.fulfill({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify(body),
            });
        });
    }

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
        "**/api/payment-cards/tbank/cards",
        async route => {
            expect(route.request().method()).toBe("GET");

            await route.fulfill({
                json: {
                    success: true,
                    cards: profileBody.tbankCardBound
                        ? [{
                            id: "1",
                            mask: "•••• 1234",
                            selected:
                                profileBody.autoCommissionProvider === "tbank",
                        }]
                        : [],
                },
            });
        }
    );

    await page.route("**/api/auth/profile", async (route) => {
        await route.fulfill({
            status: profileStatus,
            contentType: "application/json",
            body: JSON.stringify({ ...profileBody, debt }),
        });
    });

    await page.route(
        "**/api/orders/active-orders",
        async (route) => {
            expect(route.request().method()).toBe("GET");

            await route.fulfill({
                status: 200,
                json: {
                    orders: [],
                    notifications: [],
                },
            });
        }
    );

    await page.route("**/api/orders/me/status", async (route) => {
        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
                debt,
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

    await page.route("**/api/auth/categories/me", async (route) => {
        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify(saveCategoriesBody),
        });
    });

    await page.route("**/api/auth/upload-avatar", async (route) => {
        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify(uploadAvatarBody),
        });
    });

    await page.route("**/api/auth/upload-documents", async (route) => {
        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify(uploadDocumentsBody),
        });
    });

    await page.route("**/api/auth/location/me", async (route) => {
        const body = route.request().postDataJSON();

        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify(
                saveLocationBody || {
                    location: {
                        locationAddress: body.address,
                        locationLat: body.lat,
                        locationLng: body.lng,
                        locationSource: body.source,
                    },
                }
            ),
        });
    });

    await page.route("**/api/payments/card/bind/create", async (route) => {
        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify(bindCardBody),
        });
    });

    await page.route("**/api/payment-cards/tbank/unbind", async (route) => {
        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify(unbindCardBody),
        });
    });

    await page.route(
        "**/api/payments/premium/intent/active**",
        async route => {
            await route.fulfill({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify({
                    success: true,
                    intent: null,
                }),
            });
        }
    );

    await page.route("**/api/payments/premium/create", async (route) => {
        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify(premiumBody),
        });
    });

    await page.route("**/api/tbank-payments/premium/create", async (route) => {
        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify(premiumBody),
        });
    });

    await page.route("**/api/payments/debt/create", async (route) => {
        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify(debtBody),
        });
    });

    await page.route("**/api/tbank-payments/debt/create", async (route) => {
        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify(debtBody),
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

async function openProfilePage(page, options = {}) {
    await setFakeAuth(page, options.profileBody || profile);
    await setupProfileMocks(page, options);

    const query = options.query || "platform=web";

    await page.goto(`${FRONT_URL}/profile?${query}`, {

        waitUntil: "domcontentloaded",

        timeout: 30000,

    });

    if (options.waitForPage === false) return;

    if (page.url().includes("/login")) {
        await page.screenshot({
            path: "profile-redirected-to-login.png",
            fullPage: true,
        });

        throw new Error("ProfilePage редиректит на /login. Fake JWT не применился.");
    }

    await expectProfileLoaded(page);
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

async function openProfileSheet(
    page,
    rowName,
    dialogName
) {
    await page.getByRole("button", {
        name: rowName,
    }).click();

    const dialog = page.getByRole("dialog", {
        name: dialogName,
        exact: true,
    });

    await expect(dialog).toBeVisible();

    return dialog;
}

async function openIdentitySheet(page) {
    return openProfileSheet(
        page,
        /^Подтверждение личности/,
        "Подтверждение личности"
    );
}

async function openBenefitsSheet(page) {
    return openProfileSheet(
        page,
        /^Социальные льготы/,
        "Социальные льготы"
    );
}

async function expectProfileLoaded(page) {
    const profilePage = page.locator(".profile-page");

    await expect(profilePage).toBeVisible();

    await expect(
        profilePage.locator(".profile-shell")
    ).toBeVisible();

    const account = profilePage.locator(
        ".cc-profile-account"
    );

    await expect(account).toBeVisible();

    await expect(
        account.locator(".cc-profile-account__info h2")
    ).toHaveText(/\S+/);
}

test.describe("ProfilePage", () => {
    test.beforeEach(async ({ page }) => {
        await openProfilePage(page);
    });

    test(
        "отображает страницу профиля",
        async ({ page }) => {
            await expectProfileLoaded(page);

            await expect(
                page.getByRole("heading", {
                    name: "Профиль",
                    exact: true,
                })
            ).toHaveCount(0);

            await expect(
                page.locator(".profile-page")
            ).toBeVisible();

            const account = page.locator(
                ".cc-profile-account"
            );

            await expect(
                account.getByRole("heading", {
                    name: "testuser",
                    exact: true,
                })
            ).toBeVisible();

            await expect(account)
                .toContainText("ID: 123");

            await expect(account)
                .toContainText("Рейтинг: 4.2");
        }
    );

    test(
        "пользователь может зарегистрировать запрос удаления аккаунта",
        async ({ page }) => {
            let submittedBody = null;
            let submittedCalls = 0;

            await page.route(
                "**/api/account-deletion/request",
                async (route) => {
                    submittedCalls += 1;

                    submittedBody =
                        route.request()
                            .postDataJSON();

                    await route.fulfill({
                        status: 200,

                        json: {
                            success: true,
                            requested: true,
                        },
                    });
                }
            );

            const dialog = await openProfileSheet(
                page,
                "Удалить аккаунт",
                "Удаление аккаунта"
            );

            const password = dialog.getByLabel(
                "Пароль аккаунта",
                {
                    exact: true,
                }
            );

            const checkbox = dialog.getByRole(
                "checkbox",
                {
                    name: "Я подтверждаю запрос на удаление аккаунта.",
                }
            );

            const submit = dialog.getByRole(
                "button",
                {
                    name: "Подтвердить удаление",
                    exact: true,
                }
            );

            await expect(submit)
                .toBeDisabled();

            await password.fill(
                "test-password"
            );

            await expect(submit)
                .toBeDisabled();

            await checkbox.check();

            await expect(submit)
                .toBeEnabled();

            await submit.click();

            await expect.poll(
                () => submittedCalls
            ).toBe(1);

            expect(submittedBody).toEqual({
                password: "test-password",
                confirmed: true,
            });

            await expect(dialog)
                .not.toBeVisible();

            await expect(
                page.getByText(
                    "Запрос на удаление зарегистрирован",
                    {
                        exact: true,
                    }
                )
            ).toBeVisible();

            await expect(
                page.getByRole("button", {
                    name: "Удалить аккаунт",
                    exact: true,
                })
            ).toHaveCount(0);
        }
    );

    test(
        "отмена удаления аккаунта очищает пароль и согласие",
        async ({ page }) => {
            let submittedCalls = 0;

            await page.route(
                "**/api/account-deletion/request",
                async (route) => {
                    submittedCalls += 1;

                    await route.fulfill({
                        json: {
                            success: true,
                            requested: true,
                        },
                    });
                }
            );

            let dialog = await openProfileSheet(
                page,
                "Удалить аккаунт",
                "Удаление аккаунта"
            );

            await dialog.getByLabel(
                "Пароль аккаунта",
                {
                    exact: true,
                }
            ).fill("test-password");

            await dialog.getByRole("checkbox", {
                name: /Я подтверждаю запрос/,
            }).check();

            await dialog.getByRole("button", {
                name: "Отмена",
                exact: true,
            }).click();

            await expect(dialog)
                .not.toBeVisible();

            expect(submittedCalls).toBe(0);

            dialog = await openProfileSheet(
                page,
                "Удалить аккаунт",
                "Удаление аккаунта"
            );

            await expect(
                dialog.getByLabel(
                    "Пароль аккаунта",
                    {
                        exact: true,
                    }
                )
            ).toHaveValue("");

            await expect(
                dialog.getByRole("checkbox", {
                    name: /Я подтверждаю запрос/,
                })
            ).not.toBeChecked();

            await expect(
                dialog.getByRole("button", {
                    name: "Подтвердить удаление",
                    exact: true,
                })
            ).toBeDisabled();
        }
    );

    test(
        "не позволяет отправить запрос удаления без проверки статуса",
        async ({ page }) => {
            await page.route(
                "**/api/account-deletion/status",
                async (route) => {
                    await route.fulfill({
                        status: 503,

                        json: {
                            message: "Сервис недоступен",
                        },
                    });
                }
            );

            await page.reload({
                waitUntil: "domcontentloaded",
            });

            await expectProfileLoaded(page);

            const dialog = await openProfileSheet(
                page,
                "Удалить аккаунт",
                "Удаление аккаунта"
            );

            await expect(
                dialog.getByRole("alert")
            ).toContainText(
                "Не удалось проверить статус удаления"
            );

            await expect(
                dialog.getByRole("button", {
                    name: "Подтвердить удаление",
                    exact: true,
                })
            ).toHaveCount(0);

            await expect(
                dialog.getByRole("button", {
                    name: "Повторить проверку",
                    exact: true,
                })
            ).toBeVisible();
        }
    );

    test("ставит web-класс при platform=web", async ({ page }) => {
        await openProfilePage(page, {
            query: "platform=web",
        });

        await expect(page.locator(".profile-page")).toHaveClass(/profile-page--web/);
    });

    test("ставит ios-класс и safe-area классы при platform=ios", async ({ page }) => {
        await openProfilePage(page, {
            query: "platform=ios",
        });

        await expect(page.locator(".profile-page")).toHaveClass(/profile-page--ios/);
        await expect(page.locator(".profile-page")).toHaveClass(/ios-safe-top/);
        await expect(page.locator(".profile-page")).toHaveClass(/ios-safe-bottom/);
    });

    test("ставит android-класс при platform=android", async ({ page }) => {
        await openProfilePage(page, {
            query: "platform=android",
        });

        await expect(page.locator(".profile-page")).toHaveClass(/profile-page--android/);
    });

    test(
        "показывает данные пользователя и аватар",
        async ({ page }) => {
            const account = page.locator(
                ".cc-profile-account"
            );

            await expect(account).toBeVisible();

            await expect(
                account.getByRole("heading", {
                    name: "testuser",
                    exact: true,
                })
            ).toBeVisible();

            await expect(account)
                .toContainText("ID: 123");

            await expect(account)
                .toContainText("Рейтинг: 4.2");

            const avatar = account.getByRole("img", {
                name: "Аватар",
                exact: true,
            });

            await expect(avatar).toBeVisible();

            await expect(avatar).toHaveAttribute(
                "src",
                /avatar_123\.jpg$/
            );
        }
    );

    test("если аватара нет, показывает placeholder с первой буквой", async ({ page }) => {
        await openProfilePage(page, {
            profileBody: {
                ...profile,
                avatar: null,
            },
        });

        await expect(page.locator(
            ".cc-profile-account__avatar > span"
        )).toHaveText("T");
    });

    test("открывает поддержку внутри профиля", async ({ page }) => {
        await page.getByRole("button", {
            name: /Поддержка/i,
        }).click();

        const dialog = page.getByRole("dialog", {
            name: "Поддержка CargoCamp",
            exact: true,
        });

        await expect(dialog).toBeVisible();

        await expect(page).toHaveURL(/\/profile/);

        await dialog.getByRole("button", {
            name: "Закрыть",
            exact: true,
        }).click();

        await expect(dialog).not.toBeVisible();

        await expect(page).toHaveURL(/\/profile/);
    });

    test(
        "открывает предложение улучшений в шторке",
        async ({ page }) => {
            const dialog = await openProfileSheet(
                page,
                /^Предложить идею/,
                "Предложить улучшение"
            );

            await expect(dialog)
                .toContainText(
                    "Бонус за полезную идею"
                );

            await expect(
                dialog.getByRole("textbox", {
                    name: "Ваше предложение",
                    exact: true,
                })
            ).toBeVisible();

            await expect(
                dialog.getByRole("button", {
                    name: "Отправить идею",
                    exact: true,
                })
            ).toBeDisabled();
        }
    );

    test(
        "отправляет предложение в чат поддержки",
        async ({ page }) => {
            let submittedBody = null;
            let submittedCalls = 0;

            await page.route(
                "**/api/support/messages",
                async (route) => {
                    if (
                        route.request().method() !== "POST"
                    ) {
                        await route.fallback();
                        return;
                    }

                    submittedCalls += 1;

                    submittedBody =
                        route.request()
                            .postDataJSON();

                    await route.fulfill({
                        status: 200,

                        json: {
                            success: true,
                        },
                    });
                }
            );

            const dialog = await openProfileSheet(
                page,
                /^Предложить идею/,
                "Предложить улучшение"
            );

            const input = dialog.getByRole(
                "textbox",
                {
                    name: "Ваше предложение",
                    exact: true,
                }
            );

            const submit = dialog.getByRole(
                "button",
                {
                    name: "Отправить идею",
                    exact: true,
                }
            );

            await input.fill("Тест");

            await expect(submit)
                .toBeDisabled();

            await input.fill(
                "Добавьте фильтрацию заказов по времени."
            );

            await expect(submit)
                .toBeEnabled();

            await submit.click();

            await expect.poll(
                () => submittedCalls
            ).toBe(1);

            expect(submittedBody.text).toContain(
                "ПРЕДЛОЖЕНИЕ ПО РАЗВИТИЮ CARGOCAMP"
            );

            expect(submittedBody.text).toContain(
                "Добавьте фильтрацию заказов по времени."
            );

            expect(submittedBody.text).toContain(
                "Платформа: Web"
            );

            expect(submittedBody.text).toContain(
                "Пользователь: testuser"
            );

            expect(submittedBody.text).toContain(
                "ID пользователя: 123"
            );

            await expect(dialog)
                .not.toBeVisible();
        }
    );

    test(
        "при ошибке отправки сохраняет введённое предложение",
        async ({ page }) => {
            await page.route(
                "**/api/support/messages",
                async (route) => {
                    await route.fulfill({
                        status: 503,

                        json: {
                            message:
                                "Поддержка временно недоступна",
                        },
                    });
                }
            );

            const dialog = await openProfileSheet(
                page,
                /^Предложить идею/,
                "Предложить улучшение"
            );

            const input = dialog.getByRole(
                "textbox",
                {
                    name: "Ваше предложение",
                    exact: true,
                }
            );

            const suggestion =
                "Добавьте фильтрацию заказов по времени.";

            await input.fill(suggestion);

            await dialog.getByRole("button", {
                name: "Отправить идею",
                exact: true,
            }).click();

            await expect(
                page.getByText(
                    "Поддержка временно недоступна",
                    {
                        exact: true,
                    }
                )
            ).toBeVisible();

            await expect(dialog)
                .toBeVisible();

            await expect(input)
                .toHaveValue(suggestion);

            await expect(
                dialog.getByRole("button", {
                    name: "Отправить идею",
                    exact: true,
                })
            ).toBeEnabled();
        }
    );

    test(
        "закрытие предложения очищает черновик",
        async ({ page }) => {
            let dialog = await openProfileSheet(
                page,
                /^Предложить идею/,
                "Предложить улучшение"
            );

            await dialog.getByRole("textbox", {
                name: "Ваше предложение",
                exact: true,
            }).fill(
                "Тестовое предложение CargoCamp."
            );

            await dialog.getByRole("button", {
                name: "Отмена",
                exact: true,
            }).click();

            await expect(dialog)
                .not.toBeVisible();

            dialog = await openProfileSheet(
                page,
                /^Предложить идею/,
                "Предложить улучшение"
            );

            await expect(
                dialog.getByRole("textbox", {
                    name: "Ваше предложение",
                    exact: true,
                })
            ).toHaveValue("");
        }
    );


    test(
        "управляет несколькими сохранёнными картами",
        async ({ page }) => {
            let cards = [
                {
                    id: "1",
                    mask: "•••• 1234",
                    selected: true,
                },
                {
                    id: "2",
                    mask: "•••• 9876",
                    selected: false,
                },
            ];

            const selectionRequests = [];
            const removalRequests = [];

            await page.route(
                "**/api/payment-cards/tbank/cards",
                async route => {
                    await route.fulfill({
                        json: {
                            success: true,
                            cards,
                        },
                    });
                }
            );

            await page.route(
                "**/api/payment-cards/auto-provider",
                async route => {
                    const body =
                        route.request().postDataJSON();

                    selectionRequests.push(body);

                    cards = cards.map(card => ({
                        ...card,
                        selected:
                            body.provider === "tbank" &&
                            card.id === body.paymentMethodId,
                    }));

                    await route.fulfill({
                        json: {
                            success: true,
                            cards,
                        },
                    });
                }
            );

            await page.route(
                "**/api/payment-cards/tbank/unbind",
                async route => {
                    const body =
                        route.request().postDataJSON();

                    removalRequests.push(body);

                    cards = cards.filter(card =>
                        card.id !== body.paymentMethodId
                    );

                    await route.fulfill({
                        json: { success: true },
                    });
                }
            );

            const dialog = await openProfileSheet(
                page,
                /^Привязанные карты/,
                "Привязанные карты"
            );

            const first = dialog.getByRole("button", {
                name: "•••• 1234",
                exact: true,
            });

            const second = dialog.getByRole("button", {
                name: "•••• 9876",
                exact: true,
            });

            await expect(first)
                .toHaveAttribute("aria-pressed", "true");

            await expect(second)
                .toHaveAttribute("aria-pressed", "false");

            await second.click();

            await expect(second)
                .toHaveAttribute("aria-pressed", "true");

            await expect(first)
                .toHaveAttribute("aria-pressed", "false");

            expect(selectionRequests[0]).toEqual({
                provider: "tbank",
                paymentMethodId: "2",
            });

            await second.click();

            await expect(second)
                .toHaveAttribute("aria-pressed", "false");

            expect(selectionRequests[1]).toEqual({
                provider: "none",
                paymentMethodId: null,
            });

            await dialog.getByRole("button", {
                name: "Удалить карту •••• 1234",
                exact: true,
            }).click();

            await page.getByRole("dialog", {
                name: "Отвязать карту",
                exact: true,
            }).getByRole("button", {
                name: "Отвязать карту",
                exact: true,
            }).click();

            await expect(first).toHaveCount(0);
            await expect(second).toBeVisible();

            expect(removalRequests).toEqual([
                { paymentMethodId: "1" },
            ]);

            await expect(dialog.getByRole("button", {
                name: "Привязать карту",
                exact: true,
            })).toBeEnabled();
        }
    );

    test(
        "показывает привязанную карту",
        async ({ page }) => {
            const dialog = await openProfileSheet(
                page,
                /^Привязанные карты/,
                "Привязанные карты"
            );


            await expect(dialog)
                .toContainText("•••• 1234");

            await expect(
                dialog.getByRole("button", {
                    name: "Удалить карту •••• 1234",
                    exact: true,
                })
            ).toBeVisible();
        }
    );

    test(
        "показывает отсутствие сохранённых карт",
        async ({ page }) => {
            await openProfilePage(page, {
                profileBody: profileWithoutCard,
            });

            const dialog = await openProfileSheet(
                page,
                /^Привязанные карты/,
                "Привязанные карты"
            );

            await expect(dialog.locator(".cc-profile-saved-card")).toHaveCount(0);

            await expect(
                dialog.getByRole("button", {
                    name: "Привязать карту", exact: true,
                })
            ).toBeVisible();
        }
    );

    test(
        "отменяет отвязку без запроса к серверу",
        async ({ page }) => {
            let unbindCalls = 0;

            await page.route(
                "**/api/payment-cards/tbank/unbind",
                async (route) => {
                    unbindCalls += 1;

                    await route.fulfill({
                        json: { success: true },
                    });
                }
            );

            const dialog = await openProfileSheet(
                page,
                /^Привязанные карты/,
                "Привязанные карты"
            );

            await dialog.getByRole("button", {
                name: "Удалить карту •••• 1234",
                exact: true,
            }).click();

            const confirmation = page.getByRole(
                "dialog",
                {
                    name: "Отвязать карту",
                    exact: true,
                }
            );

            await expect(confirmation)
                .toContainText("•••• 1234");

            await confirmation.getByRole("button", {
                name: "Отмена",
                exact: true,
            }).click();

            await expect(
                page.getByRole("dialog", {
                    name: "Привязанные карты",
                    exact: true,
                })
            ).toBeVisible();

            expect(unbindCalls).toBe(0);
        }
    );

    test(
        "отвязывает карту и обновляет профиль",
        async ({ page }) => {
            let unbindCalls = 0;

            await page.route(
                "**/api/payment-cards/tbank/cards",
                async route => {
                    await route.fulfill({
                        json: {
                            success: true,
                            cards: unbindCalls > 0
                                ? []
                                : [{
                                    id: "1",
                                    mask: "•••• 1234",
                                    selected: false,
                                }],
                        },
                    });
                }
            );


            await page.route(
                "**/api/auth/profile",
                async (route) => {
                    await route.fulfill({
                        json:
                            unbindCalls > 0
                                ? profileWithoutCard
                                : profile,
                    });
                }
            );

            await page.route(
                "**/api/payment-cards/tbank/unbind",
                async (route) => {
                    unbindCalls += 1;

                    await route.fulfill({
                        json: { success: true },
                    });
                }
            );

            const dialog = await openProfileSheet(
                page,
                /^Привязанные карты/,
                "Привязанные карты"
            );

            await dialog.getByRole("button", {
                name: "Удалить карту •••• 1234",
                exact: true,
            }).click();

            await page.getByRole("dialog", {
                name: "Отвязать карту",
                exact: true,
            }).getByRole("button", {
                name: "Отвязать карту",
                exact: true,
            }).click();

            await expect.poll(
                () => unbindCalls
            ).toBe(1);

            const updatedDialog = page.getByRole(
                "dialog",
                {
                    name: "Привязанные карты",
                    exact: true,
                }
            );

            await expect(updatedDialog.locator(".cc-profile-saved-card")).toHaveCount(0);
        }
    );

    test(
        "показывает задолженность и кнопку оплаты",
        async ({ page }) => {
            await openProfilePage(page, {
                debt: 25000,
            });

            const dialog = await openProfileSheet(
                page,
                /^Задолженность/,
                "Оплата задолженности"
            );

            await expect(dialog)
                .toContainText(/250(?:[.,]00)?\s*₽/);

            await expect(
                dialog.getByRole("button", {
                    name: "Оплатить",
                    exact: true,
                })
            ).toBeVisible();
        }
    );

    test(
        "открывает шторку при нулевой задолженности",
        async ({ page }) => {
            const dialog = await openProfileSheet(
                page,
                /^Задолженность/,
                "Оплата задолженности"
            );

            await expect(dialog)
                .toContainText("Задолженности нет");

            await expect(
                dialog.getByRole("button", {
                    name: "Оплатить",
                })
            ).toHaveCount(0);

            await dialog.getByRole("button", {
                name: "Понятно",
            }).click();

            await expect(dialog)
                .not.toBeVisible();
        }
    );

    test("создаёт оплату задолженности и переходит на оплату", async ({ page }) => {
        await openProfilePage(page, {
            debt: 25000,
        });

        const paymentNavigation = await mockPaymentNavigation(page);

        const paymentsCard = await openProfileSheet(
            page,
            /^Задолженность/,
            "Оплата задолженности"
        );

        await paymentsCard
            .getByRole("button", { name: "Оплатить" })
            .click();

        await expect
            .poll(() => paymentNavigation.getOpenedUrl(), {
                timeout: 10000,
            })
            .toBe("https://payment.example.test/debt");

        await expect(page).toHaveURL(
            "https://payment.example.test/debt",
            {
                timeout: 10000,
            }
        );
    });

    test(
        "показывает тарифы Premium",
        async ({ page }) => {
            const dialog = await openProfileSheet(
                page,
                /^CargoCamp Premium/,
                "CargoCamp Premium"
            );

            await expect(dialog)
                .toContainText("Обычный аккаунт");

            await expect(
                dialog.getByRole("button", {
                    name: /На 7 дней/,
                })
            ).toContainText("2 500 ₽");

            await expect(
                dialog.getByRole("button", {
                    name: /На 30 дней/,
                })
            ).toContainText("9 000 ₽");
        }
    );

    test(
        "показывает активный Premium",
        async ({ page }) => {
            await openProfilePage(page, {
                profileBody: {
                    ...profile,

                    subscriptionType: "premium",

                    subscriptionExpiresAt:
                        new Date(
                            Date.now() +
                            7 * 86400000
                        ).toISOString(),
                },
            });

            const dialog = await openProfileSheet(
                page,
                /^CargoCamp Premium/,
                "CargoCamp Premium"
            );

            await expect(dialog)
                .toContainText("Премиум активен");
        }
    );


    test(
        "смена карты требует повторного подтверждения оплаты",
        async ({ page }) => {
            let paymentCalls = 0;
            let submittedBody = null;

            let capabilityCalls = 0;

            await page.route(
                "**/api/payment-cards/capabilities",
                async route => {
                    capabilityCalls++;

                    await route.fulfill({
                        json: {
                            success: true,
                            autoPaymentCard: {
                                mask: "•••• 1234",
                                selectionKey:
                                    (capabilityCalls === 1
                                        ? "a"
                                        : "b").repeat(64),
                            },
                        },
                    });
                }
            );

            await page.route(
                "**/api/tbank-payments/premium/create",
                async route => {
                    paymentCalls += 1;

                    submittedBody =
                        route.request().postDataJSON();

                    await route.fulfill({
                        json: {
                            success: true,
                            paid: true,
                            paymentProcessing: false,
                        },
                    });
                }
            );

            const premium = await openProfileSheet(
                page,
                /^CargoCamp Premium/,
                "CargoCamp Premium"
            );

            await premium.getByRole("button", {
                name: /На 7 дней/,
            }).click();

            const dialog = unifiedPaymentDialog(page);

            await expect(dialog)
                .toContainText("•••• 1234");

            await expect(dialog).toContainText(
                "Карта для автоматической оплаты изменилась"
            );

            expect(paymentCalls).toBe(0);

            await dialog.locator(
                ".cc-payment-submit"
            ).click();

            await expect.poll(
                () => submittedBody
            ).toEqual(
                expect.objectContaining({
                    paymentMode: "saved_card",
                    expectedCardSelection:
                        "b".repeat(64),
                })
            );

            expect(paymentCalls).toBe(1);
        }
    );

    test(
        "без выбранной карты выбор тарифа не инициирует списание",
        async ({ page }) => {
            let paymentCalls = 0;

            for (const endpoint of [
                "**/api/payments/premium/create",
                "**/api/tbank-payments/premium/create",
            ]) {
                await page.route(
                    endpoint,
                    async (route) => {
                        paymentCalls += 1;

                        await route.fulfill({
                            json: { success: false },
                        });
                    }
                );
            }

            const dialog = await openProfileSheet(
                page,
                /^CargoCamp Premium/,
                "CargoCamp Premium"
            );

            await dialog.getByRole("button", {
                name: /На 7 дней/,
            }).click();

            const paymentDialog =
                unifiedPaymentDialog(page);

            await expect(paymentDialog)
                .toContainText("2 500 ₽");

            await expect(paymentDialog)
                .toContainText("Оплата через Т-Банк");

            await expect(
                paymentDialog.locator(".cc-payment-submit")
            ).toBeEnabled();

            expect(paymentCalls).toBe(0);
        }
    );

    test(
        "не подменяет Premium 7 дней предыдущей оплатой на 30 дней",
        async ({ page }) => {
            await openProfilePage(page, {
                profileBody: profileWithoutCard,
            });

            const navigation =
                await mockPaymentNavigation(page);

            let createCalls = 0;

            await page.route(
                "**/api/payments/premium/intent/active**",
                async route => {
                    await route.fulfill({
                        json: {
                            success: true,
                            intent: {
                                success: true,
                                provider: "tbank",
                                duration: "30d",
                                paymentMode: "redirect",
                                intentId: 321,
                                paymentId: "9777874527",
                                paid: false,
                                paymentProcessing: true,
                                status: "NEW",
                                confirmationUrl:
                                    "https://payment.example.test/premium-30d",
                            },
                        },
                    });
                }
            );

            await page.route(
                "**/api/tbank-payments/premium/create",
                async route => {
                    createCalls += 1;

                    await route.fulfill({
                        json: {
                            success: false,
                            error: "Unexpected payment",
                        },
                    });
                }
            );

            const dialog = await openProfileSheet(
                page,
                /^CargoCamp Premium/,
                "CargoCamp Premium"
            );

            await dialog.getByRole("button", {
                name: /На 7 дней/,
            }).click();

            await confirmUnifiedPayment(page);

            await expect(
                page.getByText(
                    /Завершите или отмените предыдущую оплату/
                ).first()
            ).toBeVisible();

            expect(createCalls).toBe(0);
            expect(navigation.getOpenedUrl()).toBeNull();
        }
    );

    test(
        "автосписание Premium при отказе предлагает оплатить другим способом",
        async ({ page }) => {
            const bodies = [];

            const navigation =
                await mockPaymentNavigation(page);

            await mockUnifiedPaymentMethods(page, {
                autoPaymentCard: {
                    mask: "•••• 6707",
                },
            });

            await page.route(
                "**/api/tbank-payments/premium/create",
                async route => {
                    const body =
                        route.request().postDataJSON();

                    bodies.push(body);

                    if (body.paymentMode === "saved_card") {
                        await route.fulfill({
                            json: {
                                success: false,
                                provider: "tbank",
                                duration: "7d",
                                intentId: 321,
                                requestKey: body.requestKey,
                                paymentId: "saved-payment",
                                status: "CANCELED",
                                paidBySavedCard: true,
                                paymentProcessing: false,
                                paid: false,
                                cardChargeError:
                                    "Недостаточно средств на выбранной карте",
                            },
                        });

                        return;
                    }

                    await route.fulfill({
                        json: {
                            success: true,
                            provider: "tbank",
                            duration: "7d",
                            confirmationUrl:
                                "https://payment.example.test/premium",
                        },
                    });
                }
            );

            const premium = await openProfileSheet(
                page,
                /^CargoCamp Premium/,
                "CargoCamp Premium"
            );

            await premium.getByRole("button", {
                name: /На 7 дней/,
            }).click();

            const dialog = unifiedPaymentDialog(page);

            await expect(dialog).toContainText(
                "Недостаточно средств на выбранной карте"
            );

            await expect(dialog).toContainText("2 500 ₽");

            expect(bodies).toHaveLength(1);
            expect(bodies[0].paymentMode).toBe("saved_card");
            expect(navigation.getOpenedUrl()).toBeNull();

            await dialog.getByRole("button", {
                name: "Оплатить другим способом",
                exact: true,
            }).click();

            await expect.poll(
                () => navigation.getOpenedUrl()
            ).toBe(
                "https://payment.example.test/premium"
            );

            expect(bodies).toHaveLength(2);
            expect(bodies[1].paymentMode).toBe("redirect");
            expect(bodies[1].duration).toBe("7d");

            expect(bodies[1].requestKey)
                .not.toBe(bodies[0].requestKey);
        }
    );

    for (const plan of [
        { duration: "7d", label: /На 7 дней/ },
        { duration: "30d", label: /На 30 дней/ },
    ]) {
        test(
            `оплачивает Premium ${plan.duration} без привязки через Т-Банк`,
            async ({ page }) => {
                await openProfilePage(page, {
                    profileBody: profileWithoutCard,
                });

                const navigation =
                    await mockPaymentNavigation(page);

                let submittedBody = null;
                let paymentCalls = 0;
                let oldProviderCalls = 0;

                await page.route(
                    "**/api/payments/premium/create",
                    async route => {
                        oldProviderCalls += 1;

                        await route.fulfill({
                            status: 409,
                            json: { success: false },
                        });
                    }
                );

                await page.route(
                    "**/api/tbank-payments/premium/create",
                    async route => {
                        paymentCalls += 1;

                        submittedBody =
                            route.request().postDataJSON();

                        await route.fulfill({
                            json: {
                                success: true,
                                confirmationUrl:
                                    "https://payment.example.test/premium",
                            },
                        });
                    }
                );

                const dialog = await openProfileSheet(
                    page,
                    /^CargoCamp Premium/,
                    "CargoCamp Premium"
                );

                await dialog.getByRole("button", {
                    name: plan.label,
                }).click();

                expect(paymentCalls).toBe(0);

                await confirmUnifiedPayment(page);

                await expect.poll(
                    () => submittedBody
                ).toEqual(
                    expect.objectContaining({
                        duration: plan.duration,
                        paymentMode: "redirect",
                        agreementConfirmed: false,
                        requestKey: expect.stringMatching(
                            /^[a-f0-9-]{36}$/i
                        ),
                    })
                );

                await expect.poll(
                    () => navigation.getOpenedUrl()
                ).toBe(
                    "https://payment.example.test/premium"
                );

                expect(paymentCalls).toBe(1);
                expect(oldProviderCalls).toBe(0);
            }
        );
    }

    test(
        "показывает актуальные секции подтверждений",
        async ({ page }) => {
            const card = page.locator(
                ".profile-verification-card"
            );

            await expect(card).toBeVisible();

            await expect(card).toContainText(
                "Подтверждения и льготы"
            );

            await expect(
                card.getByRole("button", {
                    name: /^Подтверждение личности/,
                })
            ).toBeVisible();

            await expect(
                card.getByRole("button", {
                    name: /^Социальные льготы/,
                })
            ).toBeVisible();

            await expect(
                page.getByRole("button", {
                    name: /^Автомобиль/,
                })
            ).toBeVisible();

            await expect(
                page.getByRole("dialog")
            ).toHaveCount(0);
        }
    );

    test(
        "открывает информацию о подтверждениях",
        async ({ page }) => {
            const dialog = await openProfileSheet(
                page,
                "Подробнее о подтверждениях",
                "О верификации пользователя"
            );

            await expect(dialog).toContainText(
                "Подтверждение личности"
            );

            await expect(dialog).toContainText(
                "Автомобиль для такси"
            );

            await expect(dialog).toContainText(
                "Социальные льготы"
            );

            await dialog.getByRole("button", {
                name: "Понятно",
                exact: true,
            }).click();

            await expect(dialog).not.toBeVisible();
        }
    );

    test(
        "отображает неподтверждённую личность",
        async ({ page }) => {
            await expect(
                page.getByRole("button", {
                    name: /^Подтверждение личности/,
                })
            ).toContainText("Не подтверждена");

            const identity =
                await openIdentitySheet(page);

            await expect(
                identity.locator("select")
            ).toHaveValue("passport_rf");

            await expect(
                identity.locator(".cc-identity-submit")
            ).toBeDisabled();
        }
    );

    test(
        "для подтверждённой личности скрывает повторную подачу",
        async ({ page }) => {
            await openProfilePage(page, {
                identityBody: {
                    success: true,
                    verification: {
                        status: "verified",
                        verifiedAt: "2026-11-01T12:00:00Z",
                    },
                },
            });

            await expect(
                page.getByRole("button", {
                    name: /^Подтверждение личности/,
                })
            ).toContainText("Подтверждена");

            const identity =
                await openIdentitySheet(page);

            await expect(identity).toContainText(
                "Личность подтверждена"
            );

            await expect(
                identity.locator(".cc-identity-form")
            ).toHaveCount(0);
        }
    );

    test(
        "при проверке личности блокирует повторную заявку",
        async ({ page }) => {
            await openProfilePage(page, {
                identityBody: {
                    success: true,
                    verification: {
                        status: "pending",
                    },
                },
            });

            const identity =
                await openIdentitySheet(page);

            await expect(identity)
                .toContainText("На проверке");

            await expect(
                identity.locator(".cc-identity-form")
            ).toHaveCount(0);

            await expect(
                identity.locator(".cc-identity-note")
            ).toContainText(
                "после рассмотрения заявки"
            );
        }
    );

    test(
        "отклоняет недопустимый файл для проверки личности",
        async ({ page }) => {
            const identity =
                await openIdentitySheet(page);

            await identity
                .locator('input[type="file"]')
                .setInputFiles({
                    name: "document.exe",
                    mimeType: "application/octet-stream",
                    buffer: Buffer.from("invalid-file"),
                });

            await expect(
                identity.locator(".cc-identity-error")
            ).toContainText(
                "Поддерживаются только PDF, JPG и PNG"
            );

            await expect(
                identity.locator(".cc-identity-submit")
            ).toBeDisabled();
        }
    );

    test(
        "отправляет документы личности через multipart API",
        async ({ page }) => {
            let submittedBody = null;
            let submittedCalls = 0;

            await page.route(
                "**/api/identity/me/apply",
                async (route) => {
                    submittedCalls += 1;

                    submittedBody =
                        route.request().postData();

                    await route.fulfill({
                        status: 200,
                        json: {
                            success: true,
                        },
                    });
                }
            );

            const identity =
                await openIdentitySheet(page);

            await identity
                .locator('input[type="file"]')
                .setInputFiles({
                    name: "passport.jpg",
                    mimeType: "image/jpeg",
                    buffer: Buffer.from("mock-passport"),
                });

            const submitButton = identity.locator(
                ".cc-identity-submit"
            );

            await expect(submitButton)
                .toBeDisabled();

            await identity.getByRole("checkbox", {
                name: /Подтверждаю, что отправляю свои документы/,
            }).check();

            await expect(submitButton)
                .toBeDisabled();

            await identity.getByRole("checkbox", {
                name: /Я ознакомился с отдельным согласием/,
            }).check();

            await expect(submitButton)
                .toBeEnabled();

            await submitButton.click();

            const confirmation = page.getByRole(
                "dialog",
                {
                    name: "Отправка документов",
                    exact: true,
                }
            );

            await expect(confirmation)
                .toBeVisible();

            await expect(confirmation)
                .toContainText("passport.jpg");

            expect(submittedCalls).toBe(0);

            await confirmation.getByRole("button", {
                name: "Подтвердить отправку",
                exact: true,
            }).click();

            await expect.poll(
                () => submittedCalls
            ).toBe(1);

            expect(submittedBody).toContain(
                'name="documentType"'
            );

            expect(submittedBody).toContain(
                "passport_rf"
            );

            expect(submittedBody).toContain(
                'name="documents"'
            );

            expect(submittedBody).toContain(
                'filename="passport.jpg"'
            );

            expect(submittedBody).toContain(
                'name="consentVersion"'
            );

            expect(submittedBody).toContain(
                'name="consentSha256"'
            );

            expect(submittedBody).toContain(
                "2026-11-25"
            );

            expect(submittedBody).toContain(
                "a".repeat(64)
            );

            expect(submittedBody).toMatch(
                /name="consentConfirmed"\r?\n\r?\ntrue/
            );

            await expect(
                page.getByRole("dialog", {
                    name: "Подтверждение личности",
                    exact: true,
                }).locator(".cc-identity-success")
            ).toContainText(
                "Документы отправлены на проверку"
            );
        }
    );

    test(
        "отмена подтверждения личности не отправляет документы",
        async ({ page }) => {
            let submittedCalls = 0;

            await page.route(
                "**/api/identity/me/apply",
                async (route) => {
                    submittedCalls += 1;

                    await route.fulfill({
                        json: {
                            success: true,
                        },
                    });
                }
            );

            const identity =
                await openIdentitySheet(page);

            await identity
                .locator('input[type="file"]')
                .setInputFiles({
                    name: "passport.jpg",
                    mimeType: "image/jpeg",
                    buffer: Buffer.from("mock-passport"),
                });

            await identity.getByRole("checkbox", {
                name: /Подтверждаю, что отправляю свои документы/,
            }).check();

            await identity.getByRole("checkbox", {
                name: /Я ознакомился с отдельным согласием/,
            }).check();

            await identity
                .locator(".cc-identity-submit")
                .click();

            await page.getByRole("dialog", {
                name: "Отправка документов",
                exact: true,
            }).getByRole("button", {
                name: "Отмена",
                exact: true,
            }).click();

            const returnedIdentity =
                page.getByRole("dialog", {
                    name: "Подтверждение личности",
                    exact: true,
                });

            await expect(
                returnedIdentity.locator(
                    ".cc-identity-files"
                )
            ).toContainText("passport.jpg");

            expect(submittedCalls).toBe(0);

            await returnedIdentity.getByRole("button", {
                name: "Закрыть",
                exact: true,
            }).click();

            await expect(returnedIdentity)
                .not.toBeVisible();

            const reopened =
                await openIdentitySheet(page);

            await expect(
                reopened.locator(".cc-identity-files")
            ).toHaveCount(0);

            await expect(
                reopened.locator(".cc-identity-submit")
            ).toBeDisabled();
        }
    );

    test(
        "отображает статусы подтверждённых и ожидающих льгот",
        async ({ page }) => {
            await openProfilePage(page, {
                benefitsBody: {
                    success: true,
                    benefits: [
                        {
                            code: "pension_recipient",
                            status: "verified",
                        },
                        {
                            code: "disability_status",
                            status: "pending",
                        },
                    ],
                },
            });

            await expect(
                page.getByRole("button", {
                    name: /^Социальные льготы/,
                })
            ).toContainText("Подтверждено: 1");

            const section =
                await openBenefitsSheet(page);

            const pension = section
                .locator(".cc-benefit-item")
                .filter({
                    hasText: "Пенсионер",
                });

            const disability = section
                .locator(".cc-benefit-item")
                .filter({
                    hasText: "Льгота по инвалидности",
                });

            await expect(
                pension.locator(".cc-benefit-status")
            ).toContainText("Подтверждена");

            await expect(
                disability.locator(".cc-benefit-status")
            ).toContainText("На проверке");

            await expect(
                pension.locator('input[type="file"]')
            ).toHaveCount(0);

            await expect(
                disability.locator('input[type="file"]')
            ).toHaveCount(0);
        }
    );

    for (const program of [
        {
            code: "pension_recipient",
            consent: "pension_verification",
        },
        {
            code: "disability_status",
            consent: "disability_verification",
        },
        {
            code: "large_family_parent",
            consent: "large_family_verification",
        },
    ]) {
        test(
            `Социальные льготы: подача документов ${program.code}`,
            async ({ page }) => {
                let submittedBody = null;
                let submittedCalls = 0;
                let consentRequests = 0;

                const consentHash = "b".repeat(64);

                await page.route(
                    `**/api/legal/consents/${program.consent}`,
                    async route => {
                        consentRequests++;

                        await route.fulfill({
                            status: 200,
                            json: {
                                success: true,
                                document: {
                                    code: program.consent,
                                    version: "2026-12-15",
                                    sha256: consentHash,
                                    title: "Тестовое согласие",
                                    text: "Согласие на обработку данных",
                                },
                            },
                        });
                    }
                );

                await page.route(
                    `**/api/benefits/me/${program.code}/apply`,
                    async route => {
                        submittedCalls++;
                        submittedBody =
                            route.request().postData();

                        await route.fulfill({
                            status: 200,
                            json: {
                                success: true,
                            },
                        });
                    }
                );

                const section =
                    await openBenefitsSheet(page);

                await expect(
                    section.getByText(
                        "Приём новых заявок временно недоступен",
                        { exact: false }
                    )
                ).toHaveCount(0);

                const input = section.locator(
                    `#cc-benefit-file-${program.code}`
                );

                const card = section
                    .locator(".cc-benefit-item")
                    .filter({ has: page.locator(
                        `#cc-benefit-file-${program.code}`
                    ) });

                await expect(input).toHaveCount(1);

                const submit = card.locator(
                    ".cc-benefit-submit"
                );

                await expect(submit).toBeDisabled();

                await input.setInputFiles({
                    name: "benefit.pdf",
                    mimeType: "application/pdf",
                    buffer: Buffer.from("mock-pdf"),
                });

                await expect(submit).toBeDisabled();

                await card.getByRole("checkbox", {
                    name: /Я ознакомился с отдельным согласием/,
                }).check();

                await expect(submit).toBeEnabled();

                page.once(
                    "dialog",
                    dialog => dialog.accept()
                );

                await submit.click();

                await expect.poll(
                    () => submittedCalls
                ).toBe(1);

                expect(consentRequests)
                    .toBeGreaterThan(0);

                expect(submittedBody).toContain(
                    'filename="benefit.pdf"'
                );

                expect(submittedBody).toContain(
                    'name="consentVersion"'
                );

                expect(submittedBody).toContain(
                    "2026-12-15"
                );

                expect(submittedBody).toContain(
                    'name="consentSha256"'
                );

                expect(submittedBody).toContain(
                    consentHash
                );

                expect(submittedBody).toMatch(
                    /name="consentConfirmed"\r?\n\r?\ntrue/
                );
            }
        );
    }

    test(
        "отправляет документ на социальную льготу",
        async ({ page }) => {
            let submittedBody = null;
            let submittedCalls = 0;

            await page.route(
                "**/api/benefits/me/pension_recipient/apply",
                async (route) => {
                    submittedCalls += 1;

                    submittedBody =
                        route.request().postData();

                    await route.fulfill({
                        status: 200,
                        json: {
                            success: true,
                        },
                    });
                }
            );

            const section =
                await openBenefitsSheet(page);

            const pension = section
                .locator(".cc-benefit-item")
                .filter({
                    hasText: "Пенсионер",
                });

            await pension
                .locator('input[type="file"]')
                .setInputFiles({
                    name: "pension.pdf",
                    mimeType: "application/pdf",
                    buffer: Buffer.from("mock-pdf"),
                });

            const submitButton = pension.locator(
                ".cc-benefit-submit"
            );

            await expect(submitButton)
                .toBeDisabled();

            await pension.getByRole("checkbox", {
                name: /Я ознакомился с отдельным согласием/,
            }).check();

            await expect(submitButton)
                .toBeEnabled();

            page.once(
                "dialog",
                (dialog) => dialog.accept()
            );

            await submitButton.click();

            await expect.poll(
                () => submittedCalls
            ).toBe(1);

            expect(submittedBody).toContain(
                'name="document"'
            );

            expect(submittedBody).toContain(
                'filename="pension.pdf"'
            );

            expect(submittedBody).toContain(
                'name="consentVersion"'
            );

            expect(submittedBody).toContain(
                'name="consentSha256"'
            );

            expect(submittedBody).toContain(
                "2026-11-25"
            );

            expect(submittedBody).toContain(
                "a".repeat(64)
            );

            expect(submittedBody).toMatch(
                /name="consentConfirmed"\r?\n\r?\ntrue/
            );

            await expect(
                section.locator(".cc-benefits-success")
            ).toContainText(
                "Документ успешно отправлен"
            );
        }
    );

    for (const width of [320, 375, 430]) {
        for (const colorScheme of ["light", "dark"]) {
            test(
                `верификация помещается на ${width}px в теме ${colorScheme}`,
                async ({ page }) => {
                    await page.setViewportSize({
                        width,
                        height: 740,
                    });

                    await page.emulateMedia({
                        colorScheme,
                    });

                    const identity =
                        await openIdentitySheet(page);

                    await expect(identity)
                        .toBeVisible();

                    const identityOverflow =
                        await identity.evaluate(
                            (element) =>
                                element.scrollWidth >
                                element.clientWidth + 2
                        );

                    expect(identityOverflow)
                        .toBe(false);

                    await identity.getByRole(
                        "button",
                        {
                            name: "Закрыть",
                            exact: true,
                        }
                    ).click();

                    await expect(identity)
                        .not.toBeVisible();

                    const benefits =
                        await openBenefitsSheet(page);

                    await expect(
                        benefits.locator(".cc-benefit-item")
                    ).toHaveCount(3);

                    const overflow =
                        await benefits.locator(
                            ".cc-benefit-item"
                        ).evaluateAll(
                            (elements) =>
                                elements.some(
                                    (element) =>
                                        element.scrollWidth >
                                        element.clientWidth + 2
                                )
                        );

                    expect(overflow).toBe(false);
                }
            );
        }
    }

    test(
        "загружает аватар",
        async ({ page }) => {
            let uploadCalls = 0;
            let submittedBody = null;

            await page.route(
                "**/api/auth/upload-avatar",
                async (route) => {
                    if (
                        route.request().method() !== "POST"
                    ) {
                        await route.fallback();
                        return;
                    }

                    uploadCalls += 1;

                    submittedBody =
                        route.request().postData();

                    await route.fulfill({
                        status: 200,

                        json: {
                            avatar:
                                "/uploads/avatars/new_avatar.jpg",
                        },
                    });
                }
            );

            const avatarInput = page.getByLabel(
                "Изменить фото профиля",
                {
                    exact: true,
                }
            );

            await avatarInput.setInputFiles({
                name: "avatar.png",

                mimeType: "image/png",

                buffer: Buffer.from(
                    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=",
                    "base64"
                ),
            });

            await expect.poll(
                () => uploadCalls
            ).toBe(1);

            expect(submittedBody).toContain(
                'name="avatar"'
            );

            expect(submittedBody).toContain(
                'filename="avatar.png"'
            );

            await expect(
                page.getByRole("img", {
                    name: "Аватар",
                    exact: true,
                })
            ).toHaveAttribute(
                "src",
                /new_avatar\.jpg$/
            );
        }
    );

    test("показывает профессии и активные категории", async ({ page }) => {
        const professionsCard =
            await openProfileSheet(
                page,
                /^Профессии/,
                "Мои профессии"
            );

        await expect(professionsCard).toContainText("Грузы");
        await expect(professionsCard).toContainText("Такси");
        await expect(professionsCard).toContainText("Курьер");

        await expect(professionsCard.getByRole("button", { name: "Грузы" })).toHaveClass(/active/);
        await expect(professionsCard.getByRole("button", { name: "Такси" })).toHaveClass(/active/);
    });

    test("выбирает профессию и сохраняет", async ({ page }) => {
        let saveBody = null;

        await page.route("**/api/auth/categories/me", async (route) => {
            saveBody = route.request().postDataJSON();

            await route.fulfill({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify({
                    preferredCategoryIds: saveBody.categoryIds,
                }),
            });
        });

        const professionsCard =
            await openProfileSheet(
                page,
                /^Профессии/,
                "Мои профессии"
            );

        await professionsCard.getByRole("button", { name: "Ремонт" }).click();
        await professionsCard.getByRole("button", { name: "Сохранить" }).click();

        await expect
            .poll(() => saveBody, {
                timeout: 10000,
            })
            .toEqual({
                categoryIds: [1, 12, 2],
            });
    });

    test("сбрасывает выбранные профессии", async ({ page }) => {
        const professionsCard =
            await openProfileSheet(
                page,
                /^Профессии/,
                "Мои профессии"
            );

        await professionsCard.getByRole("button", { name: "Сбросить" }).click();

        await expect(professionsCard.getByRole("button", { name: "Грузы" })).not.toHaveClass(/active/);
        await expect(professionsCard.getByRole("button", { name: "Такси" })).not.toHaveClass(/active/);
    });

    test(
        "показывает местоположение из профиля",
        async ({ page }) => {
            const dialog = await openProfileSheet(
                page,
                /^Местоположение/,
                "Местоположение"
            );

            await expect(
                dialog.getByRole("textbox", {
                    name: "Адрес",
                    exact: true,
                })
            ).toHaveValue(
                "Симферополь, улица Пушкина, 1"
            );
        }
    );

    test(
        "показывает подсказки адреса и выбирает подсказку",
        async ({ page }) => {
            const dialog = await openProfileSheet(
                page,
                /^Местоположение/,
                "Местоположение"
            );

            const input = dialog.getByRole(
                "textbox",
                {
                    name: "Адрес",
                    exact: true,
                }
            );

            await input.fill(
                "Симферополь Пушкина"
            );

            const suggestion = dialog.locator(
                ".cc-profile-address-suggestions button"
            ).first();

            await expect(suggestion).toBeVisible({
                timeout: 10000,
            });

            await suggestion.click();

            await expect(input).toHaveValue(
                "Россия, Республика Крым, Симферополь, улица Пушкина, 1"
            );

            await expect(
                dialog.locator(
                    ".cc-profile-address-suggestions"
                )
            ).toHaveCount(0);
        }
    );

    test(
        "сохраняет местоположение вручную и закрывает шторку",
        async ({ page }) => {
            let locationBody = null;
            let saveCalls = 0;

            await page.route(
                "**/api/auth/location/me",
                async (route) => {
                    saveCalls += 1;

                    locationBody =
                        route.request()
                            .postDataJSON();

                    await route.fulfill({
                        status: 200,

                        json: {
                            location: {
                                locationAddress:
                                locationBody.address,

                                locationLat:
                                locationBody.lat,

                                locationLng:
                                locationBody.lng,

                                locationSource:
                                locationBody.source,
                            },
                        },
                    });
                }
            );

            const dialog = await openProfileSheet(
                page,
                /^Местоположение/,
                "Местоположение"
            );

            await dialog.getByRole("textbox", {
                name: "Адрес",
                exact: true,
            }).fill(
                "Симферополь Пушкина 1"
            );

            await dialog.getByRole("button", {
                name: "Сохранить",
                exact: true,
            }).click();

            await expect.poll(
                () => locationBody
            ).toEqual({
                address:
                    "Россия, Республика Крым, Симферополь, улица Пушкина, 1",

                lat: 44.9521,

                lng: 34.1024,

                source: "manual",
            });

            expect(saveCalls).toBe(1);

            await expect(dialog)
                .not.toBeVisible();

            await expect(
                page.getByRole("button", {
                    name: /^Местоположение/,
                })
            ).toContainText(
                "Симферополь, улица Пушкина, 1"
            );
        }
    );

    test(
        "не сохраняет пустой адрес",
        async ({ page }) => {
            let saveCalls = 0;

            await page.route(
                "**/api/auth/location/me",
                async (route) => {
                    saveCalls += 1;

                    await route.fulfill({
                        json: {},
                    });
                }
            );

            const dialog = await openProfileSheet(
                page,
                /^Местоположение/,
                "Местоположение"
            );

            await dialog.getByRole("textbox", {
                name: "Адрес",
                exact: true,
            }).fill("");

            await expect(
                dialog.getByRole("button", {
                    name: "Сохранить",
                    exact: true,
                })
            ).toBeDisabled();

            await expect(dialog)
                .toBeVisible();

            expect(saveCalls).toBe(0);
        }
    );

    test(
        "при ошибке сохранения оставляет шторку открытой",
        async ({ page }) => {
            await page.route(
                "**/api/auth/location/me",
                async (route) => {
                    await route.fulfill({
                        status: 503,

                        json: {
                            message:
                                "Сервис временно недоступен",
                        },
                    });
                }
            );

            const dialog = await openProfileSheet(
                page,
                /^Местоположение/,
                "Местоположение"
            );

            const input = dialog.getByRole(
                "textbox",
                {
                    name: "Адрес",
                    exact: true,
                }
            );

            await dialog.getByRole("button", {
                name: "Сохранить",
                exact: true,
            }).click();

            await expect(
                dialog.getByRole("alert")
            ).toContainText(
                "Сервис временно недоступен"
            );

            await expect(dialog)
                .toBeVisible();

            await expect(input).toHaveValue(
                "Симферополь, улица Пушкина, 1"
            );

            await expect(
                dialog.getByRole("button", {
                    name: "Сохранить",
                    exact: true,
                })
            ).toBeEnabled();
        }
    );

    test(
        "открывает встроенную карту и возвращается к адресу",
        async ({ page }) => {
            const dialog = await openProfileSheet(
                page,
                /^Местоположение/,
                "Местоположение"
            );

            await dialog.getByRole("button", {
                name: /^Выбрать на карте/,
            }).click();

            const mapDialog = page.getByRole(
                "dialog",
                {
                    name: "Выбрать на карте",
                    exact: true,
                }
            );

            await expect(mapDialog)
                .toBeVisible();

            await expect(
                mapDialog.locator(
                    ".cc-embedded-map__canvas"
                )
            ).toBeVisible();

            await expect(
                page.locator(
                    ".yandex-map-modal-overlay"
                )
            ).toHaveCount(0);

            await expect(
                mapDialog.getByRole("button", {
                    name:
                        "Подтвердить местоположение",
                    exact: true,
                })
            ).toBeDisabled();

            await mapDialog.getByRole("button", {
                name: "Назад",
                exact: true,
            }).click();

            const locationDialog = page.getByRole(
                "dialog",
                {
                    name: "Местоположение",
                    exact: true,
                }
            );

            await expect(
                locationDialog.getByRole("textbox", {
                    name: "Адрес",
                    exact: true,
                })
            ).toHaveValue(
                "Симферополь, улица Пушкина, 1"
            );

            await expect(
                page.locator(".cc-embedded-map")
            ).toHaveCount(0);
        }
    );

    test(
        "для неподтверждённого автомобиля показывает форму",
        async ({ page }) => {
            const dialog = await openProfileSheet(
                page,
                /^Автомобиль/,
                "Автомобиль"
            );

            await expect(
                dialog.getByRole("textbox", {
                    name: "Марка автомобиля",
                    exact: true,
                })
            ).toBeVisible();

            await expect(
                dialog.getByRole("textbox", {
                    name: "Госномер автомобиля",
                    exact: true,
                })
            ).toBeVisible();

            await expect(
                dialog.getByRole("button", {
                    name: "Отправить на проверку",
                    exact: true,
                })
            ).toBeVisible();
        }
    );

    test(
        "для подтверждённого автомобиля показывает карточку без формы",
        async ({ page }) => {
            await openProfilePage(page, {
                profileBody: {
                    ...profile,

                    vehicleBrand: "Toyota",

                    vehicleModel: "Camry",

                    vehicleColor: "Белый",

                    vehiclePlate: "А123ВС82",

                    vehicleYear: 2020,

                    vehicleVerificationStatus:
                        "verified",
                },
            });

            const dialog = await openProfileSheet(
                page,
                /^Автомобиль/,
                "Автомобиль"
            );

            await expect(dialog)
                .toContainText("Toyota Camry");

            await expect(dialog)
                .toContainText("А123ВС82");

            await expect(dialog)
                .toContainText("Автомобиль подтверждён");

            await expect(
                dialog.getByRole("textbox", {
                    name: "Марка автомобиля",
                    exact: true,
                })
            ).toHaveCount(0);

            await expect(
                dialog.getByRole("button", {
                    name: "Сменить автомобиль",
                    exact: true,
                })
            ).toBeVisible();
        }
    );

    test(
        "открывает редактирование автомобиля и отменяет изменения",
        async ({ page }) => {
            await openProfilePage(page, {
                profileBody: {
                    ...profile,

                    vehicleBrand: "Toyota",

                    vehicleModel: "Camry",

                    vehicleColor: "Белый",

                    vehiclePlate: "А123ВС82",

                    vehicleYear: 2020,

                    vehicleVerificationStatus:
                        "verified",
                },
            });

            let saveCalls = 0;

            await page.route(
                "**/api/auth/vehicle/me",
                async (route) => {
                    saveCalls += 1;

                    await route.fulfill({
                        json: {
                            success: true,
                        },
                    });
                }
            );

            const dialog = await openProfileSheet(
                page,
                /^Автомобиль/,
                "Автомобиль"
            );

            await dialog.getByRole("button", {
                name: "Сменить автомобиль",
                exact: true,
            }).click();

            const editor = page.getByRole(
                "dialog",
                {
                    name: "Сменить автомобиль",
                    exact: true,
                }
            );

            const brandInput = editor.getByRole(
                "textbox",
                {
                    name: "Марка автомобиля",
                    exact: true,
                }
            );

            await expect(brandInput)
                .toHaveValue("Toyota");

            await brandInput.fill("BMW");

            await editor.getByRole("button", {
                name: "Назад",
                exact: true,
            }).click();

            await expect(
                page.getByRole("dialog", {
                    name: "Автомобиль",
                    exact: true,
                })
            ).toContainText(
                "Toyota Camry"
            );

            expect(saveCalls).toBe(0);

            await page.getByRole("dialog", {
                name: "Автомобиль",
                exact: true,
            }).getByRole("button", {
                name: "Сменить автомобиль",
                exact: true,
            }).click();

            await expect(
                page.getByRole("textbox", {
                    name: "Марка автомобиля",
                    exact: true,
                })
            ).toHaveValue("Toyota");
        }
    );

    test(
        "не отправляет пустую форму автомобиля",
        async ({ page }) => {
            let saveCalls = 0;

            await page.route(
                "**/api/auth/vehicle/me",
                async (route) => {
                    saveCalls += 1;

                    await route.fulfill({
                        json: {
                            success: true,
                        },
                    });
                }
            );

            const dialog = await openProfileSheet(
                page,
                /^Автомобиль/,
                "Автомобиль"
            );

            await dialog.getByRole("textbox", {
                name: "Марка автомобиля",
                exact: true,
            }).fill("");

            await dialog.getByRole("button", {
                name: "Отправить на проверку",
                exact: true,
            }).click();

            await expect(
                page.getByText(
                    "Укажите марку автомобиля",
                    {
                        exact: true,
                    }
                )
            ).toBeVisible();

            await expect(dialog)
                .toBeVisible();

            expect(saveCalls).toBe(0);
        }
    );

    test(
        "открывает публичную оферту для ознакомления",
        async ({ page }) => {
            let acceptCalls = 0;

            await page.route(
                "**/api/legal/offer/accept",
                async (route) => {
                    acceptCalls += 1;

                    await route.fulfill({
                        json: {
                            accepted: true,
                        },
                    });
                }
            );

            const dialog = await openProfileSheet(
                page,
                /^Публичная оферта/,
                "Публичная оферта"
            );

            const document = dialog.locator(
                ".cc-profile-legal-document"
            );

            await expect(document)
                .toBeVisible();

            await expect(document)
                .not.toBeEmpty();

            await expect(
                dialog.getByRole("button", {
                    name: "Принять оферту",
                    exact: true,
                })
            ).toHaveCount(0);

            await dialog.getByRole("button", {
                name: "Закрыть документ",
                exact: true,
            }).click();

            await expect(dialog)
                .not.toBeVisible();

            expect(acceptCalls).toBe(0);
        }
    );

    test(
        "открывает информацию об электронной подписи",
        async ({ page }) => {
            let statusCalls = 0;

            await page.route(
                "**/api/contracts/signing/pep-status",
                async (route) => {
                    expect(
                        route.request().method()
                    ).toBe("GET");

                    statusCalls += 1;

                    await route.fulfill({
                        status: 200,
                        json: {
                            success: true,
                            active: false,
                            enabled: true,
                            accepted: false,
                            identityVerified: true,
                            phoneAvailable: true,
                            maskedPhone: "+7 *** *** 12 34",
                            policyVersion: "1.1",
                        },
                    });
                }
            );

            const dialog = await openProfileSheet(
                page,
                /^Электронная подпись/,
                "Электронная подпись"
            );

            await expect.poll(
                () => statusCalls
            ).toBeGreaterThan(0);

            await expect(dialog).toContainText(
                "ПЭП не активирована"
            );

            await expect(dialog).toContainText(
                "Проверка личности"
            );

            await expect(dialog).toContainText(
                "Правила ПЭП"
            );

            await expect(dialog).toContainText(
                "1.1"
            );

            await expect(dialog).toContainText(
                "Ознакомьтесь и примите правила ПЭП."
            );

            await expect(dialog).toContainText(
                "Правила использования электронной подписи"
            );

            await dialog.getByRole("button", {
                name: "Обновить статус",
                exact: true,
            }).click();

            await expect.poll(
                () => statusCalls
            ).toBeGreaterThan(1);

            await expect(dialog).toContainText(
                "ПЭП не активирована"
            );

            await dialog.getByRole("button", {
                name: "Закрыть",
                exact: true,
            }).last().click();

            await expect(dialog)
                .not.toBeVisible();
        }
    );

    test("переходит на отзывы пользователя", async ({ page }) => {
        await page.getByRole("button", { name: "Отзывы" }).click();

        await expect(page).toHaveURL(/\/complaints\/123/);
    });

    test("переходит на историю заказов", async ({ page }) => {
        await page.getByRole("button", { name: "История заказов" }).click();

        await expect(page).toHaveURL(/\/orders-history\/123/);
    });

    test("открывает информацию и контакты внутри профиля", async ({ page }) => {
        await page.getByRole("button", {
            name: "Информация и контакты",
            exact: true,
        }).click();

        const dialog = page.getByRole("dialog", {
            name: "Информация и контакты",
            exact: true,
        });

        await expect(dialog).toBeVisible();

        await expect(page).toHaveURL(/\/profile/);

        await dialog.getByRole("button", {
            name: "Закрыть",
            exact: true,
        }).click();

        await expect(dialog).not.toBeVisible();
    });

    test(
        "выходит из аккаунта после подтверждения",
        async ({ page }) => {
            let logoutCalls = 0;

            await page.route(
                "**/api/auth/session/logout",
                async (route) => {
                    logoutCalls += 1;

                    await route.fulfill({
                        status: 200,

                        json: {
                            success: true,
                        },
                    });
                }
            );

            await page.getByRole("button", {
                name: "Выйти",
                exact: true,
            }).click();

            const dialog = page.getByRole(
                "dialog",
                {
                    name: "Выйти из аккаунта?",
                    exact: true,
                }
            );

            await expect(dialog).toBeVisible();

            expect(logoutCalls).toBe(0);

            await dialog.getByRole("button", {
                name: "Выйти",
                exact: true,
            }).click();

            await expect(page)
                .toHaveURL(/\/login/);

            await expect.poll(
                () => logoutCalls
            ).toBe(1);

            const storedToken = await page.evaluate(
                () => localStorage.getItem("authToken")
            );

            expect(storedToken).toBeNull();
        }
    );

    test(
        "отмена выхода сохраняет пользовательскую сессию",
        async ({ page }) => {
            let logoutCalls = 0;

            await page.route(
                "**/api/auth/session/logout",
                async (route) => {
                    logoutCalls += 1;

                    await route.fulfill({
                        json: {
                            success: true,
                        },
                    });
                }
            );

            const dialog = await openProfileSheet(
                page,
                "Выйти",
                "Выйти из аккаунта?"
            );

            await dialog.getByRole("button", {
                name: "Остаться",
                exact: true,
            }).click();

            await expect(dialog)
                .not.toBeVisible();

            await expect(page)
                .toHaveURL(/\/profile/);

            const storedToken = await page.evaluate(
                () => localStorage.getItem("authToken")
            );

            expect(storedToken).not.toBeNull();

            expect(logoutCalls).toBe(0);
        }
    );

    test("редиректит на login, если нет токена", async ({ page }) => {
        await page.addInitScript(() => {
            localStorage.removeItem("authToken");
        });

        await setupProfileMocks(page);

        await page.goto(`${FRONT_URL}/profile?platform=web`, {

            waitUntil: "domcontentloaded",

            timeout: 30000,

        });

        await expect(page).toHaveURL(/\/login/);
    });

    test("редиректит на login при ошибке загрузки профиля", async ({ page }) => {
        await openProfilePage(page, {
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

    for (const width of [
        320,
        360,
        390,
        430,
    ]) {
        for (const colorScheme of [
            "light",
            "dark",
        ]) {
            test(
                `@release-smoke профиль адаптивен на ${width}px в теме ${colorScheme}`,
                async ({ page }) => {
                    await page.setViewportSize({
                        width,
                        height: 800,
                    });

                    await page.emulateMedia({
                        colorScheme,
                    });

                    await expectProfileLoaded(
                        page
                    );

                    const profilePage =
                        page.locator(
                            ".profile-page"
                        );

                    await expect(profilePage)
                        .toBeVisible();

                    const shell = profilePage.locator(
                        ".profile-shell"
                    );

                    await expect(shell)
                        .toBeVisible();

                    const overflow =
                        await shell.evaluate(
                            (element) => ({
                                scrollWidth:
                                element.scrollWidth,

                                clientWidth:
                                element.clientWidth,
                            })
                        );

                    expect(
                        overflow.scrollWidth
                    ).toBeLessThanOrEqual(
                        overflow.clientWidth + 2
                    );

                    const overflowingRows =
                        await profilePage
                            .locator(".cc-settings-row")
                            .evaluateAll(
                                (rows) =>
                                    rows
                                        .filter(
                                            (row) =>
                                                row.scrollWidth >
                                                row.clientWidth + 2
                                        )
                                        .map(
                                            (row) =>
                                                row.innerText
                                        )
                            );

                    expect(
                        overflowingRows
                    ).toEqual([]);

                    for (const title of [
                        "Финансы",
                        "Работа и услуги",
                        "Подтверждения и льготы",
                        "Документы",
                        "Моя активность",
                        "Помощь и поддержка",
                        "Управление аккаунтом",
                    ]) {
                        await expect(
                            profilePage.getByRole(
                                "heading",
                                {
                                    name: title,
                                    exact: true,
                                }
                            )
                        ).toBeVisible();
                    }

                    const dialog =
                        await openProfileSheet(
                            page,
                            /^Привязанные карты/,
                            "Привязанные карты"
                        );

                    const dialogOverflow =
                        await dialog.evaluate(
                            (element) =>
                                element.scrollWidth >
                                element.clientWidth + 2
                        );

                    expect(dialogOverflow)
                        .toBe(false);

                    await dialog.getByRole(
                        "button",
                        {
                            name: "Закрыть",
                            exact: true,
                        }
                    ).click();

                    await expect(dialog)
                        .not.toBeVisible();
                }
            );
        }
    }

    test("pull-to-refresh повторно загружает профиль, долг и категории", async ({ page }) => {
        let profileCalls = 0;
        let debtCalls = 0;
        let categoryCalls = 0;

        await setFakeAuth(page);

        await setupProfileMocks(page);

        await page.route("**/api/auth/profile", async (route) => {
            profileCalls += 1;

            await route.fulfill({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify(profile),
            });
        });

        await page.route("**/api/orders/me/status", async (route) => {
            debtCalls += 1;

            await route.fulfill({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify({
                    debt: 0,
                }),
            });
        });

        await page.route("**/api/category", async (route) => {
            categoryCalls += 1;

            await route.fulfill({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify(categories),
            });
        });

        await page.goto(`${FRONT_URL}/profile?platform=web`, {

            waitUntil: "domcontentloaded",

            timeout: 30000,

        });

        await expectProfileLoaded(page);

        await expect
            .poll(() => profileCalls, {
                timeout: 10000,
            })
            .toBeGreaterThanOrEqual(1);

        await page.waitForTimeout(500);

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
            .poll(() => profileCalls, {
                timeout: 10000,
            })
            .toBeGreaterThanOrEqual(2);

        await expect
            .poll(() => debtCalls, {
                timeout: 10000,
            })
            .toBeGreaterThanOrEqual(2);

        await expect
            .poll(() => categoryCalls, {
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

test.describe("ProfilePage — местоположение нового пользователя", () => {
    for (const [label, lat, lng] of [
        ["отсутствующие координаты", null, null],
        ["нулевые координаты", "0.0000000", "0.0000000"],
    ]) {
        test(
            `не определяет Атлантический океан: ${label}`,
            async ({ page }) => {
                const geocodeRequests = [];

                page.on("request", (request) => {
                    if (
                        request.url().includes(
                            "geocode-maps.yandex.ru/1.x/"
                        )
                    ) {
                        geocodeRequests.push(
                            request.url()
                        );
                    }
                });

                await openProfilePage(page, {
                    profileBody: {
                        ...profile,
                        locationLat: lat,
                        locationLng: lng,
                        locationAddress: null,
                        locationSource: null,
                        locationUpdatedAt: null,
                    },
                });

                await expect(
                    page.getByRole("button", {
                        name: /^Местоположение/,
                    })
                ).toContainText(
                    "Укажите ваш адрес"
                );

                const dialog = await openProfileSheet(
                    page,
                    /^Местоположение/,
                    "Местоположение"
                );

                await expect(
                    dialog.getByRole("textbox", {
                        name: "Адрес",
                        exact: true,
                    })
                ).toHaveValue("");

                expect(geocodeRequests).toEqual([]);

                await expect(
                    dialog
                ).not.toContainText(
                    "Атлантический океан"
                );
            }
        );
    }
});
