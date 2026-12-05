import { test, expect } from "./fixtures/safeTest";
import { mockAppShell } from "./utils/mockAppShell";
import { createMockJwt } from "./utils/mockAuthSession";
const FRONT_URL = "http://localhost:3000";

const testUser = {
    id: 1,
    username: "testuser",
    role: "customer",
};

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

async function openServiceInfoPage(page) {
    await setFakeAuth(page);

    await mockAppShell(page);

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

    await page.route("**/api/auth/profile", async (route) => {
        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify(testUser),
        });
    });

    await page.goto(`${FRONT_URL}/services`, {

        waitUntil: "domcontentloaded",

        timeout: 30000,

    });

    if (page.url().includes("/login")) {
        await page.screenshot({
            path: "service-info-redirected-to-login.png",
            fullPage: true,
        });

        throw new Error("ServiceInfoPage редиректит на /login. Fake JWT не применился или роут другой.");
    }

    await expect(page.locator(".info-title")).toHaveText(
        "Услуги сервиса CargoCamp и цены",
        {
            timeout: 15000,
        }
    );
}

test.describe("ServiceInfoPage", () => {
    test.beforeEach(async ({ page }) => {
        await openServiceInfoPage(page);
    });

    test("отображает страницу услуг сервиса", async ({ page }) => {
        await expect(
            page.locator(".info-page-container")
        ).toBeVisible();

        await expect(
            page.locator(".info-page-card")
        ).toBeVisible();

        await expect(
            page.locator(".info-title")
        ).toHaveText("Услуги сервиса CargoCamp и цены");

        await expect(
            page.locator(".info-subtitle")
        ).toContainText("CargoCamp — онлайн-платформа");

        await expect(
            page.locator(".info-subtitle")
        ).toContainText(
            "На старте оплата работ по заказам"
        );
    });

    test("показывает все основные разделы страницы", async ({ page }) => {
        await expect(
            page.locator(".info-section-title")
        ).toHaveCount(6);

        for (const title of [
            "1. О сервисе",
            "2. Услуги сервиса и фиксированные цены",
            "3. Способы расчётов по заказам",
            "4. Как проходят платежи",
            "5. Условия оказания услуг",
            "6. Контакты и реквизиты",
        ]) {
            await expect(
                page.getByRole("heading", { name: title })
            ).toBeVisible();
        }
    });


    test("объясняет доступные способы расчётов", async ({ page }) => {
        const section = page.locator(".info-section").filter({
            hasText: "3. Способы расчётов по заказам",
        });

        await expect(section).toContainText(
            "Оплата самой работы производится напрямую исполнителю"
        );

        await expect(section).toContainText(
            "только отдельные собственные услуги CargoCamp"
        );

        await expect(section).toContainText(
            "через платёжного провайдера"
        );
    });

    test("показывает порядок платежей", async ({ page }) => {
        const section = page.locator(".info-section").filter({
            hasText: "4. Как проходят платежи",
        });

        await expect(section.locator("li")).toHaveCount(4);

        await expect(section).toContainText(
            "Оплата работы производится заказчиком"
        );

        await expect(section).toContainText(
            "Стоимость работы согласовывается участниками"
        );

        await expect(section).toContainText(
            "Онлайн-платежи в CargoCamp предназначены"
        );

        await expect(section).toContainText(
            "Дополнительные платные функции CargoCamp"
        );
    });

    test("показывает условия будущих мультирасчётов", async ({ page }) => {
        const section = page.locator(".info-section").filter({
            hasText: "5. Условия оказания услуг",
        });

        await expect(section).toContainText(
            "По заказам оплата работы производится напрямую исполнителю"
        );

        await expect(section).toContainText(
            "Стоимость платной услуги платформы и итоговая сумма"
        );
    });

    test("показывает условия возврата", async ({ page }) => {
        const section = page.locator(".info-section").filter({
            hasText: "5. Условия оказания услуг",
        });

        await expect(section).toContainText(
            "Требования о возврате рассматриваются"
        );

        await expect(section).toContainText(
            "полный или частичный возврат"
        );

        await expect(section).toContainText(
            "partner@cargocamp.ru"
        );
    });

    test("показывает описание сервиса", async ({ page }) => {
        const section = page.locator(".info-section").filter({
            hasText: "1. О сервисе",
        });

        await expect(section).toContainText(
            "Платформа предоставляет заказчикам и исполнителям техническую возможность"
        );

        await expect(section).toContainText(
            "Стоимость работ по заказу определяется сторонами самостоятельно"
        );
    });

    test("показывает цену размещения заказа", async ({ page }) => {
        const tariff = page.locator(".tariff-item").filter({
            hasText: "Размещение заказа в системе",
        });

        await expect(tariff.locator(".tariff-price")).toHaveText("0 ₽");

        await expect(tariff).toContainText(
            "Создание и публикация заказа на платформе"
        );
    });

    test("показывает цены продвижения заказа", async ({ page }) => {
        const tariff = page.locator(".tariff-item").filter({
            hasText: "Продвижение заказа в выдаче",
        });

        await expect(tariff.locator(".tariff-price")).toHaveText("50 ₽ / 100 ₽ / 150 ₽");

        await expect(tariff).toContainText("Выделение цветом");
        await expect(tariff).toContainText("рекомендуемый заказ");
        await expect(tariff).toContainText("пуш уведомление");
    });

    test("показывает комиссию за наличный заказ", async ({ page }) => {
        const tariff = page.locator(".tariff-item").filter({
            hasText: "Комиссия сервиса за взятие заказа",
        });

        await expect(tariff.locator(".tariff-price")).toHaveText("200 ₽");

        await expect(tariff).toContainText("фиксированную комиссию");
        await expect(tariff).toContainText("задолженность в 200 ₽");
    });

    test("не показывает тариф отключённой гарантии", async ({ page }) => {
        const tariff = page.locator(".tariff-item").filter({
            hasText: "Сервисный сбор при безопасной сделке",
        });

        await expect(tariff).toHaveCount(0);
    });

    test("показывает погашение задолженности", async ({ page }) => {
        const tariff = page.locator(".tariff-item").filter({
            hasText: "Погашение задолженности перед сервисом",
        });

        await expect(tariff.locator(".tariff-price")).toHaveText(
            "Сумма задолженности (фиксировано)"
        );

        await expect(tariff).toContainText("Задолженность");
        await expect(tariff).toContainText("Конкретная сумма оплаты");
    });

    test("показывает цены Premium", async ({ page }) => {
        const tariff = page.locator(".tariff-item").filter({
            hasText: "Покупка статуса Premium",
        });

        await expect(tariff.locator(".tariff-price")).toHaveText("2500 ₽/ 9000 ₽");

        await expect(tariff).toContainText("на неделю или месяц");
        await expect(tariff).toContainText("без комиссии");
    });

    test("показывает условия оказания услуг", async ({ page }) => {
        const section = page.locator(".info-section").filter({
            hasText: "5. Условия оказания услуг",
        });

        await expect(section.locator(".info-subhead")).toHaveCount(4);

        await expect(section.locator(".info-subhead").nth(0)).toHaveText("Срок предоставления услуг");
        await expect(section.locator(".info-subhead").nth(1)).toHaveText("Порядок оплаты");
        await expect(section.locator(".info-subhead").nth(2)).toHaveText("Доставка");
        await expect(section.locator(".info-subhead").nth(3)).toHaveText("Возвраты");

        await expect(section).toContainText("активируется сразу после оплаты");
        await expect(section).toContainText("Срок действия — 24 часа");
        await expect(section).toContainText("7 дней / 30 дней");
    });

    test("показывает контакты и реквизиты", async ({ page }) => {
        const section = page.locator(".info-section").filter({
            hasText: "6. Контакты и реквизиты",
        });

        await expect(section).toContainText("partner@cargocamp.ru");
        await expect(section).toContainText("+7 (979) 019-99-79");
        await expect(section).toContainText("ИП: Аджиаметов Аким Ибришевич");
        await expect(section).toContainText("ИНН: 9109 0845 7603");
        await expect(section).toContainText("ОГРНИП: 325911200109660");
    });

    test("показывает финальное юридическое примечание", async ({ page }) => {
        await expect(page.locator(".info-note")).toContainText(
            "Дополнительную юридическую информацию"
        );

        await expect(page.locator(".info-note")).toContainText(
            "Публичная оферта"
        );

        await expect(page.locator(".info-note")).toContainText(
            "Политика конфиденциальности"
        );
    });
});