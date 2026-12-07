import {
    mockUnifiedPaymentMethods,
    unifiedPaymentDialog,
} from "./helpers/unifiedPaymentMocks";

import {
    test,
    expect,
} from "./fixtures/safeTest";

import {
    mockAppShell,
} from "./utils/mockAppShell";

import {
    createMockJwt,
} from "./utils/mockAuthSession";

const FRONT_URL =
    "http://localhost:3100";

const profile = {
    id: 123,
    username: "testuser",
    role: "customer",
    rating: 4.2,
    userStatus: "verified",

    subscriptionType: "basic",
    subscriptionExpiresAt: null,

    yookassaPaymentMethodId: null,
    cardType: null,
    cardLastFour: null,

    tbankCardBound: false,
    autoCommissionProvider: "none",

    avatar: null,
    documentPhotos: [],
    preferredCategoryIds: [],

    locationLat: 44.9521,
    locationLng: 34.1024,

    locationAddress:
        "Симферополь, улица Пушкина, 1",

    locationSource: "manual",
};

async function setupProfile(page) {
    const state = {
        bindCalls: 0,
        paymentBodies: [],
        standaloneBindCalls: 0,
        bindingBodies: [],
        paymentUrl: null,
        bindStatus: 200,
    };

    await mockAppShell(page, {
        identity: true,
        benefits: true,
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

    await mockUnifiedPaymentMethods(page);

    await page.route(
        "**/api/payment-cards/tbank/cards",
        async route => {
            await route.fulfill({
                json: {
                    success: true,
                    cards: [],
                },
            });
        }
    );


    await page.route(
        "**/api/payments/premium/intent/active**",
        async route => {
            await route.fulfill({
                json: {
                    success: true,
                    intent: null,
                },
            });
        }
    );

    await page.route(
        "**/api/payment-cards/tbank/bind/create",
        async route => {
            state.standaloneBindCalls += 1;
            state.bindingBodies.push(
                route.request().postDataJSON()
            );

            await route.fulfill({
                status: 200,
                json: {
                    success: true,
                    confirmationUrl:
                        "https://payment.example.test/bind-card",
                },
            });
        }
    );

    const token = createMockJwt(profile);

    await page.addInitScript(
        ({ token, profile }) => {
            localStorage.setItem(
                "authToken",
                token
            );

            localStorage.setItem(
                "user",
                JSON.stringify(profile)
            );

            localStorage.setItem(
                "currentUser",
                JSON.stringify(profile)
            );

            localStorage.setItem(
                "userData",
                JSON.stringify(profile)
            );
        },
        {
            token,
            profile,
        }
    );

    await page.route(
        "**/api/auth/profile",
        async (route) => {
            await route.fulfill({
                json: profile,
            });
        }
    );

    await page.route(
        "**/api/orders/me/status",
        async (route) => {
            await route.fulfill({
                json: {
                    debt: 0,
                },
            });
        }
    );

    await page.route(
        "**/api/category",
        async (route) => {
            await route.fulfill({
                json: [],
            });
        }
    );

    await page.route(
        "**/api/account-deletion/status",
        async (route) => {
            await route.fulfill({
                json: {
                    request: null,
                },
            });
        }
    );

    await page.route(
        "**/api/tbank-payments/premium/create",
        async (route) => {
            state.bindCalls += 1;

            state.paymentBodies.push(
                route.request().postDataJSON()
            );

            if (state.bindStatus !== 200) {
                await route.fulfill({
                    status: state.bindStatus,

                    json: {
                        message:
                            "Привязка временно недоступна",
                    },
                });

                return;
            }

            await route.fulfill({
                json: {
                    success: true,

                    confirmationUrl:
                        "https://payment.example.test/premium",
                },
            });
        }
    );

    await page.route(
        "https://payment.example.test/**",
        async (route) => {
            state.paymentUrl =
                route.request().url();

            await route.fulfill({
                status: 200,
                contentType: "text/html",
                body: "<html><body>Payment mock</body></html>",
            });
        }
    );

    await page.goto(
        `${FRONT_URL}/profile?platform=web`,
        {
            waitUntil: "domcontentloaded",
        }
    );

    await expect(
        page.locator(".profile-page")
    ).toBeVisible();

    await expect(
        page.locator(".cc-profile-account")
            .getByRole("heading", {
                name: profile.username,
                exact: true,
            })
    ).toBeVisible();

    return state;
}

async function openAgreement(page) {
    await page.getByRole("button", {
        name: /^Привязанные карты/,
    }).click();

    const cards = page.getByRole("dialog", {
        name: "Привязанные карты",
        exact: true,
    });

    await cards.getByRole("button", {
        name: "Привязать карту", exact: true,
    }).click();

    const dialog = page.getByRole("dialog", {
        name: "Соглашение",
        exact: true,
    });

    await expect(dialog).toBeVisible();

    await expect(
        dialog.locator(".cc-card-agreement")
    ).toBeVisible();

    return dialog;
}

async function openPremium(page) {
    const plans = page.getByRole("dialog", {
        name: "CargoCamp Premium",
        exact: true,
    });

    if (!(await plans.isVisible())) {
        await page.getByRole("button", {
            name: /^CargoCamp Premium/,
        }).click();
    }

    await plans.getByRole("button", {
        name: /На 7 дней/,
    }).click();

    const dialog = unifiedPaymentDialog(page);

    await expect(dialog).toBeVisible();

    return dialog;
}

function checkbox(dialog) {
    return dialog.getByRole("checkbox", {
        name: /Я согласен с условиями списания средств/,
    });
}

function bindButton(dialog) {
    return dialog.getByRole("button", {
        name: "Подтвердить и привязать карту",
        exact: true,
    });
}

test.describe(
    "Согласие на привязку карты в профиле",
    () => {
        let state;

        test.beforeEach(async ({ page }) => {
            state = await setupProfile(page);
        });

        test("соглашение не открывается автоматически", async ({ page }) => {
            await expect(
                page.locator(".cc-card-agreement")
            ).toHaveCount(0);

            expect(state.standaloneBindCalls).toBe(0);
            expect(state.bindCalls).toBe(0);
        });

        test("открывает соглашение в профиле", async ({ page }) => {
            const dialog = await openAgreement(page);

            await expect(
                dialog.locator(".cc-card-agreement")
            ).toHaveCount(1);

            await expect(
                page.locator(".agreement-overlay")
            ).toHaveCount(0);
        });

        test("показывает условия списания средств", async ({ page }) => {
            const dialog = await openAgreement(page);

            for (const text of [
                "Назначение платежа",
                "Оплата работ исполнителей онлайн не принимается",
                "200 ₽",
                "50 ₽ / 100 ₽ / 150 ₽",
                "2500 ₽",
                "9000 ₽",
                "partner@cargocamp.ru",
            ]) {
                await expect(dialog).toContainText(text);
            }
        });

        test("без согласия привязка невозможна", async ({ page }) => {
            const dialog = await openAgreement(page);

            await expect(checkbox(dialog)).not.toBeChecked();
            await expect(bindButton(dialog)).toBeDisabled();

            expect(state.standaloneBindCalls).toBe(0);
        });

        test("согласие добровольное и не инициирует списание", async ({ page }) => {
            const dialog = await openAgreement(page);

            await checkbox(dialog).check();

            // Одного согласия недостаточно: нужен email.
            await expect(bindButton(dialog)).toBeDisabled();

            await dialog.getByLabel(
                /Email для уведомлений об оплате/
            ).fill("invalid-email");

            await expect(bindButton(dialog)).toBeDisabled();

            await dialog.getByLabel(
                /Email для уведомлений об оплате/
            ).fill("customer@example.test");

            await expect(bindButton(dialog)).toBeEnabled();

            expect(state.standaloneBindCalls).toBe(0);
            expect(state.bindCalls).toBe(0);

            await checkbox(dialog).uncheck();

            await expect(bindButton(dialog)).toBeDisabled();
        });

        test("при покупке Premium карта не привязывается", async ({ page }) => {
            const dialog = await openPremium(page);

            await expect(
                dialog.locator(".cc-card-agreement")
            ).toHaveCount(0);

            await expect(
                dialog.locator(".cc-payment-submit")
            ).toBeEnabled();

            await dialog.locator(".cc-payment-submit").click();

            await expect.poll(
                () => state.paymentBodies.length
            ).toBe(1);

            expect(state.paymentBodies[0]).toMatchObject({
                paymentMode: "redirect",
                agreementConfirmed: false,
            });

            expect(state.standaloneBindCalls).toBe(0);
        });

        test("закрытие шторки сбрасывает согласие", async ({ page }) => {
            let dialog = await openAgreement(page);

            await checkbox(dialog).check();

            await dialog.getByRole("button", {
                name: "Закрыть",
                exact: true,
            }).click();

            await expect(dialog).not.toBeVisible();

            dialog = await openAgreement(page);

            await expect(checkbox(dialog)).not.toBeChecked();
            await expect(bindButton(dialog)).toBeDisabled();

            expect(state.standaloneBindCalls).toBe(0);
        });

        test("клик внутри соглашения не закрывает шторку", async ({ page }) => {
            const dialog = await openAgreement(page);

            await dialog.getByText(
                /Назначение платежа/
            ).first().click();

            await expect(dialog).toBeVisible();

            expect(state.standaloneBindCalls).toBe(0);
        });

        test("закрытие через затемнение не создаёт привязку", async ({ page }) => {
            const dialog = await openAgreement(page);

            await checkbox(dialog).check();

            await page.locator(".cc-sheet-overlay")
                .filter({
                    has: page.locator(".cc-card-agreement"),
                })
                .click({
                    position: { x: 5, y: 5 },
                });

            await expect(dialog).not.toBeVisible();

            expect(state.standaloneBindCalls).toBe(0);
            expect(state.bindCalls).toBe(0);
        });

        test("после согласия открывает банковскую привязку", async ({ page }) => {
            const dialog = await openAgreement(page);

            await dialog.getByLabel(
                /Email для уведомлений об оплате/
            ).fill("customer@example.test");

            await checkbox(dialog).check();
            await bindButton(dialog).click();

            await expect.poll(
                () => state.standaloneBindCalls
            ).toBe(1);

            await expect.poll(
                () => state.paymentUrl
            ).toBe(
                "https://payment.example.test/bind-card"
            );

            expect(state.bindingBodies).toEqual([
                {
                    agreementConfirmed: true,
                    agreementVersion: "card-binding-v2",
                    notificationEmail: "customer@example.test",
                },
            ]);

            expect(state.bindCalls).toBe(0);
        });

        test("при неизвестном результате банка не повторяет оплату", async ({ page }) => {
            state.bindStatus = 503;

            const dialog = await openPremium(page);

            await dialog.locator(".cc-payment-submit").click();

            await expect.poll(
                () => state.bindCalls
            ).toBe(1);

            await expect(
                page.getByText(
                    /Не удалось проверить оплату/
                ).first()
            ).toBeVisible();

            expect(state.paymentUrl).toBeNull();
            expect(state.bindCalls).toBe(1);
            expect(state.standaloneBindCalls).toBe(0);
        });
    }
);
