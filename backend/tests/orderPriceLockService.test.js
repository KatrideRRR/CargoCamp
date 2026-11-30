const test = require("node:test");
const assert = require("node:assert/strict");

const {
    isOrderPriceLocked,
} = require("../services/orderPriceLockService");

const scenarios = [
    [
        "активный заказ без подтверждений",
        { status: "active", completedBy: [] },
        false,
    ],
    [
        "старый заказ с JSON-строкой",
        { status: "active", completedBy: "[]" },
        false,
    ],
    [
        "отсутствие подтверждений",
        { status: "active", completedBy: null },
        false,
    ],
    [
        "работа начата, но не завершена",
        {
            status: "active",
            completedBy: [],
            workStartedAt: new Date(),
        },
        false,
    ],
    [
        "один участник подтвердил завершение",
        { status: "active", completedBy: [20] },
        true,
    ],
    [
        "подтверждение в JSON-строке",
        { status: "active", completedBy: "[20]" },
        true,
    ],
    [
        "зафиксировано время окончания",
        {
            status: "active",
            completedBy: [],
            workEndedAt: new Date(),
        },
        true,
    ],
    [
        "зафиксирован почасовой расчёт",
        {
            status: "active",
            completedBy: [],
            hourlySettlement: {},
        },
        true,
    ],
    [
        "зафиксирована итоговая сумма",
        {
            status: "active",
            completedBy: [],
            settledPriceKopecks: 500000,
        },
        true,
    ],
    [
        "повреждённая итоговая сумма",
        {
            status: "active",
            completedBy: [],
            settledPriceKopecks: 0,
        },
        true,
    ],
    [
        "завершённый заказ",
        { status: "completed", completedBy: [] },
        true,
    ],
    [
        "повреждённый JSON подтверждений",
        { completedBy: "invalid" },
        true,
    ],
    [
        "некорректный объект подтверждений",
        { completedBy: {} },
        true,
    ],
    [
        "некорректная JSON-строка",
        { completedBy: "{}" },
        true,
    ],
    [
        "заказ отсутствует",
        null,
        true,
    ],
];

for (const [name, order, expected] of scenarios) {
    test(name, () => {
        assert.equal(
            isOrderPriceLocked(order),
            expected
        );
    });
}
