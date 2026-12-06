"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    formatText,
    escapeHtml,
    formatDate,
    money,
    paymentLabel,
    statusLabel,
} = require("../utils/legalDocumentFormatting");

const {
    buildOrderContractDetails,
} = require("../services/orderContractDetailsService");

test("Документы: сохраняют русские имена", () => {
    assert.equal(
        formatText("Пётр Семёнович"),
        "Пётр Семёнович"
    );
});

test("Документы: сохраняют идентификаторы без пробелов", () => {
    assert.equal(formatText(123456), "123456");
});

test("Документы: используют десятичную запятую", () => {
    assert.equal(formatText(3.5), "3,5");
});

test("Документы: корректно форматируют копейки", () => {
    assert.equal(
        money(250050).replace(/\s/g, " "),
        "2 500,50 ₽"
    );
});

test("Документы: сохраняют отрицательные суммы", () => {
    assert.equal(
        money(-50000),
        "-500,00 ₽"
    );
});

test("Документы: нулевая сумма отличается от отсутствующей", () => {
    assert.equal(money(0), "0,00 ₽");
    assert.equal(money(null), "Не указано");
});

test("Документы: некорректные значения не попадают в PDF", () => {
    for (const value of [
        undefined,
        null,
        NaN,
        "undefined",
        "Invalid Date",
        "[object Object]",
    ]) {
        assert.equal(formatText(value), "Не указано");
    }
});

test("Документы: используют московское время", () => {
    assert.equal(
        formatDate("2026-12-06T09:00:00.000Z"),
        "06.12.2026, 12:00"
    );
});

test("Документы: защищают пользовательский текст от HTML", () => {
    assert.equal(
        escapeHtml("<script> & текст"),
        "&lt;script&gt; &amp; текст"
    );
});

test("Документы: переводят способы оплаты", () => {
    assert.equal(
        paymentLabel("cash"),
        "Прямая оплата исполнителю"
    );

    assert.equal(
        paymentLabel("guarantee"),
        "Гарантийная оплата"
    );

    assert.equal(
        paymentLabel("installment"),
        "Рассрочка"
    );
});

test("Документы: переводят системные статусы", () => {
    assert.equal(statusLabel("resolved"), "Решён");
    assert.equal(
        statusLabel("DEADLINE_EXPIRED"),
        "Срок оплаты истёк"
    );
});

test("Документы: не выводят технические формулы", () => {
    const result = buildOrderContractDetails({
        serviceDetails: {
            destinationAddress: "ул. Садовая, 10",
            helpersRequired: true,
            pricingBreakdown: [{formula: "INTERNAL"}],
            recommendedPrice: 3000,
            destinationCoordinates: {
                lat: 44.95,
                lng: 34.1,
            },
        },
    });

    assert.equal(result.rows.length, 2);

    assert.ok(
        result.rows.some(row =>
            row.label === "Адрес назначения" &&
            row.value === "ул. Садовая, 10"
        )
    );

    assert.ok(
        result.rows.some(row =>
            row.label === "Нужны грузчики" &&
            row.value === "Да"
        )
    );

    assert.ok(result.raw.pricingBreakdown);
});

test("Документы: переводят значения полей выбора", () => {
    const result = buildOrderContractDetails({
        serviceDetails: {
            workType: "installation",
        },
        subcategory: {
            formConfig: {
                fields: [{
                    key: "workType",
                    label: "Вид работы",
                    type: "select",
                    options: [{
                        value: "installation",
                        label: "Установка",
                    }],
                }],
            },
        },
    });

    assert.equal(result.rows[0].value, "Установка");
});
