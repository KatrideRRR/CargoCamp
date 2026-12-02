"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    normalizePremiumRequest,
    assertSamePremiumPurchase,
    isActivePremiumStatus,
    classifyProviderStatus,
    existingPremiumPaymentResponse,
} = require(
    "../services/premiumPaymentIntentRules"
);

const requestKey =
    "12345678-1234-4234-8234-123456789abc";

function request(overrides = {}) {
    return {
        userId: 7,
        provider: "tbank",
        duration: "7d",
        paymentMode: "saved_card",
        requestKey,
        agreementConfirmed: false,
        ...overrides,
    };
}

function intent(overrides = {}) {
    return {
        id: 15,
        user_id: 7,
        provider: "tbank",
        duration: "7d",
        payment_mode: "saved_card",
        amount_kopecks: 250000,
        agreement_confirmed: 0,
        request_key: requestKey,
        provider_payment_id: "12345",
        provider_status: "AUTHORIZED",
        payment_status: "pending",
        ...overrides,
    };
}

test("Поддерживает оба платёжных провайдера", () => {
    for (
        const provider of
        ["tbank", "yookassa"]
    ) {
        const result =
            normalizePremiumRequest(
                request({ provider })
            );

        assert.equal(
            result.provider,
            provider
        );

        assert.equal(
            result.amountKopecks,
            250000
        );
    }
});

test("Стоимость Premium на 30 дней", () => {
    const result =
        normalizePremiumRequest(
            request({ duration: "30d" })
        );

    assert.equal(
        result.amountKopecks,
        900000
    );
});

test("Не принимает стоимость от клиента", () => {
    const result =
        normalizePremiumRequest(
            request({ amountKopecks: 1 })
        );

    assert.equal(
        result.amountKopecks,
        250000
    );
});

test("Отклоняет неизвестный тариф", () => {
    assert.throws(() =>
        normalizePremiumRequest(
            request({ duration: "constructor" })
        )
    );
});

test("Отклоняет неверный requestKey", () => {
    assert.throws(() =>
        normalizePremiumRequest(
            request({ requestKey: "invalid" })
        )
    );
});

test("Требует согласие на привязку карты", () => {
    assert.throws(() =>
        normalizePremiumRequest(
            request({
                paymentMode: "redirect_bind",
            })
        )
    );
});

test("Разрешает привязку после согласия", () => {
    const result =
        normalizePremiumRequest(
            request({
                paymentMode: "redirect_bind",
                agreementConfirmed: true,
            })
        );

    assert.equal(
        result.agreementConfirmed,
        true
    );
});

test("Не принимает строку вместо согласия", () => {
    assert.throws(() =>
        normalizePremiumRequest(
            request({
                paymentMode: "redirect_bind",
                agreementConfirmed: "true",
            })
        )
    );
});

test("Повтор той же покупки разрешён", () => {
    assert.doesNotThrow(() =>
        assertSamePremiumPurchase(
            intent(),
            normalizePremiumRequest(
                request()
            )
        )
    );
});

test("Нельзя изменить банк существующей покупки", () => {
    assert.throws(() =>
        assertSamePremiumPurchase(
            intent(),
            normalizePremiumRequest(
                request({
                    provider: "yookassa",
                })
            )
        )
    );
});

test("Нельзя изменить тариф существующей покупки", () => {
    assert.throws(() =>
        assertSamePremiumPurchase(
            intent(),
            normalizePremiumRequest(
                request({
                    duration: "30d",
                })
            )
        )
    );
});

test("Нельзя изменить способ оплаты покупки", () => {
    assert.throws(() =>
        assertSamePremiumPurchase(
            intent(),
            normalizePremiumRequest(
                request({
                    paymentMode: "redirect",
                })
            )
        )
    );
});

test("Незавершённые покупки блокируют новую оплату", () => {
    for (
        const status of
        ["creating", "pending", "unknown"]
    ) {
        assert.equal(
            isActivePremiumStatus(status),
            true
        );
    }
});

test("Завершённые покупки позволяют продление", () => {
    assert.equal(
        isActivePremiumStatus("succeeded"),
        false
    );

    assert.equal(
        isActivePremiumStatus("failed"),
        false
    );
});

test("ЮKassa подтверждает succeeded", () => {
    assert.equal(
        classifyProviderStatus(
            "yookassa",
            "succeeded"
        ),
        "succeeded"
    );
});

test("Т-Банк подтверждает CONFIRMED", () => {
    assert.equal(
        classifyProviderStatus(
            "tbank",
            "CONFIRMED"
        ),
        "succeeded"
    );
});

test("AUTHORIZED не является финальной оплатой", () => {
    assert.equal(
        classifyProviderStatus(
            "tbank",
            "AUTHORIZED"
        ),
        "pending"
    );
});

test("Отмена ЮKassa считается отказом", () => {
    assert.equal(
        classifyProviderStatus(
            "yookassa",
            "canceled"
        ),
        "failed"
    );
});

test("Отказ Т-Банка считается отказом", () => {
    assert.equal(
        classifyProviderStatus(
            "tbank",
            "REJECTED"
        ),
        "failed"
    );
});

test("Неизвестный статус не разблокирует оплату", () => {
    assert.equal(
        classifyProviderStatus(
            "tbank",
            "UNKNOWN_STATUS"
        ),
        "unknown"
    );
});

test("Повтор успешного платежа возвращает успех", () => {
    const result =
        existingPremiumPaymentResponse(
            intent({
                payment_status: "succeeded",
                provider_status: "CONFIRMED",
            })
        );

    assert.equal(result.paid, true);
    assert.equal(result.reused, true);
    assert.equal(
        result.paymentProcessing,
        false
    );
});

test("Неопределённый платёж остаётся в обработке", () => {
    const result =
        existingPremiumPaymentResponse(
            intent({
                payment_status: "unknown",
            })
        );

    assert.equal(result.paid, false);
    assert.equal(
        result.paymentProcessing,
        true
    );
});

test("Повтор redirect возвращает существующую ссылку", () => {
    const result =
        existingPremiumPaymentResponse(
            intent({
                payment_mode: "redirect",
                confirmation_url:
                    "https://payment.example.test",
            })
        );

    assert.equal(
        result.confirmationUrl,
        "https://payment.example.test"
    );

    assert.equal(result.reused, true);
});

test("Не выдаёт ссылку для неопределённого платежа", () => {
    const result =
        existingPremiumPaymentResponse(
            intent({
                payment_status: "unknown",
                payment_mode: "redirect",
                confirmation_url:
                    "https://payment.example.test",
            })
        );

    assert.equal(
        result.confirmationUrl,
        null
    );
});

test("Подтверждённый отказ не отображается как успех", () => {
    const result =
        existingPremiumPaymentResponse(
            intent({
                payment_status: "failed",
                provider_status: "REJECTED",
            })
        );

    assert.equal(result.success, false);
    assert.equal(result.paid, false);
    assert.equal(
        result.paymentProcessing,
        false
    );
});
