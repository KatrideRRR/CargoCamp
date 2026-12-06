"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    normalizeSbpBindingIntent,
    validateSbpBindingConsent,
    validateBindingRequestKey,
    canCompleteSbpBinding,
} = require("../services/tbankSbpBindingRules");

const valid = {
    userId: 1,
    purpose: "premium",
    paymentIntentId: 101,
    nspkBankId: "100000000111",
    agreementConfirmed: true,
};

test("СБП: разрешает добровольное сохранение счета", () => {
    const result = normalizeSbpBindingIntent(valid);

    assert.equal(result.userId, 1);
    assert.equal(result.paymentIntentId, 101);
    assert.equal(result.consentVersion, "1.0");
});

test("СБП: не принимает отсутствие согласия", () => {
    assert.throws(() =>
        normalizeSbpBindingIntent({
            ...valid,
            agreementConfirmed: false,
        })
    );
});

test("СБП: строка true не считается согласием", () => {
    assert.throws(() =>
        validateSbpBindingConsent("true")
    );
});

test("СБП: поддерживает сохранение при всех видах оплаты", () => {
    for (const purpose of [
        "premium",
        "debt",
        "promotion",
    ]) {
        assert.equal(
            normalizeSbpBindingIntent({
                ...valid,
                purpose,
            }).purpose,
            purpose
        );
    }
});

test("СБП: отклоняет неизвестное назначение платежа", () => {
    assert.throws(() =>
        normalizeSbpBindingIntent({
            ...valid,
            purpose: "unknown",
        })
    );
});

test("СБП: отклоняет некорректного пользователя", () => {
    assert.throws(() =>
        normalizeSbpBindingIntent({
            ...valid,
            userId: 0,
        })
    );
});

test("СБП: отклоняет некорректную покупку", () => {
    assert.throws(() =>
        normalizeSbpBindingIntent({
            ...valid,
            paymentIntentId: -1,
        })
    );
});

test("СБП: отклоняет некорректный идентификатор банка", () => {
    assert.throws(() =>
        normalizeSbpBindingIntent({
            ...valid,
            nspkBankId: "invalid",
        })
    );
});

test("СБП: проверяет RequestKey", () => {
    assert.equal(
        validateBindingRequestKey("12345678901234567890"),
        "12345678901234567890"
    );

    assert.throws(() =>
        validateBindingRequestKey("")
    );

    assert.throws(() =>
        validateBindingRequestKey("9".repeat(256))
    );
});

test("СБП: разрешает завершить ожидающую привязку", () => {
    assert.equal(
        canCompleteSbpBinding("pending"),
        true
    );
});

test("СБП: не восстанавливает отозванную привязку", () => {
    assert.equal(
        canCompleteSbpBinding("revoked"),
        false
    );
});

test("СБП: завершенная привязка не создается повторно", () => {
    for (const status of [
        "bound",
        "failed",
        "creating",
        "unknown",
    ]) {
        assert.equal(
            canCompleteSbpBinding(status),
            false
        );
    }
});

test("СБП RequestKey: принимает числовые строки", () => {
    for (const value of [
        "1",
        "123456789",
        "12345678901234567890",
        "9".repeat(255),
    ]) {
        assert.equal(
            validateBindingRequestKey(value),
            value
        );
    }
});

test("СБП RequestKey: отклоняет нечисловые строки", () => {
    for (const value of [
        "",
        "test-request",
        "123abc",
        "123-456",
        "123.456",
        "+123",
        "-123",
        " 123",
        "123 ",
        "123\n",
        "11111111-1111-4111-8111-111111111111",
    ]) {
        assert.throws(
            () => validateBindingRequestKey(value)
        );
    }
});

test("СБП RequestKey: отклоняет неподходящие типы", () => {
    for (const value of [
        null,
        undefined,
        123456,
        true,
        false,
        {},
        ["123456"],
    ]) {
        assert.throws(
            () => validateBindingRequestKey(value)
        );
    }
});

test("СБП RequestKey: сохраняет точность длинного идентификатора", () => {
    const value = "90071992547409931234567890";

    assert.equal(
        validateBindingRequestKey(value),
        value
    );

    assert.equal(
        typeof validateBindingRequestKey(value),
        "string"
    );
});

test("СБП RequestKey: проверяет максимальную длину", () => {
    assert.equal(
        validateBindingRequestKey("9".repeat(255)),
        "9".repeat(255)
    );

    assert.throws(
        () => validateBindingRequestKey(
            "9".repeat(256)
        )
    );
});
