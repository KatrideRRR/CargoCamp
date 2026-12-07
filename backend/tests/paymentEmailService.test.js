"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    smtpConfig,
    buildPaymentEmail,
    classifySmtpError,
    createPaymentEmailWorker,
} = require("../services/paymentEmailService");

const payment = {
    id: 1,
    provider: "tbank",
    payment_id: "payment-123",
    user_id: 7,
    purpose: "commission",
    amount_kopecks: 20000,
};

function setup({
    email = "customer@example.test",
    sendError = null,
    configured = true,
} = {}) {
    const calls = {
        discover: 0,
        sent: [],
        finished: [],
    };

    let pending = true;

    const run = createPaymentEmailWorker({
        store: {
            async discover() {
                calls.discover++;
            },

            async markStale() {},

            async listPending() {
                return pending ? [{ id: 1 }] : [];
            },

            async claim() {
                if (!pending) return null;

                pending = false;

                return {
                    ...payment,
                    attempts: 1,
                };
            },

            async finish(row, result) {
                calls.finished.push(result);
            },
        },

        async getEmail() {
            return email;
        },

        sendEmail: configured
            ? async (row, recipient) => {
                calls.sent.push({ row, recipient });

                if (sendError) {
                    throw sendError;
                }
            }
            : null,
    });

    return { run, calls };
}

test("SMTP без настроек не подключается", () => {
    assert.equal(smtpConfig({}), null);
});

test("SMTP использует TLS на порту 465", () => {
    const config = smtpConfig({
        PAYMENT_SMTP_HOST: "smtp.example.test",
        PAYMENT_SMTP_USER: "sender@example.test",
        PAYMENT_SMTP_PASSWORD: "test",
    });

    assert.equal(config.port, 465);
    assert.equal(config.secure, true);
});

test("SMTP на порту 587 требует STARTTLS", () => {
    const config = smtpConfig({
        PAYMENT_SMTP_HOST: "smtp.example.test",
        PAYMENT_SMTP_PORT: "587",
        PAYMENT_SMTP_USER: "sender@example.test",
        PAYMENT_SMTP_PASSWORD: "test",
    });

    assert.equal(config.secure, false);
    assert.equal(config.requireTLS, true);
});

for (const purpose of [
    "premium",
    "promotion",
    "debt",
    "commission",
]) {
    test(`Формирует уведомление: ${purpose}`, () => {
        const message = buildPaymentEmail(
            { ...payment, purpose },
            "customer@example.test",
            "sender@example.test"
        );

        assert.equal(
            message.to.address,
            "customer@example.test"
        );

        assert.match(message.text, /200,00/);

        assert.match(
            message.text,
            /https:\/\/cargocamp\.ru\/profile/
        );
    });
}

test("Повтор имеет тот же Message-ID", () => {
    const args = [
        payment,
        "customer@example.test",
        "sender@example.test",
    ];

    assert.equal(
        buildPaymentEmail(...args).messageId,
        buildPaymentEmail(...args).messageId
    );
});

test("Запрещает несколько получателей", () => {
    assert.throws(() => buildPaymentEmail(
        payment,
        "one@example.test,two@example.test",
        "sender@example.test"
    ));
});

test("Успешное письмо не отправляется повторно", async () => {
    const { run, calls } = setup();

    await run();
    await run();

    assert.equal(calls.sent.length, 1);
    assert.deepEqual(calls.finished, [{
        status: "sent",
    }]);
});

test("При отсутствии email письмо остаётся в очереди", async () => {
    const { run, calls } = setup({ email: null });

    await run();

    assert.equal(calls.sent.length, 0);
    assert.equal(calls.finished[0].status, "pending");
});

test("Без SMTP очередь сохраняется, отправка не начинается", async () => {
    const { run, calls } = setup({
        configured: false,
    });

    const result = await run();

    assert.equal(calls.discover, 1);
    assert.equal(calls.sent.length, 0);
    assert.equal(result.skipped, true);
});

test("Явный временный отказ разрешает повтор письма", async () => {
    const { run, calls } = setup({
        sendError: {
            responseCode: 451,
        },
    });

    await run();

    assert.equal(calls.finished[0].status, "pending");
    assert.equal(calls.finished[0].error, "SMTP_451");
});

test("Неизвестный результат не повторяется автоматически", async () => {
    const { run, calls } = setup({
        sendError: new Error("Timeout"),
    });

    await run();

    assert.equal(calls.finished[0].status, "unknown");
});

test("Постоянный отказ сохраняется отдельно", () => {
    assert.equal(
        classifySmtpError({ responseCode: 550 }).status,
        "failed"
    );
});
