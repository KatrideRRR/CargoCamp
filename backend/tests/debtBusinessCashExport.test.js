"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    QueryTypes,
} = require("sequelize");

const {
    loadIsolatedService,
} = require("./helpers/loadIsolatedService");

function createHarness({
                           bankResult = { ok: true },
                           hasReceipt = true,
                           alreadyExported = false,
                       } = {}) {
    const state = {
        attempts: 0,

        exported:
        alreadyExported,

        pending: true,

        claimed: false,

        discoveryCount: 0,

        sent: [],

        retryCount: 0,

        lastError: null,
    };

    const row = {
        intent_id: 101,

        provider: "yookassa",

        payment_id:
            "test-payment-101",

        user_id: 7,

        amount_kopecks: 25000,

        processed_at:
            "2026-11-28T10:00:00.000Z",
    };

    const sequelize = {
        async transaction(callback) {
            return callback({
                LOCK: {
                    UPDATE: "UPDATE",
                },
            });
        },

        async query(sql, options = {}) {
            const normalized =
                sql.replace(/\s+/g, " ")
                    .trim();

            if (
                normalized.startsWith(
                    "INSERT INTO debt_business_cash_exports"
                )
            ) {
                state.discoveryCount++;
                return [];
            }

            if (
                normalized.startsWith(
                    "SELECT e.intent_id"
                )
            ) {
                if (
                    !hasReceipt ||
                    state.exported ||
                    !state.pending
                ) {
                    return [];
                }

                return [row];
            }

            if (
                normalized.startsWith(
                    "SELECT intent_id, attempts"
                )
            ) {
                if (
                    state.exported ||
                    state.claimed ||
                    !state.pending
                ) {
                    return [];
                }

                return [
                    {
                        intent_id: 101,

                        attempts:
                        state.attempts,
                    },
                ];
            }

            if (
                normalized.includes(
                    "attempts = attempts + 1"
                )
            ) {
                state.attempts++;
                state.claimed = true;

                return [];
            }

            if (
                normalized.includes(
                    "exported_at = CURRENT_TIMESTAMP(3)"
                )
            ) {
                state.exported = true;

                state.lastError = null;

                return [];
            }

            if (
                normalized.includes(
                    "last_error = :errorCode"
                )
            ) {
                state.retryCount++;

                state.lastError =
                    options.replacements.errorCode;

                state.pending = false;

                return [];
            }

            throw new Error(
                `Unexpected SQL: ${normalized}`
            );
        },
    };

    const service =
        loadIsolatedService(
            "debtBusinessCashExportService.js",
            {
                sequelize: {
                    QueryTypes,
                },

                "../models": {
                    sequelize,
                },

                "./businessCashService": {
                    async sendBusinessCashPayment(
                        data
                    ) {
                        state.sent.push(data);

                        if (
                            bankResult instanceof Error
                        ) {
                            throw bankResult;
                        }

                        return bankResult;
                    },
                },
            }
        );

    return {
        state,

        service,

        row,

        unlockRetry() {
            state.pending = true;
            state.claimed = false;
        },
    };
}

function configureEnvironment(t) {
    const previousUrl =
        process.env.BUSINESS_CASH_URL;

    const previousSecret =
        process.env.BUSINESS_CASH_API_SECRET;

    process.env.BUSINESS_CASH_URL =
        "https://businesscash.example.test/payments";

    process.env.BUSINESS_CASH_API_SECRET =
        "isolated-test-secret";

    t.after(() => {
        if (previousUrl === undefined) {
            delete process.env.BUSINESS_CASH_URL;
        } else {
            process.env.BUSINESS_CASH_URL =
                previousUrl;
        }

        if (previousSecret === undefined) {
            delete process.env.BUSINESS_CASH_API_SECRET;
        } else {
            process.env.BUSINESS_CASH_API_SECRET =
                previousSecret;
        }
    });
}

test(
    "Exports confirmed debt payment exactly once",
    async (t) => {
        configureEnvironment(t);

        const h = createHarness();

        const result =
            await h.service
                .recoverDebtBusinessCashExports();

        assert.equal(
            result.exported,
            1
        );

        assert.equal(
            h.state.sent.length,
            1
        );

        assert.deepEqual(
            h.state.sent[0],
            {
                provider: "yookassa",

                paymentId:
                    "test-payment-101",

                kind: "debt",

                amountKopecks:
                    25000,

                userId: 7,

                orderId: null,

                occurredAt:
                    "2026-11-28T10:00:00.000Z",
            }
        );

        assert.equal(
            h.state.exported,
            true
        );

        await h.service
            .recoverDebtBusinessCashExports();

        assert.equal(
            h.state.sent.length,
            1
        );
    }
);

test(
    "Does not export without confirmed receipt",
    async (t) => {
        configureEnvironment(t);

        const h = createHarness({
            hasReceipt: false,
        });

        await h.service
            .recoverDebtBusinessCashExports();

        assert.equal(
            h.state.sent.length,
            0
        );
    }
);

test(
    "Already exported payment is not sent again",
    async (t) => {
        configureEnvironment(t);

        const h = createHarness({
            alreadyExported: true,
        });

        await h.service
            .recoverDebtBusinessCashExports();

        assert.equal(
            h.state.sent.length,
            0
        );
    }
);

test(
    "Unavailable BusinessCash leaves payment for retry",
    async (t) => {
        configureEnvironment(t);

        const h = createHarness({
            bankResult: {
                ok: false,
            },
        });

        const result =
            await h.service
                .recoverDebtBusinessCashExports();

        assert.equal(
            result.errors,
            1
        );

        assert.equal(
            h.state.exported,
            false
        );

        assert.equal(
            h.state.retryCount,
            1
        );

        assert.equal(
            h.state.lastError,
            "BUSINESS_CASH_UNAVAILABLE"
        );
    }
);

test(
    "Unexpected delivery exception schedules retry",
    async (t) => {
        configureEnvironment(t);

        const h = createHarness({
            bankResult:
                new Error("NETWORK_ERROR"),
        });

        await h.service
            .recoverDebtBusinessCashExports();

        assert.equal(
            h.state.exported,
            false
        );

        assert.equal(
            h.state.retryCount,
            1
        );
    }
);

test(
    "Duplicate response from BusinessCash completes delivery",
    async (t) => {
        configureEnvironment(t);

        const h = createHarness({
            bankResult: {
                ok: true,
                duplicate: true,
            },
        });

        await h.service
            .recoverDebtBusinessCashExports();

        assert.equal(
            h.state.exported,
            true
        );
    }
);

test(
    "Parallel recovery does not start parallel export",
    async (t) => {
        configureEnvironment(t);

        const h = createHarness();

        await Promise.all([
            h.service
                .recoverDebtBusinessCashExports(),

            h.service
                .recoverDebtBusinessCashExports(),

            h.service
                .recoverDebtBusinessCashExports(),
        ]);

        assert.equal(
            h.state.sent.length,
            1
        );
    }
);

test(
    "Retry delay is bounded",
    () => {
        const h = createHarness();

        assert.equal(
            h.service.retryDelaySeconds(0),
            60
        );

        assert.equal(
            h.service.retryDelaySeconds(1),
            120
        );

        assert.equal(
            h.service.retryDelaySeconds(100),
            3600
        );
    }
);