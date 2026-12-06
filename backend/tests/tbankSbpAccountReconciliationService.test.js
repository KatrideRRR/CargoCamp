"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    loadIsolatedService,
} = require("./helpers/loadIsolatedService");

const {
    validateBindingRequestKey,
} = require("../services/tbankSbpBindingRules");

function setup(options = {}) {
    const calls = [];

    const binding = {
        binding_id: 55,
        user_id: 1,
        payment_intent_id: 101,
        provider_request_key:
            "12345678901234567890",
        provider_payment_id: "12345",
        binding_status: "pending",
        payment_status: "succeeded",
        provider_status: "CONFIRMED",
        ...options.binding,
    };

    const service = loadIsolatedService(
        "tbankSbpAccountReconciliationService.js",
        {
            sequelize: {
                QueryTypes: {
                    SELECT: "SELECT",
                },
            },

            "./tbankSbpPaymentPurposeRules":
                require("../services/tbankSbpPaymentPurposeRules"),

            "../models": {
                sequelize: {
                    async query(sql, params) {
                        calls.push({
                            method: "query",
                            sql,
                            params,
                        });

                        return options.notFound
                            ? []
                            : [binding];
                    },
                },
            },

            "./tbankSbpBindingRules": {
                validateBindingRequestKey,
            },

            "./tbankSbpAccountService": {
                async saveConfirmedSbpAccount(params) {
                    calls.push({
                        method: "save",
                        params,
                    });

                    if (options.storageError) {
                        throw options.storageError;
                    }

                    return options.storageResult || {
                        saved: true,
                        status: "active",
                    };
                },
            },

            "./tbankSbpService": {
                async getSbpBindingState(params) {
                    calls.push({
                        method: "bank",
                        params,
                    });

                    if (options.bankError) {
                        throw options.bankError;
                    }

                    return options.bankResponse || {
                        Success: true,
                        AccountToken:
                            "PRIVATE_ACCOUNT_TOKEN",
                    };
                },
            },
        }
    );

    return { service, calls };
}

const input = {
    userId: 1,
    paymentIntentId: 101,
};

function bankCalls(calls) {
    return calls.filter(
        item => item.method === "bank"
    );
}

test("SBP reconciliation: requests registered bank key", async () => {
    const { service, calls } = setup();

    const result =
        await service.fetchPremiumSbpBindingState(input);

    assert.equal(result.checked, true);
    assert.equal(bankCalls(calls).length, 1);

    assert.deepEqual(
        bankCalls(calls)[0].params,
        {
            requestKey:
                "12345678901234567890",
        }
    );
});

test("SBP reconciliation: rejects foreign purchase", async () => {
    const { service, calls } = setup({
        notFound: true,
    });

    await assert.rejects(
        service.fetchPremiumSbpBindingState(input)
    );

    assert.equal(bankCalls(calls).length, 0);
});

test("SBP reconciliation: waits for confirmed payment", async () => {
    const { service, calls } = setup({
        binding: {
            payment_status: "pending",
            provider_status: "AUTHORIZED",
        },
    });

    const result =
        await service.fetchPremiumSbpBindingState(input);

    assert.equal(
        result.status,
        "waiting_for_payment"
    );

    assert.equal(bankCalls(calls).length, 0);
});

test("SBP reconciliation: ignores failed payment", async () => {
    const { service, calls } = setup({
        binding: {
            payment_status: "failed",
        },
    });

    const result =
        await service.fetchPremiumSbpBindingState(input);

    assert.equal(result.status, "payment_failed");
    assert.equal(bankCalls(calls).length, 0);
});

test("SBP reconciliation: waits for RequestKey", async () => {
    const { service, calls } = setup({
        binding: {
            provider_request_key: null,
        },
    });

    const result =
        await service.fetchPremiumSbpBindingState(input);

    assert.equal(
        result.status,
        "waiting_for_request_key"
    );

    assert.equal(bankCalls(calls).length, 0);
});

for (const status of [
    "revoked",
    "failed",
    "bound",
    "creating",
]) {
    test(`SBP reconciliation: skips ${status} binding`, async () => {
        const { service, calls } = setup({
            binding: {
                binding_status: status,
            },
        });

        const result =
            await service.fetchPremiumSbpBindingState(input);

        assert.equal(result.checked, false);
        assert.equal(result.status, status);
        assert.equal(bankCalls(calls).length, 0);
    });
}

test("SBP reconciliation: handles bank error 3012", async () => {
    const { service } = setup({
        bankError: Object.assign(
            new Error("Binding not found"),
            {
                bankErrorCode: "3012",
            }
        ),
    });

    const result =
        await service.fetchPremiumSbpBindingState(input);

    assert.deepEqual(result, {
        checked: false,
        status: "binding_not_found",
    });
});

test("SBP reconciliation: sanitizes bank exceptions", async () => {
    const { service } = setup({
        bankError: new Error(
            "PRIVATE_ACCOUNT_TOKEN"
        ),
    });

    await assert.rejects(
        service.fetchPremiumSbpBindingState(input),
        error => {
            assert.equal(
                error.code,
                "TBANK_SBP_STATE_UNAVAILABLE"
            );

            assert.equal(
                error.message.includes(
                    "PRIVATE_ACCOUNT_TOKEN"
                ),
                false
            );

            return true;
        }
    );
});

test("SBP reconciliation: rejects invalid bank key", async () => {
    const { service, calls } = setup({
        binding: {
            provider_request_key: "invalid-key",
        },
    });

    await assert.rejects(
        service.fetchPremiumSbpBindingState(input)
    );

    assert.equal(bankCalls(calls).length, 0);
});

test("SBP reconciliation: never exposes AccountToken", async () => {
    const { service } = setup();

    const result =
        await service.fetchPremiumSbpBindingState(input);

    assert.equal(
        JSON.stringify(result).includes(
            "PRIVATE_ACCOUNT_TOKEN"
        ),
        false
    );

    assert.equal(
        result.AccountToken,
        undefined
    );
});

test("SBP reconciliation: rejects unsuccessful response", async () => {
    const { service } = setup({
        bankResponse: {
            Success: false,
        },
    });

    await assert.rejects(
        service.fetchPremiumSbpBindingState(input)
    );
});

test("SBP reconciliation: rejects invalid identifiers", async () => {
    const { service, calls } = setup();

    await assert.rejects(
        service.fetchPremiumSbpBindingState({
            userId: 0,
            paymentIntentId: 101,
        })
    );

    assert.equal(calls.length, 0);
});

function activeBankResponse(overrides = {}) {
    return {
        Success: true,
        Status: "ACTIVE",
        RequestKey: "12345678901234567890",
        AccountToken: "PRIVATE_ACCOUNT_TOKEN",
        ...overrides,
    };
}

function saveCalls(calls) {
    return calls.filter(
        item => item.method === "save"
    );
}

test("SBP recovery: saves confirmed bank account", async () => {
    const { service, calls } = setup({
        bankResponse: activeBankResponse(),
    });

    const result =
        await service.fetchPremiumSbpBindingState(
            input
        );

    assert.deepEqual(result, {
        checked: true,
        saved: true,
        status: "active",
    });

    assert.equal(saveCalls(calls).length, 1);

    assert.deepEqual(
        saveCalls(calls)[0].params,
        {
            purpose: "premium",
        userId: 1,
            paymentIntentId: 101,
            paymentId: "12345",
            requestKey:
                "12345678901234567890",
            accountToken:
                "PRIVATE_ACCOUNT_TOKEN",
        }
    );
});

test("SBP recovery: rejects conflicting bank key", async () => {
    const { service, calls } = setup({
        bankResponse: activeBankResponse({
            RequestKey: "9876543210",
        }),
    });

    await assert.rejects(
        service.fetchPremiumSbpBindingState(
            input
        )
    );

    assert.equal(saveCalls(calls).length, 0);
});

test("SBP recovery: waits when bank does not return RequestKey", async () => {
    const { service, calls } = setup({
        bankResponse: activeBankResponse({
            RequestKey: undefined,
        }),
    });

    const result =
        await service.fetchPremiumSbpBindingState(
            input
        );

    assert.equal(
        result.status,
        "waiting_for_notification"
    );

    assert.equal(saveCalls(calls).length, 0);
});

test("SBP recovery: waits when bank does not return token", async () => {
    const { service, calls } = setup({
        bankResponse: activeBankResponse({
            AccountToken: null,
        }),
    });

    const result =
        await service.fetchPremiumSbpBindingState(
            input
        );

    assert.equal(
        result.status,
        "waiting_for_notification"
    );

    assert.equal(saveCalls(calls).length, 0);
});

test("SBP recovery: rejects inactive account", async () => {
    const { service, calls } = setup({
        bankResponse: activeBankResponse({
            Status: "INACTIVE",
        }),
    });

    await service.fetchPremiumSbpBindingState(
        input
    );

    assert.equal(saveCalls(calls).length, 0);
});

test("SBP recovery: respects revocation during bank request", async () => {
    const { service } = setup({
        bankResponse: activeBankResponse(),

        storageResult: {
            saved: false,
            status: "revoked",
        },
    });

    const result =
        await service.fetchPremiumSbpBindingState(
            input
        );

    assert.deepEqual(result, {
        checked: true,
        saved: false,
        status: "revoked",
    });
});

test("SBP recovery: rejects unsafe numeric bank key", async () => {
    const { service, calls } = setup({
        bankResponse: activeBankResponse({
            RequestKey:
                Number.MAX_SAFE_INTEGER + 1,
        }),
    });

    const result =
        await service.fetchPremiumSbpBindingState(
            input
        );

    assert.equal(
        result.status,
        "waiting_for_notification"
    );

    assert.equal(saveCalls(calls).length, 0);
});

test("SBP recovery: never exposes saved bank token", async () => {
    const { service } = setup({
        bankResponse: activeBankResponse(),
    });

    const result =
        await service.fetchPremiumSbpBindingState(
            input
        );

    assert.equal(
        JSON.stringify(result).includes(
            "PRIVATE_ACCOUNT_TOKEN"
        ),
        false
    );
});

test("SBP recovery: rejects oversized bank token", async () => {
    const { service, calls } = setup({
        bankResponse: activeBankResponse({
            AccountToken: "x".repeat(8193),
        }),
    });

    const result =
        await service.fetchPremiumSbpBindingState(
            input
        );

    assert.equal(
        result.status,
        "waiting_for_notification"
    );

    assert.equal(saveCalls(calls).length, 0);
});

test("SBP recovery: does not hide storage failure", async () => {
    const { service } = setup({
        bankResponse: activeBankResponse(),

        storageError: new Error(
            "ISOLATED_STORAGE_FAILURE"
        ),
    });

    await assert.rejects(
        service.fetchPremiumSbpBindingState(
            input
        ),
        /ISOLATED_STORAGE_FAILURE/
    );
});
