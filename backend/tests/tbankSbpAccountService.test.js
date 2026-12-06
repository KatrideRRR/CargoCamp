"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    loadIsolatedService,
} = require("./helpers/loadIsolatedService");

const rules = require(
    "../services/tbankSbpAccountRules"
);

const crypto = require(
    "../services/paymentTokenCrypto"
);

const input = {
    userId: 1,
    paymentIntentId: 101,
    paymentId: "12345",
    requestKey: "12345678901234567890",
    accountToken: "test-account-token",
};

function setup(options = {}) {
    const calls = [];

    const purchase = {
        id: 101,
        user_id: 1,
        provider: "tbank",
        duration: "7d",
        payment_mode: "sbp_bind",
        agreement_confirmed: 1,
        payment_status: "succeeded",
        provider_status: "CONFIRMED",
        provider_payment_id: "12345",
        provider_order_id: "premium_1_7d_test",
        amount_kopecks: 250000,
        nspk_bank_id: "100000000111",
        ...options.purchase,
    };

    const binding = {
        id: 55,
        user_id: 1,
        purpose: "premium",
        payment_intent_id: 101,
        status: "pending",
        provider_payment_id: "12345",
        provider_order_id: "premium_1_7d_test",
        provider_request_key: "12345678901234567890",
        expected_amount_kopecks: 250000,
        nspk_bank_id: "100000000111",
        bank_name: "Test bank",
        consent_version: "1.0",
        consent_at: new Date(),
        payment_method_id: null,
        ...options.binding,
    };

    let method = options.method || null;

    const service = loadIsolatedService(
        "tbankSbpAccountService.js",
        {
            sequelize: {
                QueryTypes: {
                    SELECT: "SELECT",
                },
            },

            "./tbankSbpAccountRules": rules,
            "./paymentTokenCrypto": crypto,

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
                                "FROM tbank_sbp_binding_intents"
                            )
                        ) {
                            return options.noBinding
                                ? []
                                : [binding];
                        }

                        if (
                            sql.includes(
                                "INSERT INTO user_payment_methods"
                            )
                        ) {
                            method = {
                                id: 77,
                                status: "active",
                                revoked_at: null,
                                nspk_bank_id:
                                    params.replacements.bankId,
                            };

                            return [];
                        }

                        if (
                            sql.includes(
                                "FROM user_payment_methods"
                            )
                        ) {
                            return method
                                ? [method]
                                : [];
                        }

                        if (
                            sql.includes(
                                "UPDATE tbank_sbp_binding_intents"
                            )
                        ) {
                            if (
                                sql.includes(
                                    "status = 'revoked'"
                                )
                            ) {
                                binding.status = "revoked";
                            } else {
                                binding.status = "bound";

                                binding.payment_method_id =
                                    params.replacements.methodId;
                            }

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

async function withTestKey(callback) {
    const key = "PAYMENT_TOKEN_ENCRYPTION_KEY";
    const previous = process.env[key];

    try {
        process.env[key] = "ab".repeat(32);

        return await callback();

    } finally {
        if (previous === undefined) {
            delete process.env[key];
        } else {
            process.env[key] = previous;
        }
    }
}

function inserts(calls) {
    return calls.filter(c =>
        c.sql.includes(
            "INSERT INTO user_payment_methods"
        )
    );
}

test("SBP account service: saves encrypted account", async () => {
    await withTestKey(async () => {
        const { service, calls, binding } = setup();

        const result =
            await service.saveConfirmedSbpAccount(input);

        assert.equal(result.saved, true);
        assert.equal(result.paymentMethodId, "77");
        assert.equal(binding.status, "bound");
        assert.equal(binding.payment_method_id, 77);
        assert.equal(inserts(calls).length, 1);

        const params =
            inserts(calls)[0].params.replacements;

        assert.notEqual(
            params.encrypted,
            input.accountToken
        );

        assert.equal(
            crypto.decryptPaymentToken(
                params.encrypted,
                {
                    userId: 1,
                    methodType: "sbp",
                }
            ),
            input.accountToken
        );

        assert.equal(params.fingerprint.length, 64);
    });
});

test("SBP account service: does not expose raw token", async () => {
    await withTestKey(async () => {
        const { service, calls } = setup();

        const result =
            await service.saveConfirmedSbpAccount(input);

        assert.equal(
            JSON.stringify(result)
                .includes(input.accountToken),
            false
        );

        assert.equal(
            JSON.stringify(calls)
                .includes(input.accountToken),
            false
        );
    });
});

test("SBP account service: duplicate notification is idempotent", async () => {
    await withTestKey(async () => {
        const { service, calls } = setup();

        await service.saveConfirmedSbpAccount(input);

        const second =
            await service.saveConfirmedSbpAccount(input);

        assert.equal(second.saved, true);
        assert.equal(second.reused, true);
        assert.equal(second.paymentMethodId, "77");
        assert.equal(inserts(calls).length, 1);
    });
});

test("SBP account service: rejects foreign purchase", async () => {
    await withTestKey(async () => {
        const { service, calls } = setup({
            foreign: true,
        });

        await assert.rejects(
            service.saveConfirmedSbpAccount(input)
        );

        assert.equal(inserts(calls).length, 0);
    });
});

test("SBP account service: rejects missing consent", async () => {
    await withTestKey(async () => {
        const { service, calls } = setup({
            purchase: {
                agreement_confirmed: 0,
            },
        });

        await assert.rejects(
            service.saveConfirmedSbpAccount(input)
        );

        assert.equal(inserts(calls).length, 0);
    });
});

test("SBP account service: rejects unpaid purchase", async () => {
    await withTestKey(async () => {
        const { service, calls } = setup({
            purchase: {
                payment_status: "pending",
            },
        });

        await assert.rejects(
            service.saveConfirmedSbpAccount(input)
        );

        assert.equal(inserts(calls).length, 0);
    });
});

test("SBP account service: revoked binding cannot be restored", async () => {
    await withTestKey(async () => {
        const { service, calls } = setup({
            binding: {
                status: "revoked",
            },
        });

        const result =
            await service.saveConfirmedSbpAccount(input);

        assert.equal(result.saved, false);
        assert.equal(result.status, "revoked");
        assert.equal(inserts(calls).length, 0);
    });
});

test("SBP account service: revoked account cannot be reactivated", async () => {
    await withTestKey(async () => {
        const { service, calls, binding } = setup({
            method: {
                id: 77,
                status: "revoked",
                revoked_at: new Date(),
                nspk_bank_id: "100000000111",
            },
        });

        const result =
            await service.saveConfirmedSbpAccount(input);

        assert.equal(result.saved, false);
        assert.equal(result.status, "revoked");
        assert.equal(binding.status, "revoked");
        assert.equal(inserts(calls).length, 0);
    });
});

test("SBP account service: reuses existing active account", async () => {
    await withTestKey(async () => {
        const { service, calls, binding } = setup({
            method: {
                id: 88,
                status: "active",
                revoked_at: null,
                nspk_bank_id: "100000000111",
            },
        });

        const result =
            await service.saveConfirmedSbpAccount(input);

        assert.equal(result.saved, true);
        assert.equal(result.reused, true);
        assert.equal(result.paymentMethodId, "88");
        assert.equal(binding.payment_method_id, 88);
        assert.equal(inserts(calls).length, 0);
    });
});

test("SBP account service: rejects mismatched bank", async () => {
    await withTestKey(async () => {
        const { service, calls } = setup({
            method: {
                id: 77,
                status: "active",
                revoked_at: null,
                nspk_bank_id: "100000000005",
            },
        });

        await assert.rejects(
            service.saveConfirmedSbpAccount(input)
        );

        assert.equal(inserts(calls).length, 0);
    });
});

test("SBP account service: rejects different RequestKey", async () => {
    await withTestKey(async () => {
        const { service, calls } = setup();

        await assert.rejects(
            service.saveConfirmedSbpAccount({
                ...input,
                requestKey: "98765432109876543210",
            })
        );

        assert.equal(inserts(calls).length, 0);
    });
});

test("SBP account service: requires encryption key", async () => {
    const key = "PAYMENT_TOKEN_ENCRYPTION_KEY";
    const previous = process.env[key];

    try {
        delete process.env[key];

        const { service, calls } = setup();

        await assert.rejects(
            service.saveConfirmedSbpAccount(input)
        );

        assert.equal(inserts(calls).length, 0);

    } finally {
        if (previous !== undefined) {
            process.env[key] = previous;
        }
    }
});
