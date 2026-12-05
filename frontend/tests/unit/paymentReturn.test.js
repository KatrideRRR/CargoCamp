import {
    parsePaymentReturn,
} from "../../src/utils/paymentReturn";

describe("Payment return", () => {
    const base = "cargocamp://payment-return";

    test("возвращает пользователя в профиль", () => {
        expect(parsePaymentReturn(base))
            .toBe("/profile");
    });

    test("обрабатывает привязку карты Т-Банка", () => {
        expect(parsePaymentReturn(
            `${base}?bindReturn=1&provider=tbank`
        )).toBe(
            "/profile?bindReturn=1&provider=tbank"
        );
    });

    test("обрабатывает привязку карты ЮKassa", () => {
        expect(parsePaymentReturn(
            `${base}?bindReturn=1&bindToken=test-token`
        )).toBe(
            "/profile?bindReturn=1&bindToken=test-token"
        );
    });

    test("обрабатывает возврат после оплаты Premium", () => {
        expect(parsePaymentReturn(
            `${base}?premiumReturn=1&provider=tbank`
        )).toBe(
            "/profile?premiumReturn=1&provider=tbank"
        );
    });

    test("обрабатывает возврат после оплаты долга", () => {
        expect(parsePaymentReturn(
            `${base}?debtReturn=1&debtIntentId=10`
        )).toBe(
            "/profile?debtReturn=1&debtIntentId=10"
        );
    });

    test("возвращает в мои заказы после продвижения", () => {
        expect(parsePaymentReturn(
            `${base}?target=/my-orders/1&promoReturn=1&orderId=23`
        )).toBe(
            "/my-orders/1?promoReturn=1&orderId=23"
        );
    });

    test("возвращает в обычный заказ", () => {
        expect(parsePaymentReturn(
            `${base}?target=/order/12&debtReturn=1`
        )).toBe(
            "/order/12?debtReturn=1"
        );
    });

    test("возвращает в экспресс-заказ", () => {
        expect(parsePaymentReturn(
            `${base}?target=/express-order/12`
        )).toBe("/express-order/12");
    });

    test("сохраняет признак отмены операции", () => {
        expect(parsePaymentReturn(
            `${base}?premiumReturn=0&provider=tbank`
        )).toBe(
            "/profile?premiumReturn=0&provider=tbank"
        );
    });

    test.each([
        "https://payment-return",
        "cargocamp://unknown",
        "cargocamp://payment-return/admin",
        "cargocamp://user@payment-return",
        "cargocamp://payment-return:123",
        "cargocamp://payment-return#fragment",
        "invalid",
        "",
    ])("отклоняет недопустимую ссылку: %s", url => {
        expect(parsePaymentReturn(url)).toBeNull();
    });

    test.each([
        "https://example.com",
        "//example.com",
        "/admin",
        "/login",
        "/my-orders/0",
        "/my-orders/../admin",
        "/order/-1",
    ])("отклоняет недопустимый маршрут: %s", target => {
        expect(parsePaymentReturn(
            `${base}?target=${encodeURIComponent(target)}`
        )).toBeNull();
    });

    test("удаляет неизвестные параметры", () => {
        expect(parsePaymentReturn(
            `${base}?bindReturn=1&admin=true&paid=true`
        )).toBe("/profile?bindReturn=1");
    });

    test("удаляет неизвестного провайдера", () => {
        expect(parsePaymentReturn(
            `${base}?bindReturn=1&provider=unknown`
        )).toBe("/profile?bindReturn=1");
    });

    test("удаляет некорректный статус возврата", () => {
        expect(parsePaymentReturn(
            `${base}?premiumReturn=success`
        )).toBe("/profile");
    });

    test("ограничивает длину параметров", () => {
        expect(parsePaymentReturn(
            `${base}?bindToken=${"a".repeat(257)}`
        )).toBe("/profile");
    });
});
