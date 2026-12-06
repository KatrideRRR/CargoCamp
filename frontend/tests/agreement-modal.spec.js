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
    "http://localhost:3000";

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
        "**/api/payments/premium/intent/active",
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
        "**/api/payments/card/bind/create",
        async route => {
            state.standaloneBindCalls += 1;

            await route.fulfill({
                status: 409,
                json: { success: false },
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

    await expect(
        dialog.locator(".cc-card-agreement")
    ).toBeVisible();

    return dialog;
}

function getAgreementCheckbox(dialog) {
    return dialog.getByRole("checkbox", {
        name: /Я согласен с условиями списания средств/,
    });
}

function getSubmitButton(dialog) {
    return dialog.locator(".cc-payment-submit");
}

test.describe(
    "Согласие на сохранение карты при оплате",
    () => {
        let state;

        test.beforeEach(async ({ page }) => {
            state = await setupProfile(page);
        });

        test("соглашение не открывается автоматически", async ({ page }) => {
            await expect(
                unifiedPaymentDialog(page)
            ).toHaveCount(0);

            expect(state.bindCalls).toBe(0);
        });

        test("открывает соглашение внутри платёжной шторки", async ({ page }) => {
            const dialog = await openAgreement(page);

            await expect(dialog).toBeVisible();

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

        test("без согласия выполняется только разовая оплата", async ({ page }) => {
            const dialog = await openAgreement(page);

            await expect(
                getAgreementCheckbox(dialog)
            ).not.toBeChecked();

            expect(state.bindCalls).toBe(0);

            await getSubmitButton(dialog).click();

            await expect.poll(
                () => state.paymentBodies.length
            ).toBe(1);

            expect(state.paymentBodies[0]).toEqual(
                expect.objectContaining({
                    paymentMode: "redirect",
                    agreementConfirmed: false,
                })
            );

            expect(state.standaloneBindCalls).toBe(0);
        });

        test("согласие добровольное и не инициирует списание", async ({ page }) => {
            const dialog = await openAgreement(page);
            const checkbox = getAgreementCheckbox(dialog);

            await checkbox.check();
            await expect(checkbox).toBeChecked();

            expect(state.bindCalls).toBe(0);

            await checkbox.uncheck();
            await expect(checkbox).not.toBeChecked();

            expect(state.bindCalls).toBe(0);
        });

        test("отказ от сохранения карты не инициирует привязку", async ({ page }) => {
            const dialog = await openAgreement(page);

            await getAgreementCheckbox(dialog).check();
            await getAgreementCheckbox(dialog).uncheck();

            await getSubmitButton(dialog).click();

            await expect.poll(
                () => state.bindCalls
            ).toBe(1);

            expect(state.paymentBodies[0].paymentMode)
                .toBe("redirect");

            expect(state.paymentBodies[0].agreementConfirmed)
                .toBe(false);

            expect(state.standaloneBindCalls).toBe(0);
        });

        test("закрытие шторки сбрасывает согласие", async ({ page }) => {
            let dialog = await openAgreement(page);

            await getAgreementCheckbox(dialog).check();

            await dialog.getByRole("button", {
                name: "Закрыть",
                exact: true,
            }).click();

            await expect(dialog).not.toBeVisible();

            dialog = await openAgreement(page);

            await expect(
                getAgreementCheckbox(dialog)
            ).not.toBeChecked();

            expect(state.bindCalls).toBe(0);
        });

        test("клик внутри соглашения не закрывает шторку", async ({ page }) => {
            const dialog = await openAgreement(page);

            await dialog.getByText(
                /Назначение платежа/
            ).first().click();

            await expect(dialog).toBeVisible();

            expect(state.bindCalls).toBe(0);
        });

        test("закрытие через затемнение не создаёт платёж", async ({ page }) => {
            const dialog = await openAgreement(page);

            await getAgreementCheckbox(dialog).check();

            await page.locator(".cc-sheet-overlay")
                .filter({
                    has: page.locator(".cc-payment-sheet"),
                })
                .click({
                    position: { x: 5, y: 5 },
                });

            await expect(dialog).not.toBeVisible();

            expect(state.bindCalls).toBe(0);
        });

        test("после согласия создаёт покупку с сохранением карты", async ({ page }) => {
            const dialog = await openAgreement(page);

            await getAgreementCheckbox(dialog).check();
            await getSubmitButton(dialog).click();

            await expect.poll(
                () => state.bindCalls
            ).toBe(1);

            expect(state.paymentBodies[0]).toEqual(
                expect.objectContaining({
                    duration: "7d",
                    paymentMode: "redirect_bind",
                    agreementConfirmed: true,
                })
            );

            await expect.poll(
                () => state.paymentUrl
            ).toBe(
                "https://payment.example.test/premium"
            );

            expect(state.standaloneBindCalls).toBe(0);
        });

        test("при ошибке банка не повторяет списание автоматически", async ({ page }) => {
            state.bindStatus = 503;

            const dialog = await openAgreement(page);

            await getAgreementCheckbox(dialog).check();
            await getSubmitButton(dialog).click();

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
