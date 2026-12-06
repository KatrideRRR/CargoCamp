"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    loadIsolatedService,
} = require("./helpers/loadIsolatedService");

const rules = require(
    "../services/tbankSbpBindingRules"
);

const input = {
    userId: 1,
    paymentIntentId: 101,
    nspkBankId: "100000000111",
    agreementConfirmed: true,
};

function setup(options = {}) {
    const calls = [];

    const purchase = {
        id: 101,
        user_id: 1,
        provider: "tbank",
        payment_mode: "sbp_bind",
        agreement_confirmed: 1,
        nspk_bank_id: "100000000111",
        provider_order_id: "premium_1_7d_test",
        provider_payment_id: null,
        amount_kopecks: 250000,
        payment_status: "creating",
        ...options.purchase,
    };

    let existing = options.existing || null;

    const service = loadIsolatedService(
        "tbankSbpBindingService.js",
        {
            sequelize: {
                QueryTypes: {
                    SELECT: "SELECT",
                },
            },
            "../services/tbankSbpBindingRules": rules,
            "./tbankSbpBindingRules": rules,

            "./tbankSbpPaymentPurposeRules":
                require("../services/tbankSbpPaymentPurposeRules"),

            "../models": {
                User: {
                    async findByPk() {
                        return options.noUser
                            ? null
                            : { id: 1 };
                    },
                },

                sequelize: {
                    async transaction(callback) {
                        return callback({
                            LOCK: {
                                UPDATE: "UPDATE",
                            },
                        });
                    },

                    async query(sql, params) {
                        calls.push({ sql, params });

                        if (
                            sql.includes(
                                "FROM premium_payment_intents"
                            )
                        ) {
                            return options.foreign
                                ? []
                                : [purchase];
                        }

                        if (
                            sql.includes(
                                "INSERT INTO tbank_sbp_binding_intents"
                            )
                        ) {
                            existing = {
                                id: 55,
                                status: "creating",
                            };

                            return [];
                        }

                        if (
                            sql.includes(
                                "FROM tbank_sbp_binding_intents"
                            )
                        ) {
                            return existing
                                ? [existing]
                                : [];
                        }

                        throw new Error(
                            "Unexpected SQL"
                        );
                    },
                },
            },
        }
    );

    return { service, calls };
}

test("СБП binding: регистрирует согласие до обращения в банк", async () => {
    const { service, calls } = setup();

    const result =
        await service.registerPremiumSbpBinding(input);

    assert.equal(result.created, true);
    assert.equal(result.id, 55);

    const insert = calls.find(
        c => c.sql.includes("INSERT INTO")
    );

    assert.equal(
        insert.params.replacements.amount,
        250000
    );

    assert.equal(
        insert.params.replacements.userId,
        1
    );

    assert.equal(
        insert.params.replacements.bankId,
        "100000000111"
    );
});

test("СБП binding: не регистрирует без согласия", async () => {
    const { service, calls } = setup();

    await assert.rejects(
        service.registerPremiumSbpBinding({
            ...input,
            agreementConfirmed: false,
        })
    );

    assert.equal(calls.length, 0);
});

test("СБП binding: запрещает чужую покупку", async () => {
    const { service, calls } = setup({
        foreign: true,
    });

    await assert.rejects(
        service.registerPremiumSbpBinding(input)
    );

    assert.equal(
        calls.some(c => c.sql.includes("INSERT INTO")),
        false
    );
});

test("СБП binding: запрещает покупку ЮKassa", async () => {
    const { service } = setup({
        purchase: {
            provider: "yookassa",
        },
    });

    await assert.rejects(
        service.registerPremiumSbpBinding(input)
    );
});

test("СБП binding: запрещает привязку после Init", async () => {
    const { service } = setup({
        purchase: {
            payment_status: "pending",
            provider_payment_id: "12345",
        },
    });

    await assert.rejects(
        service.registerPremiumSbpBinding(input)
    );
});

test("СБП binding: повтор не создает вторую запись", async () => {
    const { service, calls } = setup({
        existing: {
            id: 55,
            user_id: 1,
            status: "pending",
            nspk_bank_id: "100000000111",
            provider_order_id: "premium_1_7d_test",
            expected_amount_kopecks: 250000,
        },
    });

    const result =
        await service.registerPremiumSbpBinding(input);

    assert.equal(result.created, false);
    assert.equal(result.id, 55);

    assert.equal(
        calls.some(c => c.sql.includes("INSERT INTO")),
        false
    );
});

test("СБП binding: нельзя подменить выбранный банк", async () => {
    const { service } = setup({
        existing: {
            id: 55,
            user_id: 1,
            status: "pending",
            nspk_bank_id: "100000000005",
            provider_order_id: "premium_1_7d_test",
            expected_amount_kopecks: 250000,
        },
    });

    await assert.rejects(
        service.registerPremiumSbpBinding(input)
    );
});

test("СБП binding: обычная оплата не разрешает сохранение счета", async () => {
    const { service } = setup({
        purchase: {
            payment_mode: "sbp",
        },
    });

    await assert.rejects(
        service.registerPremiumSbpBinding(input)
    );
});

test("СБП binding: требует согласие в зарегистрированной покупке", async () => {
    const { service } = setup({
        purchase: {
            agreement_confirmed: 0,
        },
    });

    await assert.rejects(
        service.registerPremiumSbpBinding(input)
    );
});

test("СБП binding: банк должен соответствовать покупке", async () => {
    const { service } = setup({
        purchase: {
            nspk_bank_id: "100000000005",
        },
    });

    await assert.rejects(
        service.registerPremiumSbpBinding(input)
    );
});

function setupBindingIdentifiers(options = {}) {
    const calls = [];

    const purchase = {
        id: 101,
        user_id: 1,
        provider: "tbank",
        payment_mode: "sbp_bind",
        agreement_confirmed: 1,
        payment_status: "pending",
        provider_order_id: "premium_1_7d_test",
        provider_payment_id: "12345",
        amount_kopecks: 250000,
        nspk_bank_id: "100000000111",
        ...options.purchase,
    };

    const binding = {
        id: 55,
        user_id: 1,
        status: "creating",
        provider_order_id: "premium_1_7d_test",
        expected_amount_kopecks: 250000,
        nspk_bank_id: "100000000111",
        provider_payment_id: null,
        provider_request_key: null,
        ...options.binding,
    };

    const service = loadIsolatedService(
        "tbankSbpBindingService.js",
        {
            sequelize: {
                QueryTypes: {
                    SELECT: "SELECT",
                },
            },

            "./tbankSbpBindingRules": rules,

            "./tbankSbpPaymentPurposeRules":
                require("../services/tbankSbpPaymentPurposeRules"),

            "../models": {
                User: {
                    async findByPk() {
                        return { id: 1 };
                    },
                },

                sequelize: {
                    async transaction(callback) {
                        return callback({
                            LOCK: {
                                UPDATE: "UPDATE",
                            },
                        });
                    },

                    async query(sql, params) {
                        calls.push({ sql, params });

                        if (
                            sql.includes(
                                "FROM premium_payment_intents"
                            )
                        ) {
                            return options.foreign
                                ? []
                                : [purchase];
                        }

                        if (
                            sql.includes(
                                "FROM tbank_sbp_binding_intents"
                            )
                        ) {
                            return options.noBinding
                                ? []
                                : [binding];
                        }

                        if (
                            sql.includes(
                                "UPDATE tbank_sbp_binding_intents"
                            )
                        ) {
                            binding.provider_payment_id =
                                params.replacements.paymentId;

                            binding.provider_request_key =
                                binding.provider_request_key ||
                                params.replacements.requestKey;

                            binding.status = "pending";

                            return [];
                        }

                        throw new Error(
                            "Unexpected SQL"
                        );
                    },
                },
            },
        }
    );

    return { service, calls, binding };
}

const identifiers = {
    userId: 1,
    paymentIntentId: 101,
    paymentId: "12345",
    requestKey: "12345678901234567890",
};

test("СБП binding: регистрирует банковские идентификаторы", async () => {
    const { service, binding } =
        setupBindingIdentifiers();

    const result =
        await service.recordPremiumSbpBindingIdentifiers(
            identifiers
        );

    assert.equal(result.status, "pending");
    assert.equal(binding.provider_payment_id, "12345");

    assert.equal(
        binding.provider_request_key,
        "12345678901234567890"
    );
});

test("СБП binding: разрешает позднее получение RequestKey", async () => {
    const { service, binding } =
        setupBindingIdentifiers();

    await service.recordPremiumSbpBindingIdentifiers({
        ...identifiers,
        requestKey: null,
    });

    assert.equal(binding.provider_request_key, null);

    await service.recordPremiumSbpBindingIdentifiers(
        identifiers
    );

    assert.equal(
        binding.provider_request_key,
        "12345678901234567890"
    );
});

test("СБП binding: повтор не удаляет RequestKey", async () => {
    const { service, binding } =
        setupBindingIdentifiers();

    await service.recordPremiumSbpBindingIdentifiers(
        identifiers
    );

    await service.recordPremiumSbpBindingIdentifiers({
        ...identifiers,
        requestKey: null,
    });

    assert.equal(
        binding.provider_request_key,
        "12345678901234567890"
    );
});

test("СБП binding: запрещает подмену PaymentId", async () => {
    const { service } = setupBindingIdentifiers({
        binding: {
            provider_payment_id: "99999",
        },
    });

    await assert.rejects(
        service.recordPremiumSbpBindingIdentifiers(
            identifiers
        )
    );
});

test("СБП binding: запрещает подмену RequestKey", async () => {
    const { service } = setupBindingIdentifiers({
        binding: {
            provider_request_key: "98765432109876543210",
        },
    });

    await assert.rejects(
        service.recordPremiumSbpBindingIdentifiers(
            identifiers
        )
    );
});

test("СБП binding: запрещает чужую покупку", async () => {
    const { service } = setupBindingIdentifiers({
        foreign: true,
    });

    await assert.rejects(
        service.recordPremiumSbpBindingIdentifiers(
            identifiers
        )
    );
});

test("СБП binding: требует зарегистрированную попытку", async () => {
    const { service } = setupBindingIdentifiers({
        noBinding: true,
    });

    await assert.rejects(
        service.recordPremiumSbpBindingIdentifiers(
            identifiers
        )
    );
});

test("СБП binding: не восстанавливает отозванное согласие", async () => {
    const { service, calls } =
        setupBindingIdentifiers({
            binding: {
                status: "revoked",
            },
        });

    const result =
        await service.recordPremiumSbpBindingIdentifiers(
            identifiers
        );

    assert.equal(result.status, "revoked");
    assert.equal(result.updated, false);

    assert.equal(
        calls.some(c =>
            c.sql.includes(
                "UPDATE tbank_sbp_binding_intents"
            )
        ),
        false
    );
});

test("СБП binding: не изменяет завершенную привязку", async () => {
    const { service } = setupBindingIdentifiers({
        binding: {
            status: "bound",
        },
    });

    const result =
        await service.recordPremiumSbpBindingIdentifiers(
            identifiers
        );

    assert.equal(result.status, "bound");
    assert.equal(result.updated, false);
});

test("СБП binding: запрещает привязку неуспешной покупки", async () => {
    const { service } = setupBindingIdentifiers({
        purchase: {
            payment_status: "failed",
        },
    });

    await assert.rejects(
        service.recordPremiumSbpBindingIdentifiers(
            identifiers
        )
    );
});

test("СБП binding: запрещает несовпадающую сумму", async () => {
    const { service } = setupBindingIdentifiers({
        binding: {
            expected_amount_kopecks: 900000,
        },
    });

    await assert.rejects(
        service.recordPremiumSbpBindingIdentifiers(
            identifiers
        )
    );
});
