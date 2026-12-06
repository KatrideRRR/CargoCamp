"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    loadIsolatedService,
} = require("./helpers/loadIsolatedService");

const validInput = {
    userId: 1,
    paymentIntentId: 101,
    paymentId: "12345",
};

function setup(t, options = {}) {
    const calls = [];

    const env = {
        TBANK_SBP_BINDING_ENABLED: "true",
        TBANK_SBP_CHARGE_ENABLED: "true",
    };

    const previous = {};

    for (const [key, value] of Object.entries(env)) {
        previous[key] = process.env[key];
        process.env[key] = value;
    }

    t.after(() => {
        for (const [key, value] of Object.entries(previous)) {
            if (value === undefined) {
                delete process.env[key];
            } else {
                process.env[key] = value;
            }
        }
    });

    const purchase = {
        id: 101,
        user_id: 1,
        provider: "tbank",
        payment_mode: "saved_sbp",
        provider_payment_id: "12345",
        saved_payment_method_id: 55,
        payment_status: "pending",
        provider_status: "NEW",
        sbp_charge_started_at: null,
        ...options.purchase,
    };

    const method = {
        id: 55,
        nspk_bank_id: "100000000111",
        account_token_encrypted:
            "ISOLATED_ENCRYPTED_TOKEN",
        ...options.method,
    };

    let transactionCount = 0;
    let queue = Promise.resolve();

    const service = loadIsolatedService(
        "tbankPremiumSavedSbpService.js",
        {
            sequelize: {
                QueryTypes: {
                    SELECT: "SELECT",
                },
            },

            "../models": {
                User: {
                    async findByPk(id, params) {
                        calls.push({
                            method: "lockUser",
                            id,
                        });

                        assert.equal(id, 1);
                        assert.equal(
                            params.lock,
                            "UPDATE"
                        );

                        return options.noUser
                            ? null
                            : { id: 1 };
                    },
                },

                sequelize: {
                    async transaction(callback) {
                        const previous = queue;

                        let release;

                        queue = new Promise(resolve => {
                            release = resolve;
                        });

                        await previous;

                        const number = ++transactionCount;

                        calls.push({
                            method: "transactionStart",
                            number,
                        });

                        const before =
                            purchase.sbp_charge_started_at;

                        try {
                            const result = await callback({
                                LOCK: {
                                    UPDATE: "UPDATE",
                                },
                            });

                            calls.push({
                                method: "transactionCommit",
                                number,
                            });

                            if (
                                number === 1 &&
                                options.afterClaim
                            ) {
                                options.afterClaim(
                                    purchase
                                );
                            }

                            return result;

                        } catch (error) {
                            purchase.sbp_charge_started_at =
                                before;

                            calls.push({
                                method: "transactionRollback",
                                number,
                            });

                            throw error;

                        } finally {
                            release();
                        }
                    },

                    async query(sql, params) {
                        assert.ok(params.transaction);

                        if (
                            sql.includes(
                                "FROM premium_payment_intents"
                            )
                        ) {
                            calls.push({
                                method: "lockPurchase",
                            });

                            return options.noPurchase
                                ? []
                                : [{ ...purchase }];
                        }

                        if (
                            sql.includes(
                                "FROM user_payment_methods"
                            )
                        ) {
                            calls.push({
                                method: "lockMethod",
                                transaction:
                                    transactionCount,
                                params:
                                    params.replacements,
                            });

                            assert.equal(
                                params.replacements.userId,
                                1
                            );

                            assert.equal(
                                params.replacements.methodId,
                                55
                            );

                            if (
                                options.noMethod ||
                                (
                                    options.revokeAfterClaim &&
                                    transactionCount >= 2
                                )
                            ) {
                                return [];
                            }

                            return [method];
                        }

                        if (
                            sql.includes(
                                "UPDATE premium_payment_intents"
                            )
                        ) {
                            calls.push({
                                method: "claimCharge",
                            });

                            assert.equal(
                                purchase.sbp_charge_started_at,
                                null
                            );

                            purchase.sbp_charge_started_at =
                                "2026-12-06 12:00:00.000";

                            return [];
                        }

                        assert.fail("Unexpected SQL");
                    },
                },
            },

            "./paymentTokenCrypto": {
                decryptPaymentToken(value, context) {
                    calls.push({
                        method: "decrypt",
                    });

                    assert.equal(
                        value,
                        "ISOLATED_ENCRYPTED_TOKEN"
                    );

                    assert.deepEqual(context, {
                        userId: 1,
                        methodType: "sbp",
                    });

                    if (options.decryptError) {
                        throw new Error(
                            "ISOLATED_DECRYPT_FAILURE"
                        );
                    }

                    return "PRIVATE_ACCOUNT_TOKEN";
                },
            },

            "./tbankChargeVerificationService": {
                async verifyBeforeTbankCharge(input) {
                    assert.equal(
                        typeof input.paymentId,
                        "string"
                    );

                    return true;
                },
            },

            "./tbankSbpChargeService": {
                async chargeSavedSbpAccount(params) {
                    calls.push({
                        method: "charge",
                    });

                    assert.ok(
                        purchase.sbp_charge_started_at
                    );

                    assert.deepEqual(params, {
                        paymentId: "12345",
                        accountToken:
                            "PRIVATE_ACCOUNT_TOKEN",
                        nspkBankId:
                            "100000000111",
                    });

                    if (options.chargeError) {
                        throw new Error(
                            "ISOLATED_BANK_TIMEOUT"
                        );
                    }

                    return {
                        Success: true,
                        Status: "CONFIRMED",
                    };
                },
            },
        }
    );

    return {
        calls,
        purchase,

        run(overrides = {}) {
            return service.chargePremiumSavedSbp({
                ...validInput,
                ...overrides,
            });
        },
    };
}

function count(calls, method) {
    return calls.filter(
        item => item.method === method
    ).length;
}

test("Saved SBP: persists charge claim before bank request", async t => {
    const { run, calls, purchase } = setup(t);

    const result = await run();

    assert.equal(result.attempted, true);
    assert.ok(purchase.sbp_charge_started_at);
    assert.equal(count(calls, "charge"), 1);

    const committed = calls.findIndex(
        item =>
            item.method === "transactionCommit" &&
            item.number === 1
    );

    const charged = calls.findIndex(
        item => item.method === "charge"
    );

    assert.ok(committed >= 0);
    assert.ok(committed < charged);
});

test("Saved SBP: repeated request never charges twice", async t => {
    const { run, calls } = setup(t);

    await run();

    assert.deepEqual(await run(), {
        attempted: false,
        status: "verification_required",
    });

    assert.equal(count(calls, "charge"), 1);
    assert.equal(count(calls, "claimCharge"), 1);
});

test("Saved SBP: concurrent requests charge once", async t => {
    const { run, calls } = setup(t);

    const results = await Promise.all([
        run(),
        run(),
        run(),
    ]);

    assert.equal(
        results.filter(
            result => result.attempted
        ).length,
        1
    );

    assert.equal(count(calls, "charge"), 1);
    assert.equal(count(calls, "claimCharge"), 1);
});

test("Saved SBP: timeout preserves durable charge claim", async t => {
    const {
        run,
        calls,
        purchase,
    } = setup(t, {
        chargeError: true,
    });

    await assert.rejects(
        run(),
        /ISOLATED_BANK_TIMEOUT/
    );

    assert.ok(
        purchase.sbp_charge_started_at
    );

    const repeated = await run();

    assert.equal(repeated.attempted, false);
    assert.equal(count(calls, "charge"), 1);
});

test("Saved SBP: rejects missing payment method", async t => {
    const {
        run,
        calls,
        purchase,
    } = setup(t, {
        noMethod: true,
    });

    await assert.rejects(run());

    assert.equal(
        purchase.sbp_charge_started_at,
        null
    );

    assert.equal(count(calls, "charge"), 0);
});

test("Saved SBP: rechecks account after charge claim", async t => {
    const {
        run,
        calls,
        purchase,
    } = setup(t, {
        revokeAfterClaim: true,
    });

    await assert.rejects(run());

    assert.ok(
        purchase.sbp_charge_started_at
    );

    assert.equal(count(calls, "charge"), 0);
    assert.equal(count(calls, "lockMethod"), 2);
    assert.equal(count(calls, "decrypt"), 0);
});

test("Saved SBP: rejects foreign purchase", async t => {
    const { run, calls } = setup(t, {
        noPurchase: true,
    });

    await assert.rejects(run());

    assert.equal(count(calls, "charge"), 0);
});

test("Saved SBP: rejects mismatched bank payment", async t => {
    const { run, calls } = setup(t, {
        purchase: {
            provider_payment_id: "99999",
        },
    });

    await assert.rejects(run());

    assert.equal(count(calls, "charge"), 0);
});

test("Saved SBP: rejects different payment mode", async t => {
    const { run, calls } = setup(t, {
        purchase: {
            payment_mode: "sbp_bind",
        },
    });

    await assert.rejects(run());

    assert.equal(count(calls, "charge"), 0);
});

for (const status of [
    "succeeded",
    "failed",
    "unknown",
    "creating",
]) {
    test(`Saved SBP: never charges ${status} purchase`, async t => {
        const { run, calls } = setup(t, {
            purchase: {
                payment_status: status,
            },
        });

        const result = await run();

        assert.equal(result.attempted, false);
        assert.equal(count(calls, "charge"), 0);
        assert.equal(count(calls, "claimCharge"), 0);
    });
}

test("Saved SBP: never charges non-NEW bank payment", async t => {
    const { run, calls } = setup(t, {
        purchase: {
            provider_status: "AUTHORIZED",
        },
    });

    const result = await run();

    assert.equal(result.attempted, false);
    assert.equal(count(calls, "charge"), 0);
});

test("Saved SBP: obsolete flag cannot interrupt claimed payment", async t => {
    const { run, calls } = setup(t, {
        afterClaim() {
            process.env.TBANK_SBP_CHARGE_ENABLED =
                "false";
        },
    });

    const result = await run();

    assert.equal(result.attempted, true);
    assert.equal(count(calls, "charge"), 1);
});

test("Saved SBP: obsolete charge flag does not prevent payment", async t => {
    const { run, calls } = setup(t);

    process.env.TBANK_SBP_CHARGE_ENABLED =
        "false";

    const result = await run();

    assert.equal(result.attempted, true);
    assert.equal(count(calls, "charge"), 1);
});

test("Saved SBP: decryption failure never charges", async t => {
    const {
        run,
        calls,
        purchase,
    } = setup(t, {
        decryptError: true,
    });

    await assert.rejects(
        run(),
        /ISOLATED_DECRYPT_FAILURE/
    );

    assert.ok(
        purchase.sbp_charge_started_at
    );

    assert.equal(count(calls, "charge"), 0);
});

test("Saved SBP: does not expose bank credentials", async t => {
    const { run } = setup(t);

    const result = await run();

    assert.equal(
        JSON.stringify(result).includes(
            "PRIVATE_ACCOUNT_TOKEN"
        ),
        false
    );
});
