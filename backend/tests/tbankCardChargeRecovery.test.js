"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    recoverRejectedCardCharge,
} = require("../services/tbankCardChargeRecovery");

async function scenario({
    code = "103",
    status = "NEW",
    stateOverrides = {},
    error = null,
    cancelFails = false,
} = {}) {
    const calls = [];

    const message = await recoverRejectedCardCharge({
        paymentId: "12345",
        orderId: "test_order",
        amountKopecks: 250000,
        terminalKey: "TEST_TERMINAL",

        error: error || Object.assign(
            new Error("Bank rejected payment"),
            {
                name: "TBankApiError",
                bankErrorCode: code,
            }
        ),

        async requestTBank(method, payload) {
            calls.push({ method, payload });

            if (method === "GetState") {
                return {
                    Success: true,
                    PaymentId: "12345",
                    OrderId: "test_order",
                    TerminalKey: "TEST_TERMINAL",
                    Amount: 250000,
                    Status: status,
                    ...stateOverrides,
                };
            }

            if (method === "Cancel") {
                if (cancelFails) {
                    throw new Error("Cancel unavailable");
                }

                return {
                    Success: true,
                    Status: "CANCELED",
                };
            }

            assert.fail(`Unexpected bank method: ${method}`);
        },
    });

    return {
        message,
        methods: calls.map(call => call.method),
        calls,
    };
}

test("Недостаточно средств: отменяет неоплаченный NEW", async () => {
    const result = await scenario();

    assert.deepEqual(result.methods, ["GetState", "Cancel"]);
    assert.match(result.message, /Недостаточно средств/);

    assert.deepEqual(result.calls[1].payload, {
        PaymentId: "12345",
    });
});

test("Отказ терминала обрабатывается общим механизмом", async () => {
    const result = await scenario({ code: "10" });

    assert.deepEqual(result.methods, ["GetState", "Cancel"]);
});

test("Подтверждённый платёж не отменяется", async () => {
    const result = await scenario({
        status: "CONFIRMED",
    });

    assert.deepEqual(result.methods, ["GetState"]);
});

test("Операция в процессе авторизации не отменяется", async () => {
    const result = await scenario({
        status: "AUTHORIZING",
    });

    assert.deepEqual(result.methods, ["GetState"]);
});

test("Неопределённый результат не приводит к отмене", async () => {
    const result = await scenario({
        error: new Error("Network timeout"),
    });

    assert.deepEqual(result.methods, []);
});

test("Неизвестный банковский статус не считается отказом", async () => {
    const result = await scenario({
        code: "1018",
    });

    assert.deepEqual(result.methods, []);
});

test("Несовпадение суммы исключает отмену", async () => {
    const result = await scenario({
        stateOverrides: { Amount: 900000 },
    });

    assert.deepEqual(result.methods, ["GetState"]);
});

test("Несовпадение OrderId исключает отмену", async () => {
    const result = await scenario({
        stateOverrides: { OrderId: "another_order" },
    });

    assert.deepEqual(result.methods, ["GetState"]);
});

test("Несовпадение PaymentId исключает отмену", async () => {
    const result = await scenario({
        stateOverrides: { PaymentId: "99999" },
    });

    assert.deepEqual(result.methods, ["GetState"]);
});

test("Несовпадение терминала исключает отмену", async () => {
    const result = await scenario({
        stateOverrides: {
            TerminalKey: "ANOTHER_TERMINAL",
        },
    });

    assert.deepEqual(result.methods, ["GetState"]);
});

test("Ошибка Cancel не запускает повторное списание", async () => {
    const result = await scenario({
        cancelFails: true,
    });

    assert.deepEqual(result.methods, ["GetState", "Cancel"]);
});
