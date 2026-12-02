"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    getPremiumBindingInitFields,
    getCardCredentials,
    validatePremiumBindingNotification,
} = require(
    "../services/tbankPremiumBindingValidation"
);

function fixture() {
    return {
        terminalKey: "TEST_TERMINAL",

        attempt: {
            binding_source: "premium",
            payment_id: "12345",
            user_id: 7,
            bank_order_id:
                "premium_7_7d_123456789",
            expected_amount_kopecks:
                250000,
        },

        notification: {
            PaymentId: "12345",
            OrderId:
                "premium_7_7d_123456789",
            TerminalKey: "TEST_TERMINAL",
            Amount: 250000,
            CustomerKey: "cargocamp_7",
            Status: "AUTHORIZED",
            Success: true,
            RebillId: "55555",
            CardId: "77777",
            Pan: "220000******1234",
        },

        verified: {
            PaymentId: "12345",
            OrderId:
                "premium_7_7d_123456789",
            TerminalKey: "TEST_TERMINAL",
            Amount: 250000,
            Status: "AUTHORIZED",
        },
    };
}

test("Создаёт параметры покупки с привязкой", () => {
    assert.deepEqual(
        getPremiumBindingInitFields(7),
        {
            CustomerKey: "cargocamp_7",
            Recurrent: "Y",
            PayType: "O",
        }
    );
});

test("Отклоняет неверного пользователя", () => {
    assert.throws(() =>
        getPremiumBindingInitFields(-1)
    );
});

test("Сохраняет только идентификаторы и маску карты", () => {
    assert.deepEqual(
        getCardCredentials(
            fixture().notification
        ),
        {
            rebillId: "55555",
            cardId: "77777",
            cardMask: "•••• 1234",
        }
    );
});

test("Не сохраняет карту без RebillId", () => {
    assert.equal(
        getCardCredentials({
            CardId: "123",
        }),
        null
    );
});

test("Не сохраняет карту без CardId", () => {
    assert.equal(
        getCardCredentials({
            RebillId: "123",
        }),
        null
    );
});

test("AUTHORIZED ещё не означает финальную оплату", () => {
    const result =
        validatePremiumBindingNotification(
            fixture()
        );

    assert.equal(
        result.paymentConfirmed,
        false
    );

    assert.ok(result.credentials);
});

test("Подтверждает финальную оплату через GetState", () => {
    const data = fixture();

    data.verified.Status = "CONFIRMED";

    const result =
        validatePremiumBindingNotification(
            data
        );

    assert.equal(
        result.paymentConfirmed,
        true
    );
});

test("Обрабатывает CONFIRMED без реквизитов карты", () => {
    const data = fixture();

    data.notification.Status = "CONFIRMED";
    data.verified.Status = "CONFIRMED";

    delete data.notification.RebillId;
    delete data.notification.CardId;

    const result =
        validatePremiumBindingNotification(
            data
        );

    assert.equal(
        result.paymentConfirmed,
        true
    );

    assert.equal(
        result.credentials,
        null
    );
});

test("Не требует CustomerKey в каждом уведомлении", () => {
    const data = fixture();

    delete data.notification.CustomerKey;

    assert.doesNotThrow(() =>
        validatePremiumBindingNotification(
            data
        )
    );
});

const invalidCases = [
    [
        "Неверная сумма уведомления",
        data => {
            data.notification.Amount = 1;
        },
    ],
    [
        "Неверная сумма GetState",
        data => {
            data.verified.Amount = 1;
        },
    ],
    [
        "Неверный пользователь",
        data => {
            data.attempt.user_id = 8;
        },
    ],
    [
        "Чужой CustomerKey",
        data => {
            data.notification.CustomerKey =
                "cargocamp_8";
        },
    ],
    [
        "Неверный терминал",
        data => {
            data.verified.TerminalKey =
                "OTHER";
        },
    ],
    [
        "Неверный PaymentId",
        data => {
            data.verified.PaymentId =
                "99999";
        },
    ],
    [
        "Неверный OrderId",
        data => {
            data.notification.OrderId =
                "premium_8_7d_123456789";
        },
    ],
    [
        "Неуспешная операция",
        data => {
            data.notification.Success = false;
        },
    ],
    [
        "Отклонённый платёж",
        data => {
            data.verified.Status =
                "REJECTED";
        },
    ],
    [
        "Привязка другого типа",
        data => {
            data.attempt.binding_source =
                "add_card";
        },
    ],
];

for (const [name, mutate] of invalidCases) {
    test(`Отклоняет: ${name}`, () => {
        const data = fixture();

        mutate(data);

        assert.throws(() =>
            validatePremiumBindingNotification(
                data
            )
        );
    });
}

test("Проверяет стоимость Premium на 30 дней", () => {
    const data = fixture();

    const orderId =
        "premium_7_30d_123456789";

    data.attempt.bank_order_id = orderId;
    data.attempt.expected_amount_kopecks =
        900000;

    data.notification.OrderId = orderId;
    data.notification.Amount = 900000;

    data.verified.OrderId = orderId;
    data.verified.Amount = 900000;

    assert.doesNotThrow(() =>
        validatePremiumBindingNotification(
            data
        )
    );
});
