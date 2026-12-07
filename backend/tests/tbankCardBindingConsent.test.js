"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    loadIsolatedService,
} = require("./helpers/loadIsolatedService");

function setup() {
    const calls = {
        users: 0,
        bank: [],
        writes: [],
    };

    const service = loadIsolatedService(
        "tbankCardBindingService.js",
        {
            sequelize: {
                QueryTypes: {
                    SELECT: "SELECT",
                },
            },

            "../models": {
                User: {
                    async findByPk(id) {
                        calls.users++;

                        return { id };
                    },
                },

                sequelize: {
                    async query(sql, options) {
                        calls.writes.push({
                            sql,
                            ...options.replacements,
                        });

                        return [];
                    },
                },
            },

            "./tbankBindingGenerationService": {
                async nextBindingGeneration() {
                    return 2;
                },
            },

            "./tbankSavedCardService": {
                assertCardStorageReady() {},
            },

            "../config/tbankClient": {
                async requestTBank(method, payload) {
                    calls.bank.push({ method, payload });

                    return {
                        Success: true,
                        PaymentId: "test-payment",
                        RequestKey: "test-request",
                        PaymentURL:
                            "https://payment.example.test/bind",
                    };
                },
            },
        }
    );

    return {
        service,
        calls,
    };
}

const consent = {
    agreementConfirmed: true,
    agreementVersion: "card-binding-v2",
    notificationEmail: "customer@example.test",
};

test("Привязка без согласия отклоняется до обращения в банк", async () => {
    const { service, calls } = setup();

    await assert.rejects(
        service.createTBankCardBinding(7, {
            ...consent,
            agreementConfirmed: false,
        }),
        { httpStatus: 400 }
    );

    assert.equal(calls.users, 0);
    assert.equal(calls.bank.length, 0);
    assert.equal(calls.writes.length, 0);
});

test("Устаревшая версия соглашения не принимается", async () => {
    const { service, calls } = setup();

    await assert.rejects(
        service.createTBankCardBinding(7, {
            ...consent,
            agreementVersion: "card-binding-v1",
        }),
        { httpStatus: 400 }
    );

    assert.equal(calls.bank.length, 0);
});

for (const email of [
    "",
    "invalid",
    "test@",
    "test example@mail.ru",
    "test@mail.ru\r\nBcc: other@mail.ru",
    "a".repeat(255) + "@mail.ru",
]) {
    test(`Отклоняет некорректный email: ${JSON.stringify(email.slice(0, 40))}`, async () => {
        const { service, calls } = setup();

        await assert.rejects(
            service.createTBankCardBinding(7, {
                ...consent,
                notificationEmail: email,
            }),
            { httpStatus: 400 }
        );

        assert.equal(calls.bank.length, 0);
        assert.equal(calls.writes.length, 0);
    });
}

test("Сохраняет согласие, версию, дату и email, не меняя AddCard", async () => {
    const { service, calls } = setup();

    const result =
        await service.createTBankCardBinding(7, {
            ...consent,
            notificationEmail:
                " customer@example.test ",
        });

    assert.equal(result.success, true);

    assert.deepEqual(calls.bank, [{
        method: "AddCard",
        payload: {
            CustomerKey: "cargocamp_7",
            CheckType: "3DSHOLD",
        },
    }]);

    assert.equal(calls.writes.length, 1);

    const row = calls.writes[0];

    assert.equal(row.userId, 7);
    assert.equal(row.agreementVersion, "card-binding-v2");
    assert.equal(row.notificationEmail, "customer@example.test");

    assert.ok(
        row.agreementAcceptedAt instanceof Date
    );
});
