"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    loadIsolatedService,
} = require("./helpers/loadIsolatedService");

function setup(response) {
    const calls = [];

    const service = loadIsolatedService(
        "tbankSbpService.js",
        {
            "../config/tbankClient": {
                async requestTBank(method, payload) {
                    calls.push({ method, payload });
                    return response;
                },
            },
        }
    );

    return { service, calls };
}

test("СБП: получает банки для iOS", async () => {
    const { service, calls } = setup({
        Success: true,
        BankList: [
            {
                BankId: "test-bank",
                BankName: "Тестовый банк",
                NspkBankId: "100000000001",
                BankOrder: 1,
            },
        ],
    });

    const banks = await service.getSbpBanks({
        platform: "ios",
    });

    assert.equal(banks.length, 1);
    assert.equal(banks[0].bankId, "test-bank");
    assert.equal(banks[0].name, "Тестовый банк");

    assert.deepEqual(calls[0], {
        method: "GetQrBankList",
        payload: {
            ScenarioType: "qr",
            Device: {
                Type: "mobile",
                Os: "iOS",
            },
            PaymentMethod: "SBP",
        },
    });
});

test("СБП: получает банки для Android", async () => {
    const { service, calls } = setup({
        Success: true,
        BankList: [],
    });

    await service.getSbpBanks({
        platform: "android",
    });

    assert.equal(
        calls[0].payload.Device.Os,
        "Android"
    );
});

test("СБП: получает банки для привязки счета", async () => {
    const { service, calls } = setup({
        Success: true,
        BankList: [],
    });

    await service.getSbpBanks({
        platform: "ios",
        binding: true,
    });

    assert.equal(
        calls[0].payload.ScenarioType,
        "sub"
    );
});

test("СБП: формирует ссылку выбранного банка", async () => {
    const { service, calls } = setup({
        Success: true,
        PaymentId: "12345",
        Data: "bank100000000001://test",
    });

    const result = await service.getSbpPaymentLink({
        paymentId: "12345",
        bankId: "test-bank",
    });

    assert.deepEqual(calls[0], {
        method: "GetQr",
        payload: {
            PaymentId: "12345",
            DataType: "PAYLOAD",
            PaymentMethod: "SBP",
            BankId: "test-bank",
        },
    });

    assert.equal(
        result.paymentUrl,
        "bank100000000001://test"
    );
});

test("СБП: поддерживает оплату без выбранного банка", async () => {
    const { service, calls } = setup({
        Success: true,
        PaymentId: "12345",
        Data: "https://qr.nspk.ru/test",
    });

    const result = await service.getSbpPaymentLink({
        paymentId: "12345",
    });

    assert.equal(
        calls[0].payload.BankId,
        undefined
    );

    assert.equal(
        result.paymentUrl,
        "https://qr.nspk.ru/test"
    );
});

test("СБП: отклоняет несовпадающий PaymentId", async () => {
    const { service } = setup({
        Success: true,
        PaymentId: "99999",
        Data: "https://qr.nspk.ru/test",
    });

    await assert.rejects(
        service.getSbpPaymentLink({
            paymentId: "12345",
        }),
        /Некорректный ответ банка/
    );
});

test("СБП: отклоняет пустую платёжную ссылку", async () => {
    const { service } = setup({
        Success: true,
        PaymentId: "12345",
        Data: "",
    });

    await assert.rejects(
        service.getSbpPaymentLink({
            paymentId: "12345",
        })
    );
});

test("СБП: отклоняет неизвестную платформу", async () => {
    const { service, calls } = setup({});

    await assert.rejects(
        service.getSbpBanks({
            platform: "unknown",
        })
    );

    assert.equal(calls.length, 0);
});

test("СБП: отклоняет некорректный PaymentId", async () => {
    const { service, calls } = setup({});

    await assert.rejects(
        service.getSbpPaymentLink({
            paymentId: "invalid",
        })
    );

    assert.equal(calls.length, 0);
});

test("СБП: отклоняет поврежденный список банков", async () => {
    const { service } = setup({
        Success: true,
        BankList: null,
    });

    await assert.rejects(
        service.getSbpBanks({
            platform: "ios",
        })
    );
});

test("СБП: находит банк по постоянному идентификатору НСПК", async () => {
    const { service, calls } = setup({
        Success: true,
        BankList: [
            {
                BankId: "current-ios-bank-id",
                NspkBankId: "100000000111",
                BankName: "Сбербанк",
            },
        ],
    });

    const bank = await service.resolveSbpBank({
        platform: "ios",
        nspkBankId: "100000000111",
    });

    assert.equal(
        bank.bankId,
        "current-ios-bank-id"
    );

    assert.equal(bank.name, "Сбербанк");
    assert.equal(calls.length, 1);
});

test("СБП: получает отдельный BankId для привязки", async () => {
    const { service, calls } = setup({
        Success: true,
        BankList: [
            {
                BankId: "current-binding-bank-id",
                NspkBankId: "100000000111",
                BankName: "Сбербанк",
            },
        ],
    });

    const bank = await service.resolveSbpBank({
        platform: "android",
        nspkBankId: "100000000111",
        binding: true,
    });

    assert.equal(
        bank.bankId,
        "current-binding-bank-id"
    );

    assert.equal(
        calls[0].payload.ScenarioType,
        "sub"
    );

    assert.equal(
        calls[0].payload.Device.Os,
        "Android"
    );
});

test("СБП: недоступный банк не заменяется другим автоматически", async () => {
    const { service } = setup({
        Success: true,
        BankList: [],
    });

    await assert.rejects(
        service.resolveSbpBank({
            platform: "ios",
            nspkBankId: "100000000111",
        }),
        /Выбранный банк недоступен/
    );
});

test("СБП: отклоняет некорректный идентификатор НСПК", async () => {
    const { service, calls } = setup({});

    await assert.rejects(
        service.resolveSbpBank({
            nspkBankId: "invalid",
        })
    );

    assert.equal(calls.length, 0);
});

test("СБП: сохраняет RequestKey из ответа GetQr", async () => {
    const { service } = setup({
        Success: true,
        PaymentId: "12345",
        Data: "https://qr.nspk.ru/test",
        RequestKey: "12345678901234567890",
    });

    const result = await service.getSbpPaymentLink({
        paymentId: "12345",
    });

    assert.equal(
        result.requestKey,
        "12345678901234567890"
    );
});

test("СБП: обычная оплата не требует RequestKey", async () => {
    const { service } = setup({
        Success: true,
        PaymentId: "12345",
        Data: "https://qr.nspk.ru/test",
    });

    const result = await service.getSbpPaymentLink({
        paymentId: "12345",
    });

    assert.equal(result.requestKey, null);
});

test("СБП: отклоняет слишком длинный RequestKey", async () => {
    const { service } = setup({
        Success: true,
        PaymentId: "12345",
        Data: "https://qr.nspk.ru/test",
        RequestKey: "9".repeat(256),
    });

    await assert.rejects(
        service.getSbpPaymentLink({
            paymentId: "12345",
        })
    );
});

test("СБП: запрашивает состояние привязки счета", async () => {
    const { service, calls } = setup({
        Success: true,
        RequestKey: "12345678901234567890",
    });

    const result = await service.getSbpBindingState({
        requestKey: "12345678901234567890",
    });

    assert.equal(result.Success, true);

    assert.deepEqual(calls, [
        {
            method: "GetAddAccountQrState",
            payload: {
                RequestKey: "12345678901234567890",
            },
        },
    ]);
});

test("СБП: не проверяет пустой RequestKey", async () => {
    const { service, calls } = setup({});

    await assert.rejects(
        service.getSbpBindingState({
            requestKey: "",
        })
    );

    assert.equal(calls.length, 0);
});

test("СБП: не проверяет слишком длинный RequestKey", async () => {
    const { service, calls } = setup({});

    await assert.rejects(
        service.getSbpBindingState({
            requestKey: "9".repeat(256),
        })
    );

    assert.equal(calls.length, 0);
});
