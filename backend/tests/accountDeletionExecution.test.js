"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    loadIsolatedService,
} = require("./helpers/loadIsolatedService");

function setup(options = {}) {
    const calls = [];

    const connection = {
        query(sql, values, callback) {
            if (sql.includes("GET_LOCK(")) {
                calls.push("acquire");

                return callback(null, [{
                    acquired:
                        options.busy ? 0 : 1,
                }]);
            }

            if (sql.includes("IS_USED_LOCK(")) {
                calls.push("ownership");

                const checks = calls.filter(
                    value => value === "ownership"
                ).length;

                return callback(null, [{
                    owned:
                        options.loseLock &&
                        checks > 1 ? 0 : 1,
                }]);
            }

            if (sql.includes("RELEASE_LOCK(")) {
                calls.push("release");

                return callback(null, [{
                    released:
                        options.loseLock ? 0 : 1,
                }]);
            }

            callback(
                new Error("Unexpected SQL")
            );
        },
    };

    const service = loadIsolatedService(
        "accountDeletionExecutionService.js",
        {
            sequelize: {
                QueryTypes: {
                    SELECT: "SELECT",
                },
            },

            "../models": {
                sequelize: {
                    async query() {
                        return [{
                            user_id: 42,
                        }];
                    },

                    connectionManager: {
                        async getConnection() {
                            calls.push("connection");
                            return connection;
                        },

                        async releaseConnection() {
                            calls.push("pool_release");
                        },

                        async destroyConnection() {
                            calls.push("pool_destroy");
                        },
                    },
                },
            },

            "./accountDeletionService": {
                validateRequestId(value) {
                    return String(value);
                },

                async continueAccountDeletion() {
                    calls.push("continue");

                    if (options.error) {
                        throw new Error(
                            "SIMULATED_FAILURE"
                        );
                    }

                    if (options.continueHook) {
                        await options.continueHook();
                    }

                    return options.result || {
                        requestId: "101",
                        userId: 42,
                        state: "deleting",
                        stage: "final_verification",
                        retryRequired: false,
                    };
                },

                async finalizeAccountDeletion() {
                    calls.push("finalize");

                    return {
                        state: "deleted",
                        completed: true,
                    };
                },
            },
        }
    );

    return { service, calls };
}

const input = {
    requestId: "101",
    adminId: 1,
};

test("Deletion execution completes and releases connection", async () => {
    const { service, calls } = setup();

    const result =
        await service.executeAccountDeletion(input);

    assert.equal(result.completed, true);

    assert.deepEqual(calls, [
        "connection",
        "acquire",
        "ownership",
        "continue",
        "ownership",
        "finalize",
        "release",
        "pool_release",
    ]);
});

test("Busy MySQL lock prevents deletion execution", async () => {
    const { service, calls } = setup({
        busy: true,
    });

    const result =
        await service.executeAccountDeletion(input);

    assert.equal(
        result.executionInProgress,
        true
    );

    assert.deepEqual(calls, [
        "connection",
        "acquire",
        "pool_release",
    ]);
});

test("Incomplete payment cleanup prevents finalization", async () => {
    const { service, calls } = setup({
        result: {
            state: "deleting",
            stage: "payment_cleanup",
            retryRequired: true,
        },
    });

    const result =
        await service.executeAccountDeletion(input);

    assert.equal(result.retryRequired, true);
    assert.equal(calls.includes("finalize"), false);
    assert.equal(calls.includes("release"), true);
});

test("Lost MySQL lock prevents finalization", async () => {
    const { service, calls } = setup({
        loseLock: true,
    });

    await assert.rejects(
        service.executeAccountDeletion(input),
        /Account deletion lock lost/
    );

    assert.equal(calls.includes("finalize"), false);
    assert.equal(calls.includes("pool_destroy"), true);
    assert.equal(calls.includes("pool_release"), false);
});

test("Execution failure releases connection and local guard", async () => {
    const { service, calls } = setup({
        error: true,
    });

    for (let i = 0; i < 2; i++) {
        await assert.rejects(
            service.executeAccountDeletion(input),
            /SIMULATED_FAILURE/
        );
    }

    assert.equal(
        calls.filter(
            value => value === "pool_release"
        ).length,
        2
    );
});

test("Local concurrent deletion is rejected", async () => {
    let entered;
    let resume;

    const started = new Promise(resolve => {
        entered = resolve;
    });

    const pause = new Promise(resolve => {
        resume = resolve;
    });

    const { service, calls } = setup({
        async continueHook() {
            entered();
            await pause;
        },
    });

    const first =
        service.executeAccountDeletion(input);

    try {
        await started;

        const second =
            await service.executeAccountDeletion({
                ...input,
                requestId: "102",
            });

        assert.equal(
            second.executionInProgress,
            true
        );

        assert.equal(
            calls.filter(
                value => value === "connection"
            ).length,
            1
        );
    } finally {
        resume();
        await first;
    }
});

test("Completed deletion is not finalized again", async () => {
    const { service, calls } = setup({
        result: {
            state: "deleted",
            alreadyCompleted: true,
            completed: true,
        },
    });

    const result =
        await service.executeAccountDeletion(input);

    assert.equal(result.completed, true);
    assert.equal(calls.includes("finalize"), false);
    assert.equal(calls.includes("release"), true);
});
