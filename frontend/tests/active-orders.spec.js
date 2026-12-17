import { test, expect } from "./fixtures/safeTest";

import {
    mockOrderAssets,
} from "./utils/mockOrderAssets";
import { createMockJwt } from "./utils/mockAuthSession";

const FRONT_URL = "http://localhost:3100";

const testUser = {
    id: 1,
    username: "executor",
    role: "executor",
    phone: "+79786864118",
};

const customerUser = {
    id: 2,
    username: "Заказчик",
    rating: 4.5,
    phone: "+79780032978",
};

const regularOrder = {
    id: 101,
    description: "Привезти груз",
    address: "Улица Пушкина",
    paymentType: "cash",
    proposedSum: 500,
    creatorId: 2,
    executorId: 1,
    images: ["/test-image.jpg", "/test-image-2.jpg"],
    category: { name: "Грузы" },
    subcategory: { name: "Мебель" },
    service: { name: "Перевозка мебели" },
    coordinates: "55.7558,37.6176",
    createdAt: new Date().toISOString(),
    completedBy: [],
    status: "active",
    workStartedAt: "2026-07-01T10:00:00.000Z",
    contractPath: "contracts/test-contract.pdf",
    executorBeforePhotos: ["/before-1.jpg"],
    executorAfterPhotos: [],
    customerBeforePhotos: [],
    customerAfterPhotos: [],
};

async function setFakeAuthToken(page) {
    const fakeToken = createMockJwt(testUser);

    await page.addInitScript((token) => {
        localStorage.setItem("authToken", token);
    }, fakeToken);
}

async function setupFrontendMocks(page) {

    await page.route(
        "**/api/contracts/orders/*/documents",
        async (route) => {
            if (route.request().method() !== "GET") {
                return route.fallback();
            }

            await route.fulfill({
                status: 200,
                json: {
                    success: true,
                    eligible: false,
                    canCreate: false,
                    assignment: null,
                    addenda: [],
                    confirmations: [],
                },
            });
        }
    );


    await mockOrderAssets(page);

    page.on("pageerror", (error) => {
        console.log("[PAGE ERROR]", error.message);
    });

    page.on("console", (msg) => {
        const text = msg.text();

        if (
            text.includes("Ошибка") ||
            text.includes("error") ||
            text.includes("React") ||
            text.includes("CALL")
        ) {
            console.log(`[BROWSER ${msg.type()}]`, text);
        }
    });

    page.on("requestfailed", (request) => {
        console.log("[REQUEST FAILED]", request.url(), request.failure()?.errorText);
    });

    await page.route("**/api/orders/active-orders", async (route) => {
        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
                orders: [regularOrder],
                notifications: [
                    {
                        id: 1,
                        type: "new_message",
                        userId: testUser.id,
                        orderId: regularOrder.id,
                        isRead: false,
                    },
                ],
            }),
        });
    });

    await page.route("**/api/express/express-orders/me**", async (route) => {
        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
                success: true,
                orders: [],
            }),
        });
    });

    await page.route("**/api/auth/2", async (route) => {
        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify(customerUser),
        });
    });

    await page.route("**/api/auth/user/2", async (route) => {
        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify(customerUser),
        });
    });

    await page.route("**/api/auth/1", async (route) => {
        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify(testUser),
        });
    });

    await page.route("**/api/auth/user/1", async (route) => {
        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify(testUser),
        });
    });

    await page.route("**/api/disputes/order/**", async (route) => {
        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
                dispute: null,
            }),
        });
    });

    await page.route("**/test-image.jpg", async (route) => {
        await route.fulfill({
            status: 200,
            contentType: "image/jpeg",
            body: Buffer.from("fake-image-1"),
        });
    });

    await page.route("**/test-image-2.jpg", async (route) => {
        await route.fulfill({
            status: 200,
            contentType: "image/jpeg",
            body: Buffer.from("fake-image-2"),
        });
    });

    await page.route("**/before-1.jpg", async (route) => {
        await route.fulfill({
            status: 200,
            contentType: "image/jpeg",
            body: Buffer.from("fake-before-image"),
        });
    });

    /*
 * Неподписанные акты.
 *
 * Для тестов бронирования очередь пустая.
 */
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

    /*
     * Договоры-задания.
     *
     * Изолируем загрузку документов,
     * но не подменяем сам React-компонент.
     */
    await page.route(
        "**/api/contracts/assignments/summary",
        async (route) => {
            await route.fulfill({
                status: 200,
                json: {
                    success: true,
                    assignments: [],
                    acts: [],
                },
            });
        }
    );

    /*
 * =====================================================
 * CARGOCAMP — ACTIVE ORDERS E2E API MOCKS
 * =====================================================
 *
 * Все ответы искусственные.
 * Реальный backend не используется.
 */

// Профиль текущего пользователя.
    await page.route(
        "**/api/auth/profile",
        async (route) => {
            await route.fulfill({
                status: 200,
                json: {
                    ...testUser,
                    debt: 0,
                },
            });
        }
    );

// Задолженность исполнителя.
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

// Предложения по изменению условий заказа.
// Используем только номера наших тестовых заказов.
    for (const orderId of [101, 202]) {
        await page.route(
            `**/api/order-changes/order/${orderId}`,
            async (route) => {
                expect(
                    route.request().method()
                ).toBe("GET");

                await route.fulfill({
                    status: 200,
                    json: {
                        success: true,
                        changes: [],
                    },
                });
            }
        );
    }
}

async function openActiveOrdersPage(page) {
    await setFakeAuthToken(page);
    await setupFrontendMocks(page);

    await page.goto(`${FRONT_URL}/active-orders?platform=web`, {
        waitUntil: "domcontentloaded",
        timeout: 30000,
    });

    if (page.url().includes("/login")) {
        await page.screenshot({
            path: "active-orders-redirected-to-login.png",
            fullPage: true,
        });

        throw new Error(
            "После fake JWT всё равно произошёл редирект на /login. Нужно проверить роутер/PrivateRoute."
        );
    }

    await expect(page.getByRole("button", {
        name: "Я выполняю",
        exact: true,
    })).toBeVisible({
        timeout: 15000,
    });
}

function disputeModal(page) {
    return page.getByRole("dialog", {
        name: "Открыть спор",
        exact: true,
    });
}

async function clickDisputeSubmit(page) {
    await disputeModal(page)
        .locator(".dispute-submit-button")
        .click();
}

test.describe("ActiveOrdersPage", () => {
    test.beforeEach(async ({ page }) => {
        await openActiveOrdersPage(page);
    });

    test("отображает активный заказ исполнителя", async ({ page }) => {
        const performing = page.getByRole("button", {
            name: "Я выполняю",
            exact: true,
        });

        await expect(performing).toBeVisible();

        await expect(performing).toHaveAttribute(
            "aria-pressed",
            "true"
        );

        await expect(
            page.getByRole("button", {
                name: "Мои заказы выполняют",
                exact: true,
            })
        ).toBeVisible();

        const card = page.locator(
            ".cc-active-regular-card"
        ).first();

        await expect(card).toBeVisible();

        await expect(
            card.getByText("Заказ №101", {
                exact: true,
            })
        ).toBeVisible();

        await expect(
            card.locator(".cc-active-counterparty")
        ).toContainText(/Заказчик:\s*Заказчик/);

        await expect(
            card.locator(".cc-active-order-status")
        ).toHaveText("В работе");

        await expect(
            card.getByRole("button", {
                name: "Позвонить",
                exact: true,
            })
        ).toBeVisible();

        await expect(
            card.getByRole("button", {
                name: /Сообщение/i,
            })
        ).toBeVisible();

        await expect(
            card.getByRole("button", {
                name: "Изменение условий заказа",
                exact: true,
            })
        ).toBeVisible();

        await expect(
            card.getByRole("button", {
                name: "Договоры и документы",
                exact: true,
            })
        ).toBeVisible();

        // Детали и цена перенесены в отдельную шторку.

        await expect(
            page.locator(".cc-active-sheet-details")
        ).not.toBeVisible();

        await card.getByRole("button", {
            name: "Детали и стоимость",
            exact: true,
        }).click();

        const details = page.locator(
            ".cc-active-sheet-details"
        );

        await expect(details).toBeVisible();

        await expect(
            details.locator(".cc-active-task-address")
        ).toContainText("Улица Пушкина");

        await expect(
            details.locator(".cc-active-task-description")
        ).toContainText("Привезти груз");

        const price = details.locator(
            ".cc-active-agreed-price"
        );

        await expect(price).toContainText("500 ₽");
        await expect(price).toContainText("Наличные");

        await expect(
            details.locator(".image-stack img")
        ).toHaveCount(2);

        await expect(details).toContainText("Адрес выполнения");
        await expect(details).toContainText("Задача");
        await expect(details).toContainText("Стоимость работы");

        await page.getByRole("dialog", {
            name: "Детали и стоимость",
            exact: true,
        }).getByRole("button", {
            name: "Закрыть",
            exact: true,
        }).click();

        const photoSection = card.locator(
            ".cc-active-after-photos"
        );

        await expect(photoSection).toBeVisible();

        await expect(photoSection).toContainText(
            "Прикрепить фото после работы"
        );

        await expect(
            photoSection.locator('input[type="file"]')
        ).toHaveCount(1);

        await expect(
            card.locator(".work-photo-section")
        ).toHaveCount(0);
    });

    test("показывает бейдж непрочитанного сообщения", async ({ page }) => {
        await expect(page.getByRole("button", { name: /Сообщение/i })).toBeVisible();
        await expect(page.locator(".notification-badge-ios")).toHaveText("1");
    });

    test("клик по сообщению ведёт в чат обычного заказа", async ({ page }) => {
        await page.getByRole("button", { name: /Сообщение/i }).click();

        await expect(page).toHaveURL(/\/messages\/regular\/101$/);
    });

    test("открывает модальное окно с изображением заказа", async ({ page }) => {
        await page.locator(".cc-active-regular-card")
            .first()
            .getByRole("button", {
                name: "Детали и стоимость",
                exact: true,
            })
            .click();

        await page.locator(".cc-active-sheet-details")
            .locator(".image-stack")
            .click();

        await expect(page.locator(".custom-modal-image")).toBeVisible();

        await expect(page.locator(".custom-modal-image")).toHaveAttribute(
            "src",
            /test-image\.jpg/
        );
    });

    test("переключает изображения в модальном окне", async ({ page }) => {
        await page.locator(".cc-active-regular-card")
            .first()
            .getByRole("button", {
                name: "Детали и стоимость",
                exact: true,
            })
            .click();

        await page.locator(".cc-active-sheet-details")
            .locator(".image-stack")
            .click();

        await expect(page.locator(".custom-modal-image")).toHaveAttribute(
            "src",
            /test-image\.jpg/
        );

        await page.locator(".cc-active-image-overlay")
            .getByRole("button", {
                name: "Следующее изображение",
                exact: true,
            }).click();

        await expect(page.locator(".custom-modal-image")).toHaveAttribute(
            "src",
            /test-image-2\.jpg/
        );

        await page.locator(".cc-active-image-overlay")
            .getByRole("button", {
                name: "Предыдущее изображение",
                exact: true,
            }).click();

        await expect(page.locator(".custom-modal-image")).toHaveAttribute(
            "src",
            /test-image\.jpg/
        );
    });

    test("закрывает модальное окно изображения", async ({ page }) => {
        await page.locator(".cc-active-regular-card")
            .first()
            .getByRole("button", {
                name: "Детали и стоимость",
                exact: true,
            })
            .click();

        await page.locator(".cc-active-sheet-details")
            .locator(".image-stack")
            .click();

        await expect(page.locator(".custom-modal-image")).toBeVisible();

        await page.locator(".cc-active-image-overlay")
            .locator(".custom-close-button").click();

        await expect(page.locator(".custom-modal-image")).not.toBeVisible();
    });

    test(
        "кнопка Позвонить получает телефон и нормализует номер",
        async ({ page }) => {
            let phoneRequests = 0;

            let rawPhone =
                "8 (978) 003-29-78";

            await page.route(
                "**/api/auth/user/2",
                async (route) => {
                    expect(
                        route.request().method()
                    ).toBe("GET");

                    phoneRequests++;

                    await route.fulfill({
                        status: 200,

                        json: {
                            ...customerUser,
                            phone: rawPhone,
                        },
                    });
                }
            );

            // Перехватываем только открытие
            // внешнего протокола tel:.
            //
            // Получение телефона и нормализация
            // выполняются настоящим кодом приложения.

            await page.evaluate(() => {
                window.__phoneLinks = [];

                document.addEventListener(
                    "click",
                    (event) => {
                        const link = event.target.closest("a");

                        if (
                            link &&
                            link.getAttribute("href")
                                ?.startsWith("tel:")
                        ) {
                            event.preventDefault();

                            window.__phoneLinks.push(
                                decodeURIComponent(
                                    link.getAttribute("href")
                                )
                            );
                        }
                    },
                    true
                );
            });

            const button = page.getByRole(
                "button",
                {
                    name: /^Позвонить$/,
                }
            );

            await expect(button).toBeVisible();

            for (const [index, phone] of [
                "8 (978) 003-29-78",
                "9780032978",
                "+7 978 003-29-78",
            ].entries()) {
                rawPhone = phone;

                await button.click();

                await expect.poll(
                    () => page.evaluate(
                        () => window.__phoneLinks.length
                    )
                ).toBe(index + 1);

                const links = await page.evaluate(
                    () => window.__phoneLinks
                );

                expect(links[index]).toBe(
                    "tel:+79780032978"
                );

                expect(phoneRequests).toBe(
                    index + 1
                );
            }
        }
    );

    test("кнопка Маршрут открывает Яндекс.Навигатор", async ({ page }) => {
        await page.evaluate(() => {
            window.__openedUrl = null;

            window.confirm = () => true;

            window.open = (url) => {
                window.__openedUrl = String(url);

                return {
                    closed: false,
                    focus() {},
                };
            };
        });

        const routeButton = page.getByRole("button", {
            name: /^Маршрут$/,
        });

        await expect(routeButton).toBeVisible();
        await expect(routeButton).toBeEnabled();

        await routeButton.click();

        await expect
            .poll(
                () => page.evaluate(() => window.__openedUrl),
                {
                    timeout: 10000,
                }
            )
            .toContain("https://yandex.ru/navi/");

        const openedUrl = await page.evaluate(
            () => window.__openedUrl
        );

        expect(openedUrl).toContain("55.7558");
        expect(openedUrl).toContain("37.6176");
    });

    test("открывает модалку спора", async ({ page }) => {
        await page.getByRole("button", { name: /Открыть спор/i }).click();

        const modal = disputeModal(page);

        await expect(modal).toBeVisible();
        await expect(modal.getByText("Заказ №101")).toBeVisible();

        await expect(
            modal.getByRole("textbox", {
                name: "Что случилось?",
            })
        ).toBeVisible();

        await expect(
            modal.locator(".dispute-submit-button")
        ).toBeDisabled();
    });

    test("закрывает модалку спора", async ({ page }) => {
        await page.getByRole("button", { name: /Открыть спор/i }).click();

        const modal = disputeModal(page);

        await expect(modal).toBeVisible();

        await page.getByRole("dialog", {
            name: "Открыть спор",
            exact: true,
        }).getByRole("button", {
            name: "Закрыть",
            exact: true,
        }).click();

        await expect(modal).not.toBeVisible();
    });

    test("не отправляет спор без описания", async ({ page }) => {
        let disputeOpenCalled = false;

        await page.route("**/api/disputes/open", async (route) => {
            disputeOpenCalled = true;

            await route.fulfill({
                status: 400,
                contentType: "application/json",
                body: JSON.stringify({
                    message: "Не должно было отправиться",
                }),
            });
        });

        await page.getByRole("button", { name: /Открыть спор/i }).click();

        const modal = disputeModal(page);

        await expect(modal).toBeVisible();

        const submit = modal.locator(
            ".dispute-submit-button"
        );

        await expect(submit).toBeDisabled();

        await modal.getByRole("textbox", {
            name: "Что случилось?",
        }).fill("   ");

        await expect(submit).toBeDisabled();

        expect(disputeOpenCalled).toBe(false);

        await expect(modal).toBeVisible();
    });

    test("отправляет спор", async ({ page }) => {
        let disputeRequestBody = null;
        let disputeContentType = null;

        const alertMessages = [];

        await page.route(
            "**/api/disputes/open",
            async (route) => {
                const request = route.request();

                expect(request.method()).toBe("POST");

                disputeRequestBody =
                    request.postData();

                disputeContentType =
                    request.headers()["content-type"];

                await route.fulfill({
                    status: 200,
                    json: {
                        dispute: {
                            id: 555,
                            orderId: 101,
                            orderType: "regular",
                            status: "open",
                            reasonCode: "poor_quality",
                            reason:
                                "Работа выполнена плохо",
                            description:
                                "Исполнитель повредил груз",
                        },
                    },
                });
            }
        );

        page.on("dialog", async (dialog) => {
            if (dialog.type() === "alert") {
                alertMessages.push(
                    dialog.message()
                );
            }

            await dialog.accept();
        });

        await page.getByRole(
            "button",
            {
                name: /Открыть спор/i,
            }
        ).click();

        const modal = disputeModal(page);

        await expect(modal).toBeVisible();

        await modal.getByRole("textbox", {
            name: "Что случилось?",
        }).fill("Исполнитель повредил груз");

        await expect(
            modal.locator(".dispute-submit-button")
        ).toBeEnabled();

        await clickDisputeSubmit(page);

        // Ожидаем фактическую отправку формы.
        await expect
            .poll(() => disputeRequestBody)
            .not.toBeNull();

        expect(disputeContentType).toContain(
            "multipart/form-data"
        );

        /*
         * Проверяем фактические поля FormData.
         * Границу multipart не фиксируем:
         * браузер формирует её самостоятельно.
         */
        expect(disputeRequestBody).toMatch(
            /name="orderId"\r?\n\r?\n101/
        );

        expect(disputeRequestBody).toMatch(
            /name="orderType"\r?\n\r?\nregular/
        );

        expect(disputeRequestBody).toMatch(
            /name="reasonCode"\r?\n\r?\nother/
        );

        expect(disputeRequestBody).toMatch(
            /name="reason"\r?\n\r?\nИсполнитель повредил груз/
        );

        expect(disputeRequestBody).toMatch(
            /name="description"\r?\n\r?\nИсполнитель повредил груз/
        );

        await expect
            .poll(() =>
                alertMessages.some((message) =>
                    message.includes(
                        "Обращение успешно отправлено"
                    )
                )
            )
            .toBe(true);

        await expect(
            disputeModal(page)
        ).not.toBeVisible();

        // Проверяем исправленное отображение спора.
        await expect(
            page.locator(".dispute-status-badge")
        ).toHaveCount(0);

        await expect(
            page.locator(".dispute-button")
        ).toHaveText("Спор открыт");

        await expect(
            page.locator(".dispute-button")
        ).toHaveClass(/cc-dispute-state-open/);
    });

    test(
        "завершает заказ после подтверждения",
        async ({ page }) => {
            let completionConfirmed = false;
            let completeRequestBody = null;

            const alertMessages = [];

            /*
             * До подтверждения исполнитель
             * ещё не отметил завершение.
             *
             * После подтверждения заказ
             * ожидает вторую сторону.
             */
            await page.route(
                "**/api/orders/active-orders",
                async (route) => {
                    await route.fulfill({
                        status: 200,
                        json: {
                            orders: [
                                {
                                    ...regularOrder,

                                    completedBy:
                                        completionConfirmed
                                            ? [1]
                                            : [],

                                    status: "active",
                                },
                            ],

                            notifications: [],
                        },
                    });
                }
            );

            await page.route(
                "**/api/orders/complete/101",
                async (route) => {
                    const request =
                        route.request();

                    expect(request.method()).toBe(
                        "POST"
                    );

                    completeRequestBody =
                        request.postDataJSON();

                    completionConfirmed = true;

                    await route.fulfill({
                        status: 200,
                        json: {
                            ...regularOrder,

                            completedBy: [1],

                            status: "active",

                            completionPhase:
                                "awaiting_other",
                        },
                    });
                }
            );

            page.on("dialog", async (dialog) => {
                if (dialog.type() === "alert") {
                    alertMessages.push(
                        dialog.message()
                    );
                }

                await dialog.accept();
            });

            // Открываем форму завершения.
            await page.getByRole(
                "button",
                {
                    name: /^Завершить$/,
                }
            ).click();

            const modal = page.locator(
                ".cc-active-completion-sheet"
            ).filter({
                has: page.locator(
                    ".completion-work-modal__content"
                ),
            });

            await expect(modal).toBeVisible();

            await expect(
                page.getByRole("dialog", {
                    name: "Завершение работы",
                    exact: true,
                })
            ).toBeVisible();

            // Исполнитель получил оплату.
            await modal.getByLabel(
                "Да, полностью"
            ).check();

            await expect(
                modal.getByLabel(
                    "Да, полностью"
                )
            ).toBeChecked();

            // Подтверждение находится в фиксированном
            // footer, а не в прокручиваемом содержимом.

            const footer = modal.locator(
                ".cc-sheet__footer"
            );

            const complete = footer.getByRole(
                "button",
                {
                    name: "Завершить работу",
                    exact: true,
                }
            );

            await expect(complete).toBeVisible();
            await expect(complete).toBeInViewport();
            await expect(complete).toBeEnabled();

            await expect(
                modal.locator(".cc-sheet__body")
                    .getByRole("button", {
                        name: "Завершить работу",
                        exact: true,
                    })
            ).toHaveCount(0);

            await complete.click();

            // Проверяем отправку.
            await expect
                .poll(() => completeRequestBody)
                .not.toBeNull();

            expect(completeRequestBody).toEqual({
                completion: {
                    workConfirmed: true,

                    qualityDecision: null,
                    remarks: null,

                    payoutAuthorized: false,

                    cashStatus: "full",
                    cashAmountKopecks: null,
                },
            });

            // Исполнитель подтвердил завершение.
            await expect(
                page.getByText(
                    "Вы подтвердили завершение.",
                    {
                        exact: true,
                    }
                )
            ).toBeVisible();

            // Ожидаем второго участника.
            await expect(
                page.getByRole("button", {
                    name: /Ждём подтверждения/i,
                })
            ).toBeDisabled();

            await expect(
                page.getByRole("button", {
                    name: /Напомнить/i,
                })
            ).toBeVisible();

            await expect
                .poll(() =>
                    alertMessages.some((message) =>
                        message.includes(
                            "Ваше подтверждение сохранено"
                        )
                    )
                )
                .toBe(true);
        }
    );

    test("отправляет напоминание, если пользователь уже подтвердил завершение", async ({ page }) => {
        await page.route("**/api/orders/active-orders", async (route) => {
            await route.fulfill({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify({
                    orders: [
                        {
                            ...regularOrder,
                            completedBy: [1],
                            status: "active",
                        },
                    ],
                    notifications: [],
                }),
            });
        });

        await page.route("**/api/orders/101/remind-complete", async (route) => {
            expect(route.request().method()).toBe("POST");

            await route.fulfill({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify({
                    success: true,
                }),
            });
        });

        await page.reload();

        await expect(page.getByText("Вы подтвердили завершение.")).toBeVisible();


        const [dialogMessage] = await Promise.all([
            page.waitForEvent("dialog").then(async (dialog) => {
                const message = dialog.message();

                await dialog.accept();

                return message;
            }),

            page.getByRole("button", {
                name: /Напомнить/i,
            }).click(),
        ]);

        expect(dialogMessage).toContain(
            "Напоминание отправлено"
        );

    });

    test(
        "исполнитель видит фото до работы без возможности повторной загрузки",
        async ({ page }) => {
            const card = page.locator(
                ".order-card"
            ).first();

            const photoSection = card.locator(
                ".cc-active-after-photos"
            );

            await expect(photoSection).toBeVisible();

            await expect(
                photoSection.locator('input[type="file"]')
            ).toHaveCount(1);

            await expect(
                photoSection.locator('input[type="file"]')
            ).toHaveAttribute(
                "aria-label",
                "Загрузить фото после работы"
            );

            await expect(
                card.locator(".work-photo-section")
            ).toHaveCount(0);

            await card.getByRole("button", {
                name: "Детали и стоимость",
                exact: true,
            }).click();

            await expect(
                page.locator(
                    ".cc-active-sheet-details .image-stack img"
                )
            ).toHaveCount(2);
        }
    );

    test(
        "исполнитель загружает фото после работы",
        async ({ page }) => {
            let uploadRequest = null;
            const alerts = [];

            await page.route(
                "**/api/orders/101/executor-after-photos",
                async (route) => {
                    uploadRequest = route.request();

                    await route.fulfill({
                        status: 200,
                        json: {
                            success: true,
                            executorAfterPhotos: [
                                "/uploads/orders/order_101/executor_after_1.jpg",
                            ],
                        },
                    });
                }
            );

            page.on("dialog", async (dialog) => {
                if (dialog.type() === "alert") {
                    alerts.push(dialog.message());
                }

                await dialog.accept();
            });

            const input = page.locator(
                '.cc-active-after-photos input[type="file"]'
            );

            await expect(input).toHaveCount(1);

            await input.setInputFiles({
                name: "after.jpg",
                mimeType: "image/jpeg",
                buffer: Buffer.from("fake-after-image"),
            });

            await expect
                .poll(() => uploadRequest)
                .not.toBeNull();

            expect(uploadRequest.method()).toBe("POST");

            expect(
                uploadRequest.headers()["content-type"]
            ).toContain("multipart/form-data");

            expect(
                uploadRequest.postData()
            ).toContain('filename="after.jpg"');

            await expect
                .poll(() =>
                    alerts.some((message) =>
                        message.includes(
                            "Фотография успешно загружена"
                        )
                    )
                )
                .toBe(true);
        }
    );

    test(
        "заказчик видит исходные фото без кнопки загрузки рабочих фото",
        async ({ page }) => {
            await page.route(
                "**/api/orders/active-orders",
                async (route) => {
                    await route.fulfill({
                        status: 200,
                        json: {
                            orders: [
                                {
                                    ...regularOrder,
                                    creatorId: 1,
                                    executorId: 2,
                                },
                            ],
                            notifications: [],
                        },
                    });
                }
            );

            await page.reload();

            await page.getByRole(
                "button",
                {
                    name: "Мои заказы выполняют",
                }
            ).click();

            const card = page.locator(
                ".order-card"
            ).first();

            await expect(card).toBeVisible();

            await expect(
                card.locator(".cc-active-after-photos")
            ).toHaveCount(0);

            await card.getByRole("button", {
                name: "Детали и стоимость",
                exact: true,
            }).click();

            await expect(
                page.locator(
                    ".cc-active-sheet-details .image-stack img"
                )
            ).toHaveCount(2);

            await expect(
                card.locator(".work-photo-section")
            ).toHaveCount(0);
        }
    );

    test("переключает вкладку на созданные заказы", async ({ page }) => {
        await page.getByRole("button", { name: /Мои заказы выполняют/i }).click();

        await expect(
            page.getByRole("button", {
                name: "Мои заказы выполняют",
                exact: true,
            })
        ).toHaveAttribute("aria-pressed", "true");

        await expect(page.getByText("Нет активных заказов.")).toBeVisible();
    });

    test("если backend вернул ошибку, показывает сообщение об ошибке", async ({ page }) => {
        await page.route("**/api/orders/active-orders", async (route) => {
            await route.fulfill({
                status: 500,
                contentType: "application/json",
                body: JSON.stringify({
                    message: "Server error",
                }),
            });
        });

        await page.reload();

        await expect(page.getByText("Не удалось загрузить заказы.")).toBeVisible();
    });

    test(
        "заказчик подтверждает наличную приёмку без гарантийной выплаты",
        async ({ page }) => {
            const order = {
                ...regularOrder,
                creatorId: 1,
                executorId: 2,
                completedBy: [2],
            };

            await page.route(
                "**/api/orders/active-orders",
                async (route) => {
                    await route.fulfill({
                        status: 200,
                        json: {
                            orders: [order],
                            notifications: [],
                        },
                    });
                }
            );

            let requestBody = null;

            await page.route(
                "**/api/orders/complete/101",
                async (route) => {
                    requestBody =
                        route.request().postDataJSON();

                    await route.fulfill({
                        status: 200,
                        json: {
                            ...order,
                            completedBy: [1, 2],
                            completionPhase: "awaiting_other",
                        },
                    });
                }
            );

            page.on("dialog", async (dialog) => {
                await dialog.accept();
            });

            await page.reload();

            await page.getByRole("button", {
                name: "Мои заказы выполняют",
            }).click();

            await page.getByRole("button", {
                name: "Подтвердить завершение",
                exact: true,
            }).click();

            const modal = page.locator(
                ".cc-active-completion-sheet"
            ).filter({
                has: page.locator(
                    ".completion-work-modal__content"
                ),
            });

            await expect(modal).toBeVisible();

            // Гарантийная выплата не относится к наличным.
            await expect(
                modal.locator(".completion-guarantee-info")
            ).toHaveCount(0);

            await modal.getByLabel(
                "Принимаю работу без замечаний"
            ).check();

            await modal.getByLabel(
                "Да, полностью"
            ).check();

            await modal.getByRole("button", {
                name: "Принять и завершить",
                exact: true,
            }).click();

            await expect.poll(
                () => requestBody
            ).not.toBeNull();

            expect(requestBody).toEqual({
                completion: {
                    workConfirmed: true,
                    qualityDecision: "accepted",
                    remarks: null,
                    payoutAuthorized: false,
                    cashStatus: "full",
                    cashAmountKopecks: null,
                },
            });
        }
    );

    test(
        "заказчик отправляет замечания и частичную оплату",
        async ({ page }) => {
            const order = {
                ...regularOrder,
                creatorId: 1,
                executorId: 2,
                completedBy: [2],
            };

            await page.route(
                "**/api/orders/active-orders",
                async (route) => {
                    await route.fulfill({
                        status: 200,
                        json: {
                            orders: [order],
                            notifications: [],
                        },
                    });
                }
            );

            const requests = [];
            const alerts = [];

            await page.route(
                "**/api/orders/complete/101",
                async (route) => {
                    requests.push(
                        route.request().postDataJSON()
                    );

                    await route.fulfill({
                        status: 200,
                        json: {
                            ...order,
                            status: "active",
                            completedBy: [1, 2],
                            completionPhase: "needs_correction",
                        },
                    });
                }
            );

            page.on("dialog", async (dialog) => {
                if (dialog.type() === "alert") {
                    alerts.push(dialog.message());
                }

                await dialog.accept();
            });

            await page.reload();

            await page.getByRole("button", {
                name: "Мои заказы выполняют",
            }).click();

            await page.getByRole("button", {
                name: "Подтвердить завершение",
            }).first().click();

            const modal = page.locator(
                ".cc-active-completion-sheet"
            ).filter({
                has: page.locator(
                    ".completion-work-modal__content"
                ),
            });

            await modal.getByLabel(
                "Есть замечания к выполненной работе"
            ).check();

            await modal.getByPlaceholder(
                "Опишите замечания"
            ).fill("Плохо");

            await modal.getByLabel("Частично").check();

            await modal.getByPlaceholder(
                "Оплаченная сумма, ₽"
            ).fill("150,25");

            await expect(
                modal.getByRole("button", {
                    name: "Отправить замечания",
                    exact: true,
                })
            ).toBeDisabled();

            expect(requests).toHaveLength(0);

            await modal.getByPlaceholder(
                "Опишите замечания"
            ).fill(
                "Исполнитель повредил корпус шкафа при перевозке."
            );

            await expect(
                modal.getByRole("button", {
                    name: "Отправить замечания",
                    exact: true,
                })
            ).toBeEnabled();

            await modal.getByRole("button", {
                name: "Отправить замечания",
                exact: true,
            }).click();

            await expect.poll(
                () => requests.length
            ).toBe(1);

            expect(requests[0]).toEqual({
                completion: {
                    workConfirmed: true,
                    qualityDecision: "remarks",
                    remarks:
                        "Исполнитель повредил корпус шкафа при перевозке.",
                    payoutAuthorized: false,
                    cashStatus: "partial",
                    cashAmountKopecks: 15025,
                },
            });

            await expect.poll(
                () => alerts.some((message) =>
                    message.includes(
                        "Заказ остаётся в работе"
                    )
                )
            ).toBe(true);
        }
    );

    async function openCorrectionScenario(
        page,
        {
            customerView = false,
            phase = "needs_correction",
        } = {}
    ) {
        const state = {
            order: {
                ...regularOrder,
                creatorId: customerView ? 1 : 2,
                executorId: customerView ? 2 : 1,
                status: "active",
                completedBy: [1, 2],
                completionPhase: phase,
                completionRemarks:
                    "При перевозке повреждён корпус шкафа.",
            },

            requests: [],
        };

        await page.route(
            "**/api/orders/active-orders",
            async (route) => {
                await route.fulfill({
                    status: 200,
                    json: {
                        orders: state.order
                            ? [state.order]
                            : [],
                        notifications: [],
                    },
                });
            }
        );

        await page.route(
            "**/api/orders/101/corrections/submit",
            async (route) => {
                const body = route.request().postDataJSON();

                state.requests.push({
                    type: "submit",
                    body,
                });

                state.order = {
                    ...state.order,
                    completionPhase: "awaiting_review",
                };

                await route.fulfill({
                    status: 200,
                    json: {
                        success: true,
                        phase: "awaiting_review",
                    },
                });
            }
        );

        await page.route(
            "**/api/orders/101/corrections/review",
            async (route) => {
                const body = route.request().postDataJSON();

                state.requests.push({
                    type: "review",
                    body,
                });

                if (body.decision === "accepted") {
                    state.order = null;

                    await route.fulfill({
                        status: 200,
                        json: {
                            ...regularOrder,
                            creatorId: 1,
                            executorId: 2,
                            completedBy: [1, 2],
                            status: "completed",
                            completionPhase: "completed",

                            completionAct: {
                                id: 601,
                                orderId: 101,
                                type: "verified_completion_act",
                                version: 1,
                                status: "draft",
                                documentNumber:
                                    "CC-ACT-101-V1",
                                documentHash:
                                    "a".repeat(64),
                            },

                            documentPending: false,
                        },
                    });

                    return;
                }

                state.order = {
                    ...state.order,
                    completionPhase: "needs_correction",
                };

                await route.fulfill({
                    status: 200,
                    json: {
                        success: true,
                        phase: "needs_correction",
                    },
                });
            }
        );

        // При окончательном завершении автоматически
        // открывается компонент подписания акта.
        await page.route(
            "**/api/contracts/signing/601/status",
            async (route) => {
                await route.fulfill({
                    status: 200,
                    json: {
                        success: true,
                        enabled: true,
                        accepted: true,
                        identitiesValid: true,
                        signingMethod: "sms",
                        mySigned: false,
                        otherSigned: false,
                        blockedReason: null,
                        contractStatus: "draft",
                        canSign: false,
                        pendingChallenge: null,
                    },
                });
            }
        );

        page.on("dialog", async (dialog) => {
            await dialog.accept();
        });

        await page.reload();

        if (customerView) {
            await page.getByRole("button", {
                name: "Мои заказы выполняют",
            }).click();
        }

        await expect(
            page.locator(".order-card").first()
        ).toBeVisible();

        return state;
    }


    test(
        "исполнитель отправляет исправления заказчику",
        async ({ page }) => {
            const state = await openCorrectionScenario(page);

            await page.getByRole("button", {
                name: "Исправления выполнены",
            }).click();

            const modal = page.locator(
                ".cc-active-completion-sheet"
            ).filter({
                has: page.locator(
                    ".completion-work-modal__content"
                ),
            });

            await expect(
                modal.locator(".completion-work-modal__title").filter({ hasText: "Устранение замечаний" })
            ).toBeVisible();

            await expect(modal).toContainText(
                "При перевозке повреждён корпус шкафа."
            );

            const confirm = modal.getByRole("button", {
                name: "Подтвердить",
            });

            await expect(confirm).toBeDisabled();

            await modal.getByPlaceholder(
                "Расскажите, что исправлено"
            ).fill(
                "Повреждённая деталь заменена и проверена."
            );

            await expect(confirm).toBeEnabled();

            await confirm.click();

            await expect.poll(
                () => state.requests.length
            ).toBe(1);

            expect(state.requests[0]).toEqual({
                type: "submit",
                body: {
                    comment:
                        "Повреждённая деталь заменена и проверена.",
                },
            });

            await expect(
                page.getByText("Ожидаем решения заказчика")
            ).toBeVisible();
        }
    );

    test(
        "заказчик возвращает исправления на доработку",
        async ({ page }) => {
            const state = await openCorrectionScenario(
                page,
                {
                    customerView: true,
                    phase: "awaiting_review",
                }
            );

            await page.getByRole("button", {
                name: "Проверить исправления",
            }).click();

            const modal = page.locator(
                ".cc-active-completion-sheet"
            ).filter({
                has: page.locator(
                    ".completion-work-modal__content"
                ),
            });

            await expect(
                modal.locator(".completion-work-modal__title").filter({ hasText: "Проверка исправлений" })
            ).toBeVisible();

            await modal.getByLabel(
                "Остались недостатки"
            ).check();

            const confirm = modal.getByRole("button", {
                name: "Подтвердить",
            });

            await expect(confirm).toBeDisabled();

            await modal.getByPlaceholder(
                "Какие замечания остались?"
            ).fill(
                "Дверца шкафа по-прежнему закрывается неправильно."
            );

            await expect(confirm).toBeEnabled();

            await confirm.click();

            await expect.poll(
                () => state.requests.length
            ).toBe(1);

            expect(state.requests[0]).toEqual({
                type: "review",
                body: {
                    decision: "rejected",
                    comment:
                        "Дверца шкафа по-прежнему закрывается неправильно.",
                },
            });

            await expect(
                page.getByText(
                    "Ожидаем исправления от исполнителя"
                )
            ).toBeVisible();
        }
    );

    test(
        "заказчик принимает исправления и скачивает акт из истории",
        async ({ page }) => {
            const state = await openCorrectionScenario(
                page,
                {
                    customerView: true,
                    phase: "awaiting_review",
                }
            );

            await page.getByRole("button", {
                name: "Проверить исправления",
            }).click();

            const modal = page.locator(
                ".cc-active-completion-sheet"
            ).filter({
                has: page.locator(
                    ".completion-work-modal__content"
                ),
            });

            await modal.getByLabel(
                "Исправления приняты, замечаний больше нет"
            ).check();

            await modal.getByRole("button", {
                name: "Подтвердить",
            }).click();

            await expect.poll(
                () => state.requests.length
            ).toBe(1);

            expect(state.requests[0]).toEqual({
                type: "review",
                body: {
                    decision: "accepted",
                    comment: "",
                },
            });

            // Заказ удалён из списка активных.
            await expect(
                page.locator(".order-card")
            ).toHaveCount(0);


            const success = page.getByRole("dialog", {
                name: "Заказ успешно завершён",
                exact: true,
            });

            await expect(success).toBeVisible();

            await expect(success).toContainText(
                "Заказ №101 выполнен."
            );

            await expect(success).toContainText(
                "500 ₽"
            );

            await success.locator(
                ".cc-sheet__close"
            ).click();

            await expect(success).toBeHidden();

            const completedOrder = {
                ...regularOrder,
                creatorId: 1,
                executorId: 2,
                status: "completed",
                completionPhase: "completed",
                completedBy: [1, 2],
                completedAt: new Date().toISOString(),
            };

            await page.route(
                "**/api/orders/completed/1",
                async route => {
                    await route.fulfill({
                        status: 200,
                        json: [completedOrder],
                    });
                }
            );

            await page.route(
                "**/api/auth/reviews/my",
                async route => {
                    await route.fulfill({
                        status: 200,
                        json: {
                            reviews: [],
                        },
                    });
                }
            );

            await page.route(
                "**/api/contracts/assignments/summary",
                async route => {
                    await route.fulfill({
                        status: 200,
                        json: {
                            success: true,
                            assignments: [],
                            acts: [{
                                id: 601,
                                orderId: 101,
                                type: "verified_completion_act",
                                version: 1,
                                status: "draft",
                                documentNumber: "CC-ACT-101-V1",
                                documentHash: "a".repeat(64),
                            }],
                        },
                    });
                }
            );

            const pdf = createTestPdf();

            let actDownloads = 0;

            await page.route(
                "**/api/contracts/601/file",
                async route => {
                    expect(route.request().method()).toBe("GET");

                    actDownloads++;

                    await route.fulfill({
                        status: 200,
                        contentType: "application/pdf",
                        body: pdf,
                    });
                }
            );

            await page.goto(
                `${FRONT_URL}/orders-history/1?platform=web`,
                {
                    waitUntil: "domcontentloaded",
                }
            );

            await page.getByRole("button", {
                name: "Заказ №101, подробности",
                exact: true,
            }).click();

            const details = page.getByRole("dialog", {
                name: "Заказ №101",
                exact: true,
            });

            await expect(details).toBeVisible();

            const documents = details.locator(
                ".cc-history-documents"
            );

            await expect(documents).toHaveCount(1);

            await documents.locator("summary").click();

            const act = documents.locator(
                ".cc-completion-act"
            );

            await expect(act).toBeVisible();

            await expect(act).toContainText(
                "CC-ACT-101-V1"
            );

            await expect(
                act.locator(".cc-va-status")
            ).toHaveText("Проект");

            const download = page.waitForEvent("download");

            await act.getByRole("button", {
                name: "Скачать акт (PDF)",
                exact: true,
            }).click();

            const file = await download;

            expect(file.suggestedFilename()).toBe(
                "verified_act_601_v1.pdf"
            );

            expect(await file.failure()).toBeNull();
            expect(actDownloads).toBe(1);
        }
    );


});

// ============================================================
// CARGOCAMP — REGULAR RESERVATIONS E2E
// ============================================================

const reservedOrder = {
    ...regularOrder,

    id: 202,

    description: "Следующая перевозка",
    address: "Симферополь, улица Киевская, 10",

    status: "reserved",

    proposedSum: 1800,
    finalPriceKopecks: 180000,

    creatorId: 2,
    executorId: 1,

    reservationSourceOrderId: 101,
    reservationSourceCompleted: false,

    reservationAvailableAt:
        "2035-04-12T18:30:00.000Z",

    workStartedAt: null,
    completedBy: [],

    contractPath: null,

    images: [],
    executorBeforePhotos: [],
    executorAfterPhotos: [],
    customerBeforePhotos: [],
    customerAfterPhotos: [],
};

/*
 * Создаём полностью искусственное состояние
 * двух заказов.
 */
async function openReservationScenario(
    page,
    {
        busy = true,
        customerView = false,
        activationError = false,
    } = {}
) {
    await setFakeAuthToken(page);
    await setupFrontendMocks(page);

    const reservation = {
        ...reservedOrder,

        creatorId: customerView ? 1 : 2,
        executorId: customerView ? 2 : 1,

        reservationSourceCompleted: !busy,
    };

    const state = {
        orders: busy
            ? [
                regularOrder,
                reservation,
            ]
            : [reservation],

        activationCalls: 0,
        cancellationCalls: 0,
    };

    /*
     * GET активных и забронированных заказов.
     */
    await page.route(
        "**/api/orders/active-orders",
        async (route) => {
            await route.fulfill({
                status: 200,
                json: {
                    orders: state.orders,
                    notifications: [],
                },
            });
        }
    );

    /*
     * Активация бронирования.
     */
    await page.route(
        "**/api/orders/202/activate-reservation",
        async (route) => {
            state.activationCalls++;

            if (activationError) {
                await route.fulfill({
                    status: 409,
                    json: {
                        message:
                            "Предыдущий заказ ещё не завершён",
                    },
                });

                return;
            }

            state.orders = [
                {
                    ...reservation,

                    status: "active",

                    reservationSourceCompleted: true,

                    workStartedAt:
                        "2035-04-12T18:30:00.000Z",
                },
            ];

            await route.fulfill({
                status: 200,
                json: {
                    success: true,
                    orderId: 202,
                    status: "active",
                },
            });
        }
    );

    /*
     * Отмена бронирования.
     */
    await page.route(
        "**/api/orders/202/cancel-reservation",
        async (route) => {
            state.cancellationCalls++;

            state.orders = state.orders.filter(
                (order) => order.id !== 202
            );

            await route.fulfill({
                status: 200,
                json: {
                    success: true,
                },
            });
        }
    );

    const view = customerView
        ? "created"
        : "performing";

    await page.goto(
        `${FRONT_URL}/active-orders?platform=web&view=${view}`,
        {
            waitUntil: "domcontentloaded",
        }
    );

    await expect(
        page.getByRole("button", { name: "Я выполняю", exact: true })
    ).toBeVisible();

    await expect(
        page.locator(".cc-reserved-order")
    ).toHaveCount(1);

    return state;
}

/*
 * Раскрываем карточку бронирования.
 */
async function expandReservation(page) {
    const card = page.locator(
        ".cc-reserved-order"
    );

    await card.locator("summary").click();

    await expect(
        card.locator(".cc-reserved-content")
    ).toBeVisible();

    return card;
}

// ============================================================
// TESTS
// ============================================================

test.describe(
    "ActiveOrdersPage — бронирование следующего заказа",
    () => {

        // ------------------------------------------------
        // 1. АКТИВНЫЙ + ЗАБРОНИРОВАННЫЙ
        // ------------------------------------------------

        test(
            "показывает активный и забронированный заказ",
            async ({ page }) => {
                await openReservationScenario(page, {
                    busy: true,
                });

                await expect(
                    page.locator(".cc-active-regular-card")
                        .filter({
                            hasText: "Заказ №101",
                        })
                ).toBeVisible();

                await expect(
                    page.locator(".cc-active-regular-card")
                        .filter({
                            hasText: "Заказ №101",
                        })
                        .locator(".cc-active-order-status")
                ).toHaveText("В работе");

                const card =
                    await expandReservation(page);

                await expect(card).toContainText(
                    "Заказ №202"
                );

                await expect(card).toContainText(
                    "Ожидает освобождения"
                );

                await expect(card).toContainText(
                    "Симферополь, улица Киевская, 10"
                );

                await expect(card).toContainText(
                    "1 800 ₽"
                );

                await expect(
                    card.getByRole("button", {
                        name: "Активировать заказ",
                    })
                ).toHaveCount(0);
            }
        );

        // ------------------------------------------------
        // 2. АКТИВАЦИЯ ПОСЛЕ ОСВОБОЖДЕНИЯ
        // ------------------------------------------------

        test(
            "активирует бронь после завершения предыдущего заказа",
            async ({ page }) => {
                const state =
                    await openReservationScenario(page, {
                        busy: false,
                    });

                const card =
                    await expandReservation(page);

                await expect(card).toContainText(
                    "Ожидает начала"
                );

                await expect(card).toContainText(
                    "Предыдущий заказ завершён"
                );

                page.on("dialog", async (dialog) => {
                    await dialog.accept();
                });

                await card.getByRole(
                    "button",
                    {
                        name: "Активировать заказ",
                    }
                ).click();

            const confirmation = page.getByRole("dialog", {
                name: "Активировать заказ?",
                exact: true,
            });

            await expect(confirmation).toBeVisible();

            expect(state.activationCalls).toBe(0);

            await confirmation.getByRole("button", {
                name: "Активировать заказ",
                exact: true,
            }).click();


                await expect.poll(
                    () => state.activationCalls
                ).toBe(1);

                await expect(
                    page.locator(".cc-reserved-order")
                ).toHaveCount(0);

                await expect(
                    page.locator(".cc-active-regular-card")
                        .filter({
                            hasText: "Заказ №202",
                        })
                ).toBeVisible();

                await expect(
                    page.locator(".cc-active-regular-card")
                        .filter({
                            hasText: "Заказ №202",
                        })
                        .locator(".cc-active-order-status")
                ).toHaveText("В работе");
            }
        );

        // ------------------------------------------------
        // 3. ОТМЕНА АКТИВАЦИИ
        // ------------------------------------------------

        test(
            "не активирует бронь при отмене подтверждения",
            async ({ page }) => {
                const state =
                    await openReservationScenario(page, {
                        busy: false,
                    });

                const card =
                    await expandReservation(page);



                await card.getByRole(
                    "button",
                    {
                        name: "Активировать заказ",
                    }
                ).click();

            const confirmation = page.getByRole("dialog", {
                name: "Активировать заказ?",
                exact: true,
            });

            await expect(confirmation).toBeVisible();

            expect(state.activationCalls).toBe(0);

            await confirmation.getByRole("button", {
                name: "Отмена",
                exact: true,
            }).click();

            await expect(confirmation).toBeHidden();


                expect(
                    state.activationCalls
                ).toBe(0);

                await expect(card).toContainText(
                    "Ожидает начала"
                );
            }
        );

        // ------------------------------------------------
        // 4. ОТМЕНА БРОНИРОВАНИЯ
        // ------------------------------------------------

        test(
            "отменяет бронь и убирает карточку",
            async ({ page }) => {
                const state =
                    await openReservationScenario(page, {
                        busy: true,
                    });

                const card =
                    await expandReservation(page);

                page.on(
                    "dialog",
                    async (dialog) => {
                        await dialog.accept();
                    }
                );

                await card.getByRole(
                    "button",
                    {
                        name: "Отменить бронь",
                    }
                ).click();

            const confirmation = page.getByRole("dialog", {
                name: "Отменить бронирование?",
                exact: true,
            });

            await expect(confirmation).toBeVisible();

            expect(state.cancellationCalls).toBe(0);

            await confirmation.getByRole("button", {
                name: "Отменить бронь",
                exact: true,
            }).click();


                await expect.poll(
                    () => state.cancellationCalls
                ).toBe(1);

                await expect(
                    page.locator(".cc-reserved-order")
                ).toHaveCount(0);

                await expect(
                    page.locator(".cc-active-regular-card")
                        .filter({
                            hasText: "Заказ №101",
                        })
                ).toBeVisible();

                await expect(
                    page.locator(".cc-active-regular-card")
                        .filter({
                            hasText: "Заказ №101",
                        })
                        .locator(".cc-active-order-status")
                ).toHaveText("В работе");
            }
        );

        // ------------------------------------------------
        // 5. BACKEND ОТКЛОНЯЕТ АКТИВАЦИЮ
        // ------------------------------------------------

        test(
            "сохраняет бронь при отказе сервера в активации",
            async ({ page }) => {
                const state =
                    await openReservationScenario(page, {
                        busy: false,
                        activationError: true,
                    });

                const card =
                    await expandReservation(page);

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

                await card.getByRole(
                    "button",
                    {
                        name: "Активировать заказ",
                    }
                ).click();

            const confirmation = page.getByRole("dialog", {
                name: "Активировать заказ?",
                exact: true,
            });

            await expect(confirmation).toBeVisible();

            expect(state.activationCalls).toBe(0);

            await confirmation.getByRole("button", {
                name: "Активировать заказ",
                exact: true,
            }).click();


                await expect.poll(
                    () => state.activationCalls
                ).toBe(1);

                await expect.poll(
                    () =>
                        messages.some((message) =>
                            message.includes(
                                "Предыдущий заказ ещё не завершён"
                            )
                        )
                ).toBe(true);

                await expect(
                    page.locator(".cc-reserved-order")
                ).toHaveCount(1);

                await expect(
                    page.locator(".cc-active-regular-card")
                ).toHaveCount(0);
            }
        );

        // ------------------------------------------------
        // 6. ЗАКАЗЧИК НЕ МОЖЕТ АКТИВИРОВАТЬ
        // ------------------------------------------------

        test(
            "заказчик видит бронь, но не может её активировать",
            async ({ page }) => {
                await openReservationScenario(page, {
                    busy: false,
                    customerView: true,
                });

                const card =
                    await expandReservation(page);

                await expect(card).toContainText(
                    "Заказ №202"
                );

                await expect(
                    card.getByRole("button", {
                        name: "Активировать заказ",
                    })
                ).toHaveCount(0);

                await expect(
                    card.getByRole("button", {
                        name: "Отменить бронь",
                    })
                ).toBeVisible();
            }
        );
    }
);

// ============================================================
// CARGOCAMP — VERIFIED ASSIGNMENT & PEP E2E
// ============================================================

const TEST_DOCUMENT_HASH = "a".repeat(64);
const TEST_POLICY_HASH = "b".repeat(64);

const testVerifiedAssignment = {
    id: 501,
    orderId: 101,
    type: "verified_assignment",
    version: 1,
    status: "draft",
    documentNumber: "CC-TEST-101-1",
    documentHash: TEST_DOCUMENT_HASH,
    createdAt: "2026-11-09T10:00:00.000Z",
    fullySignedAt: null,
    supersededAt: null,
};


const TEST_ACTIVATION_HASH = "c".repeat(64);

function createTestPdf() {
    const stream =
        "BT /F1 14 Tf 40 100 Td (CargoCamp test document) Tj ET\n";

    const objects = [
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
        `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}endstream`,
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ];

    let pdf = "%PDF-1.4\n";
    const offsets = [0];

    objects.forEach((object, index) => {
        offsets.push(Buffer.byteLength(pdf));

        pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    });

    const xref = Buffer.byteLength(pdf);

    pdf += `xref\n0 ${offsets.length}\n`;
    pdf += "0000000000 65535 f \n";

    for (const offset of offsets.slice(1)) {
        pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
    }

    pdf += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\n`;
    pdf += `startxref\n${xref}\n%%EOF\n`;

    return Buffer.from(pdf);
}


async function openVerifiedSigningScenario(
    page,
    {
        accepted = true,
        active = true,
        method = "click",
        blockedReason = null,
    } = {}
) {
    await openActiveOrdersPage(page);

    const state = {
        accepted,
        active,
        mySigned: false,
        method,
        blockedReason,

        agreementRequest: null,
        activationDocumentCalls: 0,
        activationPdfCalls: 0,
        activationRequest: null,
        activationConfirmation: null,

        smsCalls: 0,
        activationSmsCalls: 0,
        clickCalls: 0,
        clickRequest: null,
    };

    const pdf = createTestPdf();

    function assignment() {
        return {
            ...testVerifiedAssignment,
            status: state.mySigned
                ? "partially_signed"
                : "draft",
        };
    }

    await page.route(
        "**/api/contracts/assignments/summary",
        async route => {
            await route.fulfill({
                status: 200,
                json: {
                    success: true,
                    assignments: [assignment()],
                    acts: [],
                },
            });
        }
    );

    await page.route(
        "**/api/contracts/orders/101/documents",
        async route => {
            expect(route.request().method()).toBe("GET");

            await route.fulfill({
                status: 200,
                json: {
                    success: true,
                    eligible: true,
                    canCreate: false,
                    assignment: assignment(),
                    addenda: [],
                    confirmations: [],
                },
            });
        }
    );

    await page.route(
        "**/api/contracts/signing/pep-status",
        async route => {
            expect(route.request().method()).toBe("GET");

            await route.fulfill({
                status: 200,
                json: {
                    success: true,
                    identityVerified: true,
                    accepted: state.accepted,
                    active: state.active,
                },
            });
        }
    );

    await page.route(
        "**/api/contracts/e-sign/agreement",
        async route => {
            if (route.request().method() === "POST") {
                state.agreementRequest =
                    route.request().postDataJSON();

                state.accepted = true;

                await route.fulfill({
                    status: 200,
                    json: {
                        success: true,
                        agreement: {
                            id: 701,
                            acceptedAt: "2026-11-09T10:10:00.000Z",
                            policyVersion: "1.1",
                        },
                    },
                });

                return;
            }

            expect(route.request().method()).toBe("GET");

            await route.fulfill({
                status: 200,
                json: {
                    success: true,
                    identityVerified: true,
                    accepted: state.accepted,
                    canAccept: !state.accepted,

                    policy: {
                        code: "cargocamp_simple_signature",
                        version: "1.1",
                        enabled: true,
                        sha256: TEST_POLICY_HASH,
                        text: "Тестовая редакция правил ПЭП CargoCamp.",
                    },

                    agreement: state.accepted
                        ? {
                            id: 701,
                            acceptedAt: "2026-11-09T10:10:00.000Z",
                        }
                        : null,
                },
            });
        }
    );

    await page.route(
        "**/api/contracts/signing/501/status",
        async route => {
            await route.fulfill({
                status: 200,
                json: {
                    success: true,
                    enabled: true,
                    accepted: state.accepted,
                    identitiesValid: true,

                    signingMethod: state.method,

                    mySigned: state.mySigned,
                    otherSigned: false,

                    blockedReason: state.blockedReason,

                    contractStatus: state.mySigned
                        ? "partially_signed"
                        : "draft",

                    maskedPhone: "+7 *** ***-11-18",

                    canSign:
                        state.accepted &&
                        state.active &&
                        !state.mySigned &&
                        !state.blockedReason &&
                        state.method !== "reauth",

                    pendingChallenge: null,
                },
            });
        }
    );

    await page.route(
        "**/api/contracts/501/file",
        async route => {
            expect(route.request().method()).toBe("GET");

            await route.fulfill({
                status: 200,
                contentType: "application/pdf",
                body: pdf,
            });
        }
    );

    // Заявление об активации — отдельный документ.

    await page.route(
        "**/api/contracts/signing/pep-activation/document",
        async route => {
            expect(route.request().method()).toBe("POST");

            expect(state.accepted).toBe(true);

            state.activationDocumentCalls++;

            await route.fulfill({
                status: 200,
                json: {
                    success: true,
                    contractId: 502,
                    documentHash: TEST_ACTIVATION_HASH,
                },
            });
        }
    );

    await page.route(
        "**/api/contracts/signing/pep-activation/document/502",
        async route => {
            expect(route.request().method()).toBe("GET");

            state.activationPdfCalls++;

            await route.fulfill({
                status: 200,
                contentType: "application/pdf",
                body: pdf,
            });
        }
    );

    await page.route(
        "**/api/contracts/signing/502/status",
        async route => {
            await route.fulfill({
                status: 200,
                json: {
                    success: true,
                    pendingChallenge: null,
                },
            });
        }
    );

    await page.route(
        "**/api/contracts/signing/502/request-code",
        async route => {
            expect(route.request().method()).toBe("POST");

            state.activationSmsCalls++;
            state.activationRequest =
                route.request().postDataJSON();

            await route.fulfill({
                status: 200,
                json: {
                    success: true,
                    challengeId: 902,
                    maskedPhone: "+7 *** ***-11-18",
                    expiresInSec: 300,
                },
            });
        }
    );

    await page.route(
        "**/api/contracts/signing/502/confirm-code",
        async route => {
            expect(route.request().method()).toBe("POST");

            state.activationConfirmation =
                route.request().postDataJSON();

            state.active = true;
            state.method = "click";

            await route.fulfill({
                status: 200,
                json: {
                    success: true,
                    pepActivated: true,
                },
            });
        }
    );

    // Проверяем, что договор не пытается
    // повторно запрашивать SMS.

    await page.route(
        "**/api/contracts/signing/501/request-code",
        async route => {
            state.smsCalls++;

            await route.fulfill({
                status: 409,
                json: {
                    success: false,
                    message: "Требуется подписание действующей ПЭП",
                },
            });
        }
    );

    await page.route(
        "**/api/contracts/signing/501/click-sign",
        async route => {
            expect(route.request().method()).toBe("POST");

            expect(state.accepted).toBe(true);
            expect(state.active).toBe(true);
            expect(state.blockedReason).toBeNull();
            expect(state.method).toBe("click");

            state.clickCalls++;
            state.clickRequest =
                route.request().postDataJSON();

            state.mySigned = true;

            await route.fulfill({
                status: 200,
                json: {
                    success: true,
                    fullySigned: false,
                },
            });
        }
    );

    await page.reload();

    await page.getByRole("button", {
        name: "Договоры и документы",
        exact: true,
    }).click();

    const dialog = page.getByRole("dialog", {
        name: "Договоры и документы",
        exact: true,
    });

    await expect(dialog).toBeVisible();

    const document = dialog.locator(
        ".cc-electronic-document"
    );

    await expect(document).toHaveCount(1);

    await expect(document).toBeVisible();

    await expect(
        document.getByRole("button", {
            name: "Подписать",
            exact: true,
        })
    ).toBeEnabled();

    return {
        state,
        dialog,
        document,
    };
}


async function openSigningPanel(document) {
    await document.getByRole("button", {
        name: "Подписать",
        exact: true,
    }).click();

    const panel = document.locator(".cc-signing");

    await expect(panel).toBeVisible();

    await expect(
        panel.getByRole("button", {
            name: "Обновить статус",
        })
    ).toBeVisible();

    return panel;
}


test.describe("ActiveOrdersPage — ПЭП договора-задания", () => {

    test("показывает проект договора и требует согласие перед подписанием", async ({ page }) => {
        const { state, document } =
            await openVerifiedSigningScenario(page);

        await expect(document).toContainText(
            "Договор-задание"
        );

        await expect(document).toContainText(
            "Версия 1"
        );

        await expect(
            document.locator(".cc-order-document-open")
        ).toBeVisible();

        const panel = await openSigningPanel(document);

        await expect(panel).toContainText(
            "CC-TEST-101-1"
        );

        const signButton = panel.getByRole("button", {
            name: "Подписать документ",
            exact: true,
        });

        await expect(signButton).toBeDisabled();

        await panel.locator(
            ".cc-signing-consent input"
        ).check();

        await expect(signButton).toBeEnabled();

        expect(state.clickCalls).toBe(0);
        expect(state.smsCalls).toBe(0);
    });


    test("принимает правила ПЭП с SHA-256 редакции", async ({ page }) => {
        const { state, document } =
            await openVerifiedSigningScenario(page, {
                accepted: false,
                active: false,
            });

        await document.getByRole("button", {
            name: "Подписать",
            exact: true,
        }).click();

        const agreement = document.locator(
            ".cc-signature-agreement"
        );

        await expect(agreement).toBeVisible();

        await agreement.locator(
            ".cc-sa-toggle"
        ).click();

        await expect(agreement).toContainText(
            "Редакция 1.1"
        );

        await expect(agreement).toContainText(
            "Тестовая редакция правил ПЭП"
        );

        const accept = agreement.getByRole("button", {
            name: "Принять соглашение",
        });

        await expect(accept).toBeDisabled();

        await agreement.locator(
            ".cc-sa-accept input"
        ).check();

        await expect(accept).toBeEnabled();

        await accept.click();

        await expect.poll(
            () => state.agreementRequest
        ).toEqual({
            accepted: true,
            policySha256: TEST_POLICY_HASH,
        });

        await expect(
            document.getByRole("button", {
                name: "Активировать электронную подпись",
                exact: true,
            })
        ).toBeVisible();

        expect(state.active).toBe(false);
        expect(state.mySigned).toBe(false);
        expect(state.activationSmsCalls).toBe(0);
        expect(state.clickCalls).toBe(0);
    });


    test("активирует ПЭП через заявление PDF и SMS, затем подписывает договор", async ({ page }) => {
        const { state, document } =
            await openVerifiedSigningScenario(page, {
                active: false,
            });

        await document.getByRole("button", {
            name: "Подписать",
            exact: true,
        }).click();

        const activation = document.locator(
            ".cc-pep-activation"
        );

        await expect(activation).toBeVisible();

        await activation.getByRole("button", {
            name: "Активировать электронную подпись",
            exact: true,
        }).click();

        await expect(activation).toContainText(
            "Заявление о подключении ПЭП"
        );

        const consent = activation.locator(
            ".cc-pep-confirmation input"
        );

        const send = activation.getByRole("button", {
            name: "Получить SMS-код",
            exact: true,
        });

        await expect(consent).toBeDisabled();
        await expect(send).toBeDisabled();

        await activation.getByRole("button", {
            name: "Открыть заявление PDF",
            exact: true,
        }).click();

        await expect(
            activation.locator(".cc-pdf-viewer canvas")
        ).toBeVisible({
            timeout: 15000,
        });

        const reviewed = activation.getByRole("button", {
            name: "Я ознакомился с заявлением",
            exact: true,
        });

        await expect(reviewed).toBeEnabled();

        await reviewed.click();

        await expect(consent).toBeEnabled();
        await expect(send).toBeDisabled();

        await consent.check();

        await expect(send).toBeEnabled();

        await send.click();

        await expect.poll(
            () => state.activationRequest
        ).toEqual({
            documentHash: TEST_ACTIVATION_HASH,
            intentConfirmed: true,
        });

        const code = activation.getByRole("textbox", {
            name: "SMS-код",
            exact: true,
        });

        await code.fill("123456");

        await activation.getByRole("button", {
            name: "Подписать заявление",
            exact: true,
        }).click();

        await expect.poll(
            () => state.activationConfirmation
        ).toEqual({
            challengeId: 902,
            documentHash: TEST_ACTIVATION_HASH,
            code: "123456",
        });

        const panel = document.locator(".cc-signing");

        await expect(panel).toBeVisible();

        expect(state.active).toBe(true);
        expect(state.mySigned).toBe(false);
        expect(state.clickCalls).toBe(0);

        await panel.locator(
            ".cc-signing-consent input"
        ).check();

        await panel.getByRole("button", {
            name: "Подписать документ",
            exact: true,
        }).click();

        await expect.poll(
            () => state.clickRequest
        ).toEqual({
            documentHash: TEST_DOCUMENT_HASH,
            intentConfirmed: true,
        });

        await expect(document).toContainText(
            "Вы подписали документ"
        );

        expect(state.activationDocumentCalls).toBe(1);
        expect(state.activationPdfCalls).toBe(1);
        expect(state.activationSmsCalls).toBe(1);
        expect(state.smsCalls).toBe(0);
        expect(state.clickCalls).toBe(1);
    });


    test("действующая ПЭП подписывает кнопкой без SMS", async ({ page }) => {
        const { state, document } =
            await openVerifiedSigningScenario(page);

        const panel = await openSigningPanel(document);

        await expect(panel).toContainText(
            "Подписание без повторной SMS"
        );

        await panel.locator(
            ".cc-signing-consent input"
        ).check();

        await panel.getByRole("button", {
            name: "Подписать документ",
            exact: true,
        }).click();

        await expect.poll(
            () => state.clickRequest
        ).toEqual({
            documentHash: TEST_DOCUMENT_HASH,
            intentConfirmed: true,
        });

        await expect(document).toContainText(
            "Вы подписали документ"
        );

        expect(state.clickCalls).toBe(1);
        expect(state.smsCalls).toBe(0);
        expect(state.activationSmsCalls).toBe(0);
        expect(state.activationDocumentCalls).toBe(0);
    });


    test("требует повторный вход при истёкшей сессии", async ({ page }) => {
        const { state, document } =
            await openVerifiedSigningScenario(page, {
                method: "reauth",
            });

        await document.getByRole("button", {
            name: "Подписать",
            exact: true,
        }).click();

        await expect(
            document.getByRole("alert")
        ).toContainText(
            "Для подписания необходимо повторно войти в аккаунт"
        );

        await expect(
            document.locator(".cc-signing-consent input")
        ).toHaveCount(0);

        expect(state.smsCalls).toBe(0);
        expect(state.activationSmsCalls).toBe(0);
        expect(state.clickCalls).toBe(0);
        expect(state.mySigned).toBe(false);
    });


    test("не позволяет подписать заблокированный документ", async ({ page }) => {
        const reason =
            "Документ изменён. Подписание недоступно.";

        const { state, document } =
            await openVerifiedSigningScenario(page, {
                blockedReason: reason,
            });

        await document.getByRole("button", {
            name: "Подписать",
            exact: true,
        }).click();

        await expect(
            document.getByRole("alert")
        ).toContainText(reason);

        await expect(
            document.locator(".cc-signing-consent input")
        ).toHaveCount(0);

        await expect(
            document.getByRole("button", {
                name: "Подписать документ",
                exact: true,
            })
        ).toHaveCount(0);

        expect(state.smsCalls).toBe(0);
        expect(state.activationSmsCalls).toBe(0);
        expect(state.clickCalls).toBe(0);
        expect(state.mySigned).toBe(false);
    });
});


// ============================================================
// ЭТАП 7 — РОЛИ И НАЧАЛО РАБОТЫ
// ============================================================

async function prepareUnstartedRegularOrder(
    page,
    {
        customerView = false,
        rejectStart = false,
        finalPriceKopecks,
    } = {}
) {
    const state = {
        started: false,
        startCalls: 0,
    };

    await page.route(
        "**/api/orders/active-orders",
        async (route) => {
            const order = {
                ...regularOrder,
                creatorId: customerView ? 1 : 2,
                executorId: customerView ? 2 : 1,
                workStartedAt: state.started
                    ? "2026-11-11T12:00:00.000Z"
                    : null,
            };

            if (finalPriceKopecks !== undefined) {
                order.finalPriceKopecks = finalPriceKopecks;
            }

            await route.fulfill({
                status: 200,
                json: {
                    orders: [order],
                    notifications: [],
                },
            });
        }
    );

    await page.route(
        "**/api/orders/101/start-work",
        async (route) => {
            expect(route.request().method()).toBe("POST");

            state.startCalls++;

            if (rejectStart) {
                await route.fulfill({
                    status: 409,
                    json: {
                        message: "Начало работы отклонено",
                    },
                });

                return;
            }

            state.started = true;

            await route.fulfill({
                status: 200,
                json: {
                    success: true,
                },
            });
        }
    );

    await page.reload();

    if (customerView) {
        await page.getByRole("button", {
            name: "Мои заказы выполняют",
        }).click();
    }

    const card = page.locator(".order-card").first();

    await expect(card).toBeVisible();

    return {
        state,
        card,
    };
}

test.describe("ActiveOrdersPage — роли и начало работы", () => {

    test.beforeEach(async ({ page }) => {
        await openActiveOrdersPage(page);
    });

    test(
        "заказчик не видит маршрут и кнопку начала работы",
        async ({ page }) => {
            const { state, card } =
                await prepareUnstartedRegularOrder(page, {
                    customerView: true,
                });

            await expect(
                card.locator(".cc-active-counterparty").filter({ hasText: "Исполнитель:" })
            ).toBeVisible();

            await expect(
                card.locator(".route-button")
            ).toHaveCount(0);

            await expect(
                card.locator(".start-main-button")
            ).toHaveCount(0);

            await expect(
                card.locator(".message-button")
            ).toBeVisible();

            expect(state.startCalls).toBe(0);
        }
    );

    test(
        "исполнитель может отменить начало работы",
        async ({ page }) => {
            const { state, card } =
                await prepareUnstartedRegularOrder(page);

            const startButton =
                card.locator(".start-main-button");

            await expect(startButton).toBeVisible();



            await startButton.click();

            const confirmation = page.getByRole("dialog", {
                name: "Начать работу?",
                exact: true,
            });

            await expect(confirmation).toBeVisible();

            expect(state.startCalls).toBe(0);

            await confirmation.getByRole("button", {
                name: "Отмена",
                exact: true,
            }).click();

            await expect(confirmation).toBeHidden();


            expect(state.startCalls).toBe(0);

            await expect(startButton).toBeVisible();
        }
    );

    test(
        "исполнитель успешно начинает работу",
        async ({ page }) => {
            const { state, card } =
                await prepareUnstartedRegularOrder(page);

            page.on("dialog", async (dialog) => {
                await dialog.accept();
            });

            await card.locator(
                ".start-main-button"
            ).click();

            const confirmation = page.getByRole("dialog", {
                name: "Начать работу?",
                exact: true,
            });

            await expect(confirmation).toBeVisible();

            expect(state.startCalls).toBe(0);

            await confirmation.getByRole("button", {
                name: "Начать работу",
                exact: true,
            }).click();


            await expect.poll(
                () => state.startCalls
            ).toBe(1);

            await expect(
                card.locator(".start-main-button")
            ).toHaveCount(0);

            await expect(
                card.locator(".complete-button")
            ).toBeVisible();

            expect(state.started).toBe(true);
        }
    );

    test(
        "при отказе сервера работа не считается начатой",
        async ({ page }) => {
            const { state, card } =
                await prepareUnstartedRegularOrder(page, {
                    rejectStart: true,
                });

            const messages = [];

            page.on("dialog", async (dialog) => {
                messages.push(dialog.message());
                await dialog.accept();
            });

            await card.locator(
                ".start-main-button"
            ).click();

            const confirmation = page.getByRole("dialog", {
                name: "Начать работу?",
                exact: true,
            });

            await expect(confirmation).toBeVisible();

            expect(state.startCalls).toBe(0);

            await confirmation.getByRole("button", {
                name: "Начать работу",
                exact: true,
            }).click();


            await expect.poll(
                () => state.startCalls
            ).toBe(1);

            await expect.poll(() =>
                messages.some((message) =>
                    message.includes(
                        "Начало работы отклонено"
                    )
                )
            ).toBe(true);

            await expect(
                card.locator(".start-main-button")
            ).toBeVisible();

            expect(state.started).toBe(false);
        }
    );

    test(
        "открывает и закрывает шторку деталей активного заказа",
        async ({ page }) => {
            const card = page.locator(
                ".cc-active-regular-card"
            ).first();

            const details = page.getByRole("dialog", {
                name: "Детали и стоимость",
                exact: true,
            });

            await expect(details).toBeHidden();

            const button = card.getByRole("button", {
                name: "Детали и стоимость",
                exact: true,
            });

            await button.click();

            await expect(details).toBeVisible();

            await expect(
                details.locator(".cc-active-sheet-details")
            ).toBeVisible();

            await details.getByRole("button", {
                name: "Закрыть",
                exact: true,
            }).click();

            await expect(details).toBeHidden();
            await expect(card).toBeVisible();

            await button.click();

            await expect(details).toBeVisible();
        }
    );

    test(
        "показывает итоговую стоимость вместо первоначальной",
        async ({ page }) => {
            const { card } =
                await prepareUnstartedRegularOrder(page, {
                    finalPriceKopecks: 25050,
                });

            await card.getByRole("button", {
                name: "Детали и стоимость",
                exact: true,
            }).click();

            const price = page.locator(
                ".cc-active-agreed-price"
            );

            await expect(price).toBeVisible();

            await expect(
                price.locator("strong")
            ).toHaveText("250,5 ₽");

            await expect(price).toContainText("Наличные");
        }
    );
});



// ============================================================
// ПОЧАСОВОЕ ЗАВЕРШЕНИЕ И ОКОНЧАТЕЛЬНАЯ СТОИМОСТЬ
// ============================================================

async function prepareHourlyCompletion(
    page,
    {
        customerView = false,
        initiallyFrozen = false,
        rejectFreeze = false,
    } = {}
) {
    const startedAt =
        "2026-11-29T10:00:00.000Z";

    const endedAt =
        "2026-11-29T13:00:00.000Z";

    const agreement = {
        schemaVersion: 1,
        mode: "hourly",
        calculator: "cargo_hourly",
        roundingMinutes: 30,

        minimumHalfHourBlocks: 4,
        minimumHours: 2,

        agreedMinimumPriceKopecks: 300000,

        firstHourPriceKopecks: 180000,
        nextHourPriceKopecks: 120000,

        recommendedFirstHourPriceKopecks: 150000,
        recommendedNextHourPriceKopecks: 100000,

        priceConfigVersion: null,
    };

    const settlement = {
        schemaVersion: 1,
        mode: "hourly",
        calculator: "cargo_hourly",
        roundingMinutes: 30,

        workStartedAt: startedAt,
        workEndedAt: endedAt,

        durationMs: 10800000,
        actualMinutes: 180,

        minimumHalfHourBlocks: 4,
        minimumHours: 2,

        billedHalfHourBlocks: 6,
        billedHours: 3,

        agreedMinimumPriceKopecks: 300000,

        firstHourPriceKopecks: 180000,
        nextHourPriceKopecks: 120000,

        excessHalfHourBlocks: 2,
        excessHours: 1,
        excessPriceKopecks: 120000,

        totalPriceKopecks: 420000,

        originalAgreedPriceKopecks: 300000,
        agreedPriceKopecks: 380000,
        agreedAdjustmentKopecks: 80000,

        payablePriceKopecks: 500000,
    };

    const state = {
        frozen: initiallyFrozen || customerView,

        freezeCalls: 0,

        completeCalls: 0,

        completeRequestBody: null,

        confirmed: false,

        alerts: [],
    };

    const getOrder = () => ({
        ...regularOrder,

        creatorId: customerView ? 1 : 2,

        executorId: customerView ? 2 : 1,

        proposedSum: 3800,

        finalPriceKopecks: 380000,

        hourlyAgreement: agreement,

        workStartedAt: startedAt,

        workEndedAt:
            state.frozen ? endedAt : null,

        workEndedBy:
            state.frozen
                ? (customerView ? 2 : 1)
                : null,

        hourlySettlement:
            state.frozen ? settlement : null,

        settledPriceKopecks:
            state.frozen ? 500000 : null,

        completedBy: customerView
            ? (state.confirmed ? [2, 1] : [2])
            : (state.confirmed ? [1] : []),

        completionPhase: state.confirmed
            ? "awaiting_other"
            : customerView
                ? "awaiting_other"
                : "in_progress",

        serviceDetails: {
            pricingCalculator: "cargo_hourly",
            pricingMinimumHours: 2,
            pricingFirstHourPrice: 1500,
            pricingNextHourPrice: 1000,
        },
    });

    page.on("dialog", async (dialog) => {
        state.alerts.push(dialog.message());
        await dialog.accept();
    });

    await page.route(
        "**/api/orders/active-orders",
        async (route) => {
            await route.fulfill({
                status: 200,

                json: {
                    orders: [getOrder()],
                    notifications: [],
                },
            });
        }
    );

    await page.route(
        "**/api/orders/101/hourly-settlement/freeze",
        async (route) => {
            expect(route.request().method()).toBe(
                "POST"
            );

            state.freezeCalls++;

            if (rejectFreeze) {
                await route.fulfill({
                    status: 409,

                    json: {
                        message:
                            "Не удалось зафиксировать стоимость",
                    },
                });

                return;
            }

            const changed = !state.frozen;

            state.frozen = true;

            await route.fulfill({
                status: 200,

                json: {
                    success: true,
                    changed,

                    orderId: 101,

                    workStartedAt: startedAt,
                    workEndedAt: endedAt,

                    hourlySettlement: settlement,

                    settledPriceKopecks: 500000,
                },
            });
        }
    );

    await page.route(
        "**/api/orders/complete/101",
        async (route) => {
            expect(route.request().method()).toBe(
                "POST"
            );

            state.completeCalls++;

            state.completeRequestBody =
                route.request().postDataJSON();

            state.confirmed = true;

            await route.fulfill({
                status: 200,

                json: getOrder(),
            });
        }
    );

    await page.reload();

    if (customerView) {
        await page.getByRole("button", {
            name: "Мои заказы выполняют",
        }).click();
    }

    const card = page.locator(".order-card").first();

    await expect(card).toBeVisible();

    return {
        state,
        card,

        modal: page.locator(
                ".cc-active-completion-sheet"
            ).filter({
                has: page.locator(
                    ".completion-work-modal__content"
                ),
            }),

        async openCompletion() {
            await card.getByRole("button", {
                name: customerView
                    ? "Подтвердить завершение"
                    : "Завершить",

                exact: true,
            }).click();

            await expect(
                page.locator(
                ".cc-active-completion-sheet"
            ).filter({
                has: page.locator(
                    ".completion-work-modal__content"
                ),
            })
            ).toBeVisible();
        },
    };
}

test.describe("ActiveOrdersPage — почасовое завершение", () => {
    test.beforeEach(async ({ page }) => {
        await openActiveOrdersPage(page);
    });

    test(
        "исполнитель фиксирует стоимость до подтверждения оплаты",
        async ({ page }) => {
            const {
                state,
                card,
                modal,
                openCompletion,
            } = await prepareHourlyCompletion(page);

            await openCompletion();

            await expect(
                modal.getByLabel("Да, полностью")
            ).toBeHidden();

            await expect(
                modal.getByRole("button", {
                    name: "Завершить работу",
                    exact: true,
                })
            ).toBeEnabled();

            await modal.getByRole("button", {
                name: "Завершить работу",
                exact: true,
            }).click();

            await expect(
                modal.getByText(
                    "Окончательная стоимость",
                    { exact: true }
                )
            ).toBeVisible();

            await expect(
                modal.locator(
                    ".cc-completion-total strong"
                )
            ).toHaveText(/5\s*000\s*₽/);

            expect(state.freezeCalls).toBe(1);
            expect(state.completeCalls).toBe(0);

            await expect(
                modal.locator(".cc-completion-total strong")
            ).toHaveText(/5\s*000\s*₽/);

            await modal.getByLabel(
                "Да, полностью"
            ).check();

            await modal.getByRole("button", {
                name: "Завершить работу",
                exact: true,
            }).click();

            await expect.poll(
                () => state.completeCalls
            ).toBe(1);

            expect(state.completeRequestBody).toEqual({
                completion: {
                    workConfirmed: true,
                    qualityDecision: null,
                    remarks: null,
                    payoutAuthorized: false,
                    cashStatus: "full",
                    cashAmountKopecks: null,
                    acceptedPriceKopecks: 500000,
                },
            });

            expect(state.freezeCalls).toBe(1);
        }
    );

    test(
        "окончательная цена сохраняется после закрытия и перезагрузки",
        async ({ page }) => {
            const {
                state,
                modal,
                openCompletion,
            } = await prepareHourlyCompletion(page);

            await openCompletion();

            await modal.getByRole("button", {
                name: "Завершить работу",
                exact: true,
            }).click();

            await expect(
                modal.getByRole("button", {
                    name: "Завершить работу",
                    exact: true,
                })
            ).toBeVisible();

            await modal.getByRole("button", {
                name: "Закрыть",
                exact: true,
            }).click();

            await expect(modal).toBeHidden();

            await openCompletion();

            await expect(
                modal.locator(
                    ".cc-completion-total strong"
                )
            ).toHaveText(/5\s*000\s*₽/);

            expect(state.freezeCalls).toBe(1);

            await page.reload();

            await openCompletion();

            await expect(
                modal.getByLabel("Да, полностью")
            ).toBeVisible();

            await expect(
                modal.getByRole("button", {
                    name: "Завершить работу",
                    exact: true,
                })
            ).toBeDisabled();

            await expect(
                modal.getByRole("button", {
                    name: "Завершить работу",
                    exact: true,
                })
            ).toBeVisible();

            await expect(
                modal.locator(
                    ".cc-completion-total strong"
                )
            ).toHaveText(/5\s*000\s*₽/);

            expect(state.freezeCalls).toBe(1);
            expect(state.completeCalls).toBe(0);
        }
    );

    test(
        "ошибка фиксации стоимости не разрешает подтверждение оплаты",
        async ({ page }) => {
            const {
                state,
                modal,
                openCompletion,
            } = await prepareHourlyCompletion(
                page,
                { rejectFreeze: true }
            );

            await openCompletion();

            await modal.getByRole("button", {
                name: "Завершить работу",
                exact: true,
            }).click();

            await expect.poll(
                () => state.alerts.some(
                    message => message.includes(
                        "Не удалось зафиксировать стоимость"
                    )
                )
            ).toBe(true);

            await expect(
                modal.getByLabel("Да, полностью")
            ).toBeHidden();

            await expect(
                modal.getByRole("button", {
                    name: "Завершить работу",
                    exact: true,
                })
            ).toBeEnabled();

            expect(state.freezeCalls).toBe(1);
            expect(state.completeCalls).toBe(0);
            expect(state.frozen).toBe(false);
        }
    );

    test(
        "заказчик подтверждает зафиксированную окончательную стоимость",
        async ({ page }) => {
            const {
                state,
                modal,
                openCompletion,
            } = await prepareHourlyCompletion(
                page,
                { customerView: true }
            );

            await openCompletion();

            await expect(
                modal.locator(
                    ".cc-completion-total strong"
                )
            ).toHaveText(/5\s*000\s*₽/);

            await modal.getByLabel(
                "Принимаю работу без замечаний"
            ).check();

            await modal.getByLabel(
                "Да, полностью"
            ).check();

            await modal.getByRole("button", {
                name: "Принять и завершить",
                exact: true,
            }).click();

            await expect.poll(
                () => state.completeCalls
            ).toBe(1);

            expect(state.completeRequestBody).toEqual({
                completion: {
                    workConfirmed: true,
                    qualityDecision: "accepted",
                    remarks: null,
                    payoutAuthorized: false,
                    cashStatus: "full",
                    cashAmountKopecks: null,
                    acceptedPriceKopecks: 500000,
                },
            });

            expect(state.freezeCalls).toBe(0);
        }
    );

    test(
        "частичная оплата проверяется по окончательной стоимости",
        async ({ page }) => {
            const {
                state,
                modal,
                openCompletion,
            } = await prepareHourlyCompletion(
                page,
                { initiallyFrozen: true }
            );

            await openCompletion();

            await modal.getByLabel(
                "Частично",
                { exact: true }
            ).check();

            const amount = modal.getByPlaceholder(
                "Полученная сумма, ₽"
            );

            await amount.fill("5000");

            await modal.getByRole("button", {
                name: "Завершить работу",
                exact: true,
            }).click();

            await expect.poll(
                () => state.alerts.some(
                    message => message.includes(
                        "Частичная оплата должна быть больше нуля"
                    )
                )
            ).toBe(true);

            expect(state.completeCalls).toBe(0);

            await amount.fill("4000");

            await modal.getByRole("button", {
                name: "Завершить работу",
                exact: true,
            }).click();

            await expect.poll(
                () => state.completeCalls
            ).toBe(1);

            expect(
                state.completeRequestBody.completion
            ).toMatchObject({
                cashStatus: "partial",
                cashAmountKopecks: 400000,
                acceptedPriceKopecks: 500000,
            });

            expect(state.freezeCalls).toBe(0);
        }
    );
});


test.describe("ActiveOrdersPage — автоматический выбор вкладки", () => {

    const createdOrder = {
        ...regularOrder,
        id: 102,
        creatorId: testUser.id,
        executorId: customerUser.id,
        description: "Мой заказ выполняет исполнитель",
    };

    async function prepareOrders(page, orders, query = "") {
        await setFakeAuthToken(page);
        await setupFrontendMocks(page);

        await page.route(
            "**/api/orders/active-orders",
            async (route) => {
                await route.fulfill({
                    status: 200,
                    json: {
                        orders,
                        notifications: [],
                    },
                });
            }
        );

        await page.goto(
            `${FRONT_URL}/active-orders?platform=web${query}`,
            {
                waitUntil: "domcontentloaded",
            }
        );
    }

    async function expectTab(page, name) {
        await expect(
            page.getByRole("button", {
                name,
                exact: true,
            })
        ).toHaveAttribute("aria-pressed", "true");
    }

    test("при наличии выполняемого заказа открывает Я выполняю", async ({ page }) => {
        await prepareOrders(page, [
            regularOrder,
        ]);

        await expectTab(page, "Я выполняю");

        await expect(
            page.locator(".cc-active-regular-card")
        ).toContainText("Заказ №101");
    });

    test("если есть только собственный заказ, открывает вкладку заказчика", async ({ page }) => {
        await prepareOrders(page, [
            createdOrder,
        ]);

        await expectTab(page, "Мои заказы выполняют");

        await expect(
            page.locator(".cc-active-regular-card")
        ).toContainText("Заказ №102");
    });

    test("при наличии обеих ролей приоритет у Я выполняю", async ({ page }) => {
        await prepareOrders(page, [
            regularOrder,
            createdOrder,
        ]);

        await expectTab(page, "Я выполняю");

        await expect(
            page.locator(".cc-active-regular-card")
        ).toContainText("Заказ №101");

        await page.getByRole("button", {
            name: "Мои заказы выполняют",
            exact: true,
        }).click();

        await expectTab(page, "Мои заказы выполняют");

        await expect(
            page.locator(".cc-active-regular-card")
        ).toContainText("Заказ №102");
    });

    test("явно указанная вкладка имеет приоритет над автоматическим выбором", async ({ page }) => {
        await prepareOrders(
            page,
            [
                regularOrder,
                createdOrder,
            ],
            "&view=created"
        );

        await expectTab(page, "Мои заказы выполняют");

        await expect(
            page.locator(".cc-active-regular-card")
        ).toContainText("Заказ №102");
    });
});



test.describe("Regular active order — two addresses", () => {
    async function openTwoAddressOrder(page) {
        await setFakeAuthToken(page);
        await setupFrontendMocks(page);

        await page.route(
            "**/api/orders/active-orders",
            route => route.fulfill({
                status: 200,
                json: {
                    orders: [{
                        ...regularOrder,
                        serviceDetails: {
                            destinationAddress: "Улица Киевская, 10",
                            destinationCoordinates: {
                                lat: 55.7801,
                                lng: 37.6502,
                            },
                        },
                    }],
                    notifications: [],
                },
            })
        );

        await page.goto(
            `${FRONT_URL}/active-orders?platform=web`
        );

        const actions = page.locator(
            ".cc-active-two-address-actions"
        );

        await expect(actions).toBeVisible();

        return actions;
    }

    for (const width of [320, 360, 390, 430]) {
        test(`two-column action layout at ${width}px`, async ({ page }) => {
            await page.setViewportSize({
                width,
                height: 844,
            });

            const actions = await openTwoAddressOrder(page);

            for (const selector of [
                ".call-button",
                ".message-button",
                ".cc-route-pickup",
                ".cc-route-destination",
                ".dispute-button",
            ]) {
                await expect(
                    actions.locator(selector)
                ).toBeVisible();
            }

            await expect.poll(async () => {
                return actions.evaluate(root => {
                    const rect = selector => {
                        const el = root.querySelector(selector);
                        const box = el.getBoundingClientRect();

                        return {
                            x: box.x,
                            y: box.y,
                            width: box.width,
                            height: box.height,
                            right: box.right,
                            bottom: box.bottom,
                        };
                    };

                    const call = rect(".call-button");
                    const message = rect(".message-button");
                    const pickup = rect(".cc-route-pickup");
                    const destination = rect(".cc-route-destination");
                    const dispute = rect(".dispute-button");

                    const rootBox = root.getBoundingClientRect();

                    return {
                        grid: getComputedStyle(root).display === "grid",
                        equalContactWidths:
                            Math.abs(call.width - message.width) <= 1,
                        equalRouteWidths:
                            Math.abs(pickup.width - destination.width) <= 1,
                        contactsSameRow:
                            Math.abs(call.y - message.y) <= 1,
                        routesSameRow:
                            Math.abs(pickup.y - destination.y) <= 1,
                        correctRowOrder:
                            pickup.y >= Math.max(call.bottom, message.bottom),
                        complaintBelowRoutes:
                            dispute.y >= Math.max(pickup.bottom, destination.bottom),
                        complaintFullWidth:
                            Math.abs(dispute.width - rootBox.width) <= 2,
                        noOverlap:
                            call.right <= message.x &&
                            pickup.right <= destination.x,
                        noOverflow:
                            root.scrollWidth - root.clientWidth <= 2,
                        touchTargets:
                            [call, message, pickup, destination, dispute]
                                .every(button => button.height >= 43),
                    };
                });
            }).toEqual({
                grid: true,
                equalContactWidths: true,
                equalRouteWidths: true,
                contactsSameRow: true,
                routesSameRow: true,
                correctRowOrder: true,
                complaintBelowRoutes: true,
                complaintFullWidth: true,
                noOverlap: true,
                noOverflow: true,
                touchTargets: true,
            });
        });
    }

    test("both route buttons open independent navigation targets", async ({ page }) => {
        const actions = await openTwoAddressOrder(page);

        await page.evaluate(() => {
            window.__openedRoutes = [];
            window.confirm = () => true;

            window.open = url => {
                window.__openedRoutes.push(String(url));

                return {
                    closed: false,
                    focus() {},
                };
            };
        });

        const pickup = actions.getByRole("button", {
            name: "Маршрут к точке А",
            exact: true,
        });

        const destination = actions.getByRole("button", {
            name: "Маршрут к точке Б",
            exact: true,
        });

        await expect(pickup).toBeEnabled();
        await expect(destination).toBeEnabled();

        await pickup.click();
        await destination.click();

        const urls = await page.evaluate(
            () => window.__openedRoutes
        );

        expect(urls).toHaveLength(2);

        expect(new URL(urls[0]).searchParams.get("rtext"))
            .toBe("~55.7558,37.6176");

        expect(new URL(urls[1]).searchParams.get("rtext"))
            .toBe("~55.7801,37.6502");
    });
});
