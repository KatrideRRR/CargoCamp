import {
    validatePremiumPayment,
    getPremiumAvailableCards,
    getPremiumPaymentEndpoint,
} from "../../src/utils/premiumPaymentOptions";

const defaults = {
    duration: "7d",
    provider: "yookassa",
    paymentMode: "redirect",
    agreementConfirmed: false,
};

test.each(["yookassa", "tbank"])(
    "Разрешает обычную оплату через %s",
    provider => {
        expect(
            validatePremiumPayment({
                ...defaults,
                provider,
            })
        ).toBeNull();
    }
);

test.each(["yookassa", "tbank"])(
    "Разрешает оплату сохранённой картой %s",
    provider => {
        expect(
            validatePremiumPayment({
                ...defaults,
                provider,
                paymentMode: "saved_card",
            })
        ).toBeNull();
    }
);

test.each(["7d", "30d"])(
    "Поддерживает тариф %s",
    duration => {
        expect(
            validatePremiumPayment({
                ...defaults,
                duration,
                provider: "tbank",
                paymentMode: "saved_card",
            })
        ).toBeNull();
    }
);

test("Требует согласие при привязке карты ЮKassa", () => {
    expect(
        validatePremiumPayment({
            ...defaults,
            paymentMode: "redirect_bind",
        })
    ).not.toBeNull();
});

test("Разрешает привязку ЮKassa после согласия", () => {
    expect(
        validatePremiumPayment({
            ...defaults,
            paymentMode: "redirect_bind",
            agreementConfirmed: true,
        })
    ).toBeNull();
});

test("Не разрешает пока неподдерживаемую привязку Т-Банка", () => {
    expect(
        validatePremiumPayment({
            ...defaults,
            provider: "tbank",
            paymentMode: "redirect_bind",
            agreementConfirmed: true,
        })
    ).not.toBeNull();
});

test("Отклоняет неизвестного провайдера", () => {
    expect(
        validatePremiumPayment({
            ...defaults,
            provider: "unknown",
        })
    ).not.toBeNull();
});

test("Отклоняет неизвестный способ оплаты", () => {
    expect(
        validatePremiumPayment({
            ...defaults,
            paymentMode: "unknown",
        })
    ).not.toBeNull();
});

test("Отклоняет неизвестный тариф", () => {
    expect(
        validatePremiumPayment({
            ...defaults,
            duration: "365d",
        })
    ).not.toBeNull();
});

test("Показывает карты обоих провайдеров", () => {
    const cards = [
        {
            id: "yookassa",
            title: "Карта 1111",
        },
        {
            id: "tbank",
            title: "Карта 2222",
        },
    ];

    expect(
        getPremiumAvailableCards(cards)
    ).toEqual(cards);
});

test("Показывает карту Т-Банка без карты ЮKassa", () => {
    const cards = [
        {
            id: "tbank",
            title: "Карта 2222",
        },
    ];

    expect(
        getPremiumAvailableCards(cards)
    ).toEqual(cards);
});

test("Исключает неподдерживаемые карты", () => {
    expect(
        getPremiumAvailableCards([
            null,
            {},
            { id: "unknown" },
            { id: "tbank" },
        ])
    ).toEqual([
        { id: "tbank" },
    ]);
});

test("Обрабатывает отсутствие списка карт", () => {
    expect(
        getPremiumAvailableCards(null)
    ).toEqual([]);
});

test("Выбирает правильные платёжные endpoints", () => {
    expect(
        getPremiumPaymentEndpoint("tbank")
    ).toBe(
        "/api/tbank-payments/premium/create"
    );

    expect(
        getPremiumPaymentEndpoint("yookassa")
    ).toBe(
        "/api/payments/premium/create"
    );
});

test("Не отправляет платёж неизвестному провайдеру", () => {
    expect(() =>
        getPremiumPaymentEndpoint("unknown")
    ).toThrow();
});
