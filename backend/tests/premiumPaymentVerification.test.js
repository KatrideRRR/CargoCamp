"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    parseRublesToKopecks,
    verifyPremiumPayment,
} = require(
    "../services/premiumPaymentVerification"
);

function tbankFixture() {
    return {
        terminalKey: "TEST_TERMINAL",

        intent: {
            id: 15,
            user_id: 7,
            provider: "tbank",
            duration: "7d",
            amount_kopecks: 250000,
            provider_payment_id: "12345",
            provider_order_id:
                "premium_7_7d_123456789",
        },

        payment: {
            PaymentId: "12345",
            OrderId:
                "premium_7_7d_123456789",
            TerminalKey:
                "TEST_TERMINAL",
            Amount: 250000,
            Status: "CONFIRMED",
        },
    };
}

function yooFixture() {
    return {
        intent: {
            id: 15,
            user_id: 7,
            provider: "yookassa",
            duration: "7d",
            amount_kopecks: 250000,
            provider_payment_id:
                "yoo-payment-15",
        },

        payment: {
            id: "yoo-payment-15",
            status: "succeeded",
            paid: true,

            amount: {
                value: "2500.00",
                currency: "RUB",
            },

            metadata: {
                type: "premium",
                userId: "7",
                duration: "7d",
                premiumIntentId: "15",
            },
        },
    };
}

test("Корректно переводит рубли в копейки", () => {
    assert.equal(
        parseRublesToKopecks("2500.00"),
        250000
    );

    assert.equal(
        parseRublesToKopecks("9000.00"),
        900000
    );

    assert.equal(
        parseRublesToKopecks("10.99"),
        1099
    );
});

for (const value of [
    null,
    undefined,
    2500,
    "2500",
    "2500.001",
    "-1.00",
    "abc",
]) {
    test(
        `Отклоняет неверную сумму: ${value}`,
        () => {
            assert.throws(() =>
                parseRublesToKopecks(value)
            );
        }
    );
}

test("Подтверждает корректный платёж Т-Банка", () => {
    const result =
        verifyPremiumPayment(
            tbankFixture()
        );

    assert.equal(
        result.paymentStatus,
        "succeeded"
    );

    assert.equal(
        result.amountKopecks,
        250000
    );
});

test("Подтверждает корректный платёж ЮKassa", () => {
    const result =
        verifyPremiumPayment(
            yooFixture()
        );

    assert.equal(
        result.paymentStatus,
        "succeeded"
    );
});

test("AUTHORIZED не активирует Premium", () => {
    const data = tbankFixture();

    data.payment.Status =
        "AUTHORIZED";

    assert.equal(
        verifyPremiumPayment(data)
            .paymentStatus,
        "pending"
    );
});

test("Ожидающий платёж ЮKassa не активирует Premium", () => {
    const data = yooFixture();

    data.payment.status =
        "pending";

    data.payment.paid = false;

    assert.equal(
        verifyPremiumPayment(data)
            .paymentStatus,
        "pending"
    );
});

test("Отказ Т-Банка завершает неуспешную попытку", () => {
    const data = tbankFixture();

    data.payment.Status =
        "REJECTED";

    assert.equal(
        verifyPremiumPayment(data)
            .paymentStatus,
        "failed"
    );
});

test("Отмена ЮKassa завершает неуспешную попытку", () => {
    const data = yooFixture();

    data.payment.status =
        "canceled";

    data.payment.paid = false;

    assert.equal(
        verifyPremiumPayment(data)
            .paymentStatus,
        "failed"
    );
});

const cases = [
    [
        "Неверная сумма Т-Банка",
        tbankFixture,
        data => {
            data.payment.Amount = 1;
        },
    ],
    [
        "Неверный терминал",
        tbankFixture,
        data => {
            data.payment.TerminalKey =
                "OTHER";
        },
    ],
    [
        "Чужой номер заказа",
        tbankFixture,
        data => {
            data.payment.OrderId =
                "premium_8_7d_123";
        },
    ],
    [
        "Чужой PaymentId",
        tbankFixture,
        data => {
            data.payment.PaymentId =
                "99999";
        },
    ],
    [
        "Неверная валюта",
        yooFixture,
        data => {
            data.payment.amount.currency =
                "USD";
        },
    ],
    [
        "Неверная сумма ЮKassa",
        yooFixture,
        data => {
            data.payment.amount.value =
                "1.00";
        },
    ],
    [
        "Чужой пользователь",
        yooFixture,
        data => {
            data.payment.metadata.userId =
                "8";
        },
    ],
    [
        "Чужое платёжное намерение",
        yooFixture,
        data => {
            data.payment.metadata.premiumIntentId =
                "16";
        },
    ],
    [
        "Неверный тариф",
        yooFixture,
        data => {
            data.payment.metadata.duration =
                "30d";
        },
    ],
    [
        "Не подтверждённый succeeded",
        yooFixture,
        data => {
            data.payment.paid = false;
        },
    ],
    [
        "Платёж другого назначения",
        yooFixture,
        data => {
            data.payment.metadata.type =
                "debt";
        },
    ],
];

for (const [name, fixture, mutate] of cases) {
    test(`Отклоняет: ${name}`, () => {
        const data = fixture();

        mutate(data);

        assert.throws(() =>
            verifyPremiumPayment(data)
        );
    });
}

test("Поддерживает тариф на 30 дней", () => {
    const data = tbankFixture();

    data.intent.duration = "30d";

    data.intent.amount_kopecks =
        900000;

    data.intent.provider_order_id =
        "premium_7_30d_123456789";

    data.payment.OrderId =
        data.intent.provider_order_id;

    data.payment.Amount =
        900000;

    assert.equal(
        verifyPremiumPayment(data)
            .amountKopecks,
        900000
    );
});

test("Неизвестный статус сохраняет блокировку", () => {
    const data = tbankFixture();

    data.payment.Status =
        "UNKNOWN";

    assert.equal(
        verifyPremiumPayment(data)
            .paymentStatus,
        "unknown"
    );
});

test("Canceled 30-day Premium with zero amount releases payment", () => {
    const data = tbankFixture();

    data.intent.duration = "30d";
    data.intent.amount_kopecks = 900000;
    data.intent.provider_order_id =
        "premium_7_30d_123456789";

    data.payment.OrderId = data.intent.provider_order_id;
    data.payment.Success = true;
    data.payment.Status = "CANCELED";
    data.payment.Amount = 0;

    const result = verifyPremiumPayment(data);

    assert.equal(result.paymentStatus, "failed");
});

test("Canceled zero amount does not bypass payment identity", () => {
    const data = tbankFixture();

    data.payment.Success = true;
    data.payment.Status = "CANCELED";
    data.payment.Amount = 0;
    data.payment.PaymentId = "another-payment";

    assert.throws(() => verifyPremiumPayment(data));
});
