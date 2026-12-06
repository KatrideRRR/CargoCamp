"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    loadIsolatedService,
} = require("./helpers/loadIsolatedService");

const sampleRows = [
    {
        id: 11,
        user_id: 1,
        payment_intent_id: 101,
        binding_status: "pending",
        provider_request_key: "123456789",
    },
    {
        id: 12,
        user_id: 2,
        payment_intent_id: 102,
        binding_status: "pending",
        provider_request_key: "987654321",
    },
];

function setup(t, options = {}) {
    const calls = [];

    const previous =
        process.env.TBANK_SBP_BINDING_ENABLED;

    process.env.TBANK_SBP_BINDING_ENABLED =
        options.disabled ? "false" : "true";

    t.after(() => {
        if (previous === undefined) {
            delete process.env.TBANK_SBP_BINDING_ENABLED;
        } else {
            process.env.TBANK_SBP_BINDING_ENABLED =
                previous;
        }
    });

    const service = loadIsolatedService(
        "tbankSbpBindingRecoveryService.js",
        {
            sequelize: {
                QueryTypes: {
                    SELECT: "SELECT",
                },
            },

            "../models": {
                sequelize: {
                    async query(sql, params) {
                        if (
                            sql.trim().startsWith("SELECT")
                        ) {
                            calls.push({
                                method: "select",
                                sql,
                                params,
                            });

                            if (options.queryError) {
                                throw new Error(
                                    "ISOLATED_QUERY_ERROR"
                                );
                            }

                            return options.rows ??
                                sampleRows;
                        }

                        calls.push({
                            method: "touch",
                            sql,
                            params,
                        });

                        return [];
                    },
                },
            },

            "./tbankSbpRequestKeyRecoveryService": {
                async recoverPremiumSbpRequestKey(params) {
                    calls.push({
                        method: "recoverKey",
                        params,
                    });

                    return options.keyResult || {
                        recovered: true,
                        status: "pending",
                    };
                },
            },

            "./tbankSbpAccountReconciliationService": {
                async fetchPremiumSbpBindingState(
                    params
                ) {
                    calls.push({
                        method: "recover",
                        params,
                    });

                    if (options.recover) {
                        return options.recover(params);
                    }

                    return {
                        checked: true,
                        saved: true,
                        status: "active",
                    };
                },
            },
        }
    );

    return { service, calls };
}

test("SBP recovery worker: runs regardless of obsolete flag", async t => {
    const { service, calls } = setup(t, {
        disabled: true,
    });

    assert.deepEqual(
        await service.recoverPendingSbpBindings(),
        {
            skipped: false,
            selected: 2,
            checked: 2,
            saved: 2,
            waiting: 0,
            failed: 0,
        }
    );

    assert.equal(
        calls.filter(
            item => item.method === "recover"
        ).length,
        2
    );
});

test("SBP recovery worker: processes selected bindings", async t => {
    const { service, calls } = setup(t);

    const result =
        await service.recoverPendingSbpBindings();

    assert.deepEqual(result, {
        skipped: false,
        selected: 2,
        checked: 2,
        saved: 2,
        waiting: 0,
        failed: 0,
    });

    assert.equal(
        calls.filter(
            item => item.method === "recover"
        ).length,
        2
    );
});

test("SBP recovery worker: preserves payment ownership", async t => {
    const { service, calls } = setup(t);

    await service.recoverPendingSbpBindings();

    assert.deepEqual(
        calls.filter(
            item => item.method === "recover"
        ).map(item => item.params),
        [
            {
                userId: 1,
                paymentIntentId: 101,
            },
            {
                userId: 2,
                paymentIntentId: 102,
            },
        ]
    );
});

test("SBP recovery worker: limits batch size", async t => {
    const { service, calls } = setup(t);

    await service.recoverPendingSbpBindings({
        limit: 5,
    });

    assert.equal(
        calls[0].params.replacements.limit,
        5
    );
});

test("SBP recovery worker: rejects invalid limits", async t => {
    const { service, calls } = setup(t);

    for (const limit of [
        0,
        -1,
        101,
        1.5,
        "20",
        Infinity,
    ]) {
        await assert.rejects(
            service.recoverPendingSbpBindings({
                limit,
            })
        );
    }

    assert.equal(calls.length, 0);
});

test("SBP recovery worker: handles empty queue", async t => {
    const { service, calls } = setup(t, {
        rows: [],
    });

    const result =
        await service.recoverPendingSbpBindings();

    assert.equal(result.selected, 0);
    assert.equal(result.saved, 0);
    assert.equal(calls.length, 1);
});

test("SBP recovery worker: continues after one failure", async t => {
    const { service } = setup(t, {
        async recover(params) {
            if (params.userId === 1) {
                throw new Error(
                    "PRIVATE_BANK_ERROR"
                );
            }

            return {
                checked: true,
                saved: true,
            };
        },
    });

    const result =
        await service.recoverPendingSbpBindings();

    assert.equal(result.failed, 1);
    assert.equal(result.saved, 1);

    assert.equal(
        JSON.stringify(result).includes(
            "PRIVATE_BANK_ERROR"
        ),
        false
    );
});

test("SBP recovery worker: tracks waiting bindings", async t => {
    const { service } = setup(t, {
        async recover() {
            return {
                checked: true,
                saved: false,
                status: "waiting_for_notification",
            };
        },
    });

    const result =
        await service.recoverPendingSbpBindings();

    assert.equal(result.waiting, 2);
    assert.equal(result.saved, 0);
});

test("SBP recovery worker: rotates pending queue", async t => {
    const { service, calls } = setup(t);

    await service.recoverPendingSbpBindings();

    const updates = calls.filter(
        item => item.method === "touch"
    );

    assert.equal(updates.length, 2);

    assert.deepEqual(
        updates[0].params.replacements,
        {
            bindingId: 11,
            userId: 1,
        }
    );

    assert.match(
        updates[0].sql,
        /status IN/
    );
});

test("SBP recovery worker: prevents overlapping runs", async t => {
    let release;

    const gate = new Promise(resolve => {
        release = resolve;
    });

    const { service } = setup(t, {
        rows: [sampleRows[0]],

        async recover() {
            await gate;

            return {
                checked: true,
                saved: true,
            };
        },
    });

    const first =
        service.recoverPendingSbpBindings();

    try {
        assert.deepEqual(
            await service.recoverPendingSbpBindings(),
            {
                skipped: true,
                reason: "already_running",
            }
        );
    } finally {
        release();
        await first;
    }
});

test("SBP recovery worker: releases lock after query error", async t => {
    const { service } = setup(t, {
        queryError: true,
    });

    await assert.rejects(
        service.recoverPendingSbpBindings(),
        /ISOLATED_QUERY_ERROR/
    );

    await assert.rejects(
        service.recoverPendingSbpBindings(),
        /ISOLATED_QUERY_ERROR/
    );
});

test("SBP recovery worker: selects confirmed and consented purchases", async t => {
    const { service, calls } = setup(t);

    await service.recoverPendingSbpBindings();

    const sql = calls[0].sql;

    for (const condition of [
        "b.status IN ('creating', 'pending')",
        "p.provider = 'tbank'",
        "p.payment_mode = 'sbp_bind'",
        "p.agreement_confirmed = 1",
        "p.payment_status = 'succeeded'",
        "p.provider_status = 'CONFIRMED'",
        "p.provider_payment_id IS NOT NULL",
    ]) {
        assert.ok(sql.includes(condition));
    }
});

test("SBP recovery worker: restores key before account reconciliation", async t => {
    const { service, calls } = setup(t, {
        rows: [
            {
                ...sampleRows[0],
                provider_request_key: null,
            },
        ],
    });

    const result =
        await service.recoverPendingSbpBindings();

    assert.equal(result.saved, 1);

    assert.deepEqual(
        calls.map(item => item.method),
        [
            "select",
            "recoverKey",
            "recover",
            "touch",
        ]
    );
});

test("SBP recovery worker: rotates queue when key is unavailable", async t => {
    const { service, calls } = setup(t, {
        rows: [
            {
                ...sampleRows[0],
                provider_request_key: null,
            },
        ],

        keyResult: {
            recovered: false,
            status: "waiting_for_request_key",
        },
    });

    const result =
        await service.recoverPendingSbpBindings();

    assert.equal(result.waiting, 1);
    assert.equal(result.saved, 0);

    assert.deepEqual(
        calls.map(item => item.method),
        [
            "select",
            "recoverKey",
            "touch",
        ]
    );
});

test("SBP recovery worker: repairs creating binding", async t => {
    const { service, calls } = setup(t, {
        rows: [
            {
                ...sampleRows[0],
                binding_status: "creating",
            },
        ],
    });

    const result =
        await service.recoverPendingSbpBindings();

    assert.equal(result.saved, 1);

    assert.deepEqual(
        calls.map(item => item.method),
        [
            "select",
            "recoverKey",
            "recover",
            "touch",
        ]
    );
});
