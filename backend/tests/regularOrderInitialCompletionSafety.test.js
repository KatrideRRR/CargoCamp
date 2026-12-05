
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { Op } = require("sequelize");

const {
    loadIsolatedService,
} = require("./helpers/loadIsolatedService");

function createHarness() {
    let hourlyAssignment = null;
    const decisions = [];

    let activeDispute = false;
    let pendingChange = false;
    let failSave = false;

    const order = {
        id: 101,
        creatorId: 10,
        executorId: 20,
        status: "active",
        paymentType: "cash",
        proposedSum: 125,
        finalPriceKopecks: 12500,
        completedBy: [],
        completedAt: null,
        workStartedAt: new Date(),
        workEndedAt: null,
        workEndedBy: null,

        async save({ transaction }) {
            assert.ok(transaction);

            if (failSave) {
                throw new Error(
                    "ISOLATED_ORDER_SAVE_FAILURE"
                );
            }

            return this;
        },
    };

    let queue = Promise.resolve();

    const models = {
        sequelize: {
            async transaction(callback) {
                // Имитируем последовательное получение
                // блокировки строки заказа.
                const previous = queue;
                let release;

                queue = new Promise((resolve) => {
                    release = resolve;
                });

                await previous;

                const snapshot = {
                    status: order.status,
                    completedBy: [...order.completedBy],
                    completedAt: order.completedAt,
                    workEndedAt: order.workEndedAt,
                    workEndedBy: order.workEndedBy,

                    hourlyAgreement:
                        order.hourlyAgreement,

                    hourlySettlement:
                        order.hourlySettlement,

                    settledPriceKopecks:
                        order.settledPriceKopecks,
                };

                const decisionCount = decisions.length;

                try {
                    return await callback({
                        LOCK: {
                            UPDATE: "UPDATE",
                        },
                    });
                } catch (error) {
                    Object.assign(order, snapshot);
                    decisions.length = decisionCount;

                    throw error;
                } finally {
                    release();
                }
            },
        },

        Order: {
            async findByPk(id, options) {
                assert.equal(
                    options.lock,
                    options.transaction.LOCK.UPDATE
                );

                return Number(id) === 101
                    ? order
                    : null;
            },
        },

        Contract: {
            async findOne({ where, transaction }) {
                assert.ok(transaction);

                assert.equal(
                    Number(where.orderId),
                    Number(order.id)
                );

                assert.equal(
                    where.type,
                    "verified_assignment"
                );

                return hourlyAssignment;
            },
        },

        Dispute: {
            async findOne() {
                return activeDispute
                    ? { id: 900 }
                    : null;
            },
        },

        OrderChangeRequest: {
            async findOne() {
                return pendingChange
                    ? { id: 901 }
                    : null;
            },

            async findAll() {
                if (!pendingChange) return [];

                return [{
                    id: 901,
                    status: "pending",
                    agreementContractId: null,

                    async save() {
                        if (this.status === "cancelled") {
                            pendingChange = false;
                        }
                    },
                }];
            },
        },

        OrderCompletionDecision: {
            async findOne({ where }) {
                return decisions.find((item) =>
                    Number(item.orderId) ===
                    Number(where.orderId) &&
                    Number(item.userId) ===
                    Number(where.userId) &&
                    (
                        where.qualityDecision === undefined ||
                        item.qualityDecision ===
                        where.qualityDecision
                    )
                ) || null;
            },

            async create(values, options) {
                assert.ok(options.transaction);

                const saved = {
                    id: decisions.length + 1,
                    ...values,
                };

                decisions.push(saved);
                return saved;
            },
        },

        OrderCompletionCorrection: {
            async findOne() {
                return null;
            },
        },
    };

    const workflow = loadIsolatedService(
        "orderCompletionWorkflowService.js",
        {

                "./completionActEvidenceService": {
                    buildAgreedPriceEvidence:
                        async (order, assignment) => {
                            const initialPrice = Number(
                                assignment.metadata.snapshot.terms.priceKopecks
                            );

                            return {
                                initialPrice,
                                finalPrice: initialPrice,
                                addenda: [],
                            };
                        },
                },
                "./orderPayablePriceService": require("../services/orderPayablePriceService"),
                "./hourlyContractEvidenceService": require("../services/hourlyContractEvidenceService"),
            sequelize: { Op },
            "../models": models,
        }
    );

    function submit(
        userId,
        completion = {
            workConfirmed: true,
            cashStatus: "full",
            qualityDecision: "accepted",
        }
    ) {
        return workflow.submitInitialCompletion({
            orderId: 101,
            userId,
            completion,
            ipAddress: "127.0.0.1",
            userAgent: "CargoCamp-Test",
        });
    }

    return {
        order,
        decisions,

        setHourlyAssignment(value) {
            hourlyAssignment = value;
        },
        submit,

        freeze(userId = 20) {
            return workflow.freezeHourlySettlement({
                orderId: 101,
                userId,
            });
        },

        setDispute(value) {
            activeDispute = value;
        },

        setPendingChange(value) {
            pendingChange = value;
        },

        hasPendingChange() {
            return pendingChange;
        },

        hasActiveDispute() {
            return activeDispute;
        },

        setFailSave(value) {
            failSave = value;
        },
    };
}

test(
    "Two participants complete a regular order exactly once",
    async () => {
        const h = createHarness();

        const executor = await h.submit(20);

        assert.equal(executor.changed, true);
        assert.equal(executor.completed, false);
        assert.equal(executor.phase, "awaiting_other");
        assert.equal(h.order.status, "active");

        const customer = await h.submit(10);

        assert.equal(customer.changed, true);
        assert.equal(customer.completed, true);
        assert.equal(customer.phase, "completed");

        assert.equal(h.order.status, "completed");
        assert.ok(h.order.completedAt);
        assert.ok(h.order.workEndedAt);

        assert.deepEqual(
            h.order.completedBy,
            [20, 10]
        );

        assert.equal(h.decisions.length, 2);

        assert.equal(
            h.decisions[0].partyRole,
            "executor"
        );

        assert.equal(
            h.decisions[1].partyRole,
            "creator"
        );

        for (const decision of h.decisions) {
            assert.equal(
                decision.payoutAuthorized,
                false
            );

            assert.equal(
                decision.cashAmountKopecks,
                12500
            );
        }

        const repeatCustomer = await h.submit(10);
        const repeatExecutor = await h.submit(20);

        assert.equal(repeatCustomer.changed, false);
        assert.equal(repeatExecutor.changed, false);
        assert.equal(h.decisions.length, 2);
    }
);

test(
    "Concurrent confirmations from one actor do not duplicate decisions",
    async () => {
        const h = createHarness();

        const results = await Promise.all([
            h.submit(20),
            h.submit(20),
        ]);

        assert.deepEqual(
            results.map((result) => result.changed).sort(),
            [false, true]
        );

        assert.equal(h.decisions.length, 1);

        assert.deepEqual(
            h.order.completedBy,
            [20]
        );

        assert.equal(h.order.status, "active");
    }
);

test(
    "Active dispute does not block voluntary customer acceptance",
    async () => {
        const h = createHarness();

        await h.submit(20);

        h.setDispute(true);

        const result = await h.submit(10);

        assert.equal(result.completed, true);
        assert.equal(h.order.status, "completed");
        assert.deepEqual(h.order.completedBy, [20, 10]);
        assert.equal(h.decisions.length, 2);

        assert.equal(h.hasActiveDispute(), true);

        assert.equal(
            h.decisions[1].payoutAuthorized,
            false
        );
    }
);

test(
    "Pending additional work is cancelled during completion",
    async () => {
        const h = createHarness();

        const agreedPrice =
            h.order.finalPriceKopecks;

        h.setPendingChange(true);

        const result = await h.submit(20);

        assert.equal(result.changed, true);
        assert.equal(result.completed, false);
        assert.equal(h.hasPendingChange(), false);

        assert.equal(h.decisions.length, 1);
        assert.equal(h.order.status, "active");

        assert.equal(
            h.order.finalPriceKopecks,
            agreedPrice
        );

        const accepted = await h.submit(10);

        assert.equal(accepted.completed, true);
        assert.equal(h.decisions.length, 2);
    }
);

test(
    "Third party cannot confirm an order",
    async () => {
        const h = createHarness();

        await assert.rejects(
            h.submit(30),
            { httpStatus: 403 }
        );

        assert.equal(h.decisions.length, 0);
    }
);

test(
    "Remarks keep the order active until corrections",
    async () => {
        const h = createHarness();

        await h.submit(20);

        const result = await h.submit(10, {
            workConfirmed: true,
            cashStatus: "partial",
            cashAmountKopecks: 2500,
            qualityDecision: "remarks",
            remarks:
                "Исполнитель повредил часть мебели.",
        });

        assert.equal(result.completed, false);
        assert.equal(result.phase, "needs_correction");
        assert.equal(h.order.status, "active");

        const customerDecision = h.decisions.find(
            (item) => item.userId === 10
        );

        assert.equal(
            customerDecision.cashAmountKopecks,
            2500
        );

        assert.equal(
            customerDecision.payoutAuthorized,
            false
        );
    }
);

test(
    "Invalid partial cash amounts are rejected",
    async () => {
        for (const amount of [
            0,
            -1,
            12500,
            12501,
            "2500",
            NaN,
        ]) {
            const h = createHarness();

            await h.submit(20);

            await assert.rejects(
                h.submit(10, {
                    workConfirmed: true,
                    cashStatus: "partial",
                    cashAmountKopecks: amount,
                    qualityDecision: "accepted",
                }),
                { httpStatus: 400 }
            );

            assert.equal(h.decisions.length, 1);
            assert.deepEqual(h.order.completedBy, [20]);
            assert.equal(h.order.status, "active");
        }
    }
);

test(
    "Completion never authorizes guarantee payout",
    async () => {
        const h = createHarness();

        await assert.rejects(
            h.submit(20, {
                workConfirmed: true,
                cashStatus: "full",
                qualityDecision: "accepted",
                payoutAuthorized: true,
            }),
            {
                httpStatus: 409,
                message:
                    "Гарантийные выплаты временно недоступны",
            }
        );

        assert.equal(h.decisions.length, 0);
    }
);

test(
    "Failed order save rolls back completion decision",
    async () => {
        const h = createHarness();

        h.setFailSave(true);

        await assert.rejects(
            h.submit(20),
            /ISOLATED_ORDER_SAVE_FAILURE/
        );

        assert.equal(h.decisions.length, 0);
        assert.deepEqual(h.order.completedBy, []);
        assert.equal(h.order.workEndedAt, null);
        assert.equal(h.order.status, "active");

        h.setFailSave(false);

        const retry = await h.submit(20);

        assert.equal(retry.changed, true);
        assert.equal(h.decisions.length, 1);
    }
);

test(
    "Customer cannot accept work before executor confirmation",
    async () => {
        const h = createHarness();

        await assert.rejects(
            h.submit(10),
            {
                httpStatus: 409,
                message:
                    "Дождитесь подтверждения выполнения работы исполнителем",
            }
        );

        assert.equal(h.decisions.length, 0);
        assert.equal(h.order.status, "active");
        assert.deepEqual(h.order.completedBy, []);
        assert.equal(h.order.workEndedAt, null);
    }
);

test(
    "Executor confirmation fixes the work end time",
    async () => {
        const h = createHarness();

        await h.submit(20);

        assert.ok(h.order.workEndedAt);
        assert.equal(h.order.workEndedBy, 20);

        const endedAt =
            new Date(h.order.workEndedAt).getTime();

        await h.submit(10);

        assert.equal(h.order.status, "completed");
        assert.equal(h.order.workEndedBy, 20);

        assert.equal(
            new Date(h.order.workEndedAt).getTime(),
            endedAt
        );
    }
);

test(
    "Existing customer-first orders can still be completed",
    async () => {
        const h = createHarness();

        h.order.completedBy = [10];

        h.decisions.push({
            id: 1,
            orderId: 101,
            userId: 10,
            partyRole: "creator",
            qualityDecision: "accepted",
            cashStatus: "full",
            cashAmountKopecks: 12500,
            payoutAuthorized: false,
        });

        const result = await h.submit(20);

        assert.equal(result.completed, true);
        assert.equal(h.order.status, "completed");
        assert.equal(h.decisions.length, 2);

        assert.deepEqual(
            h.order.completedBy,
            [10, 20]
        );
    }
);


function createHourlyHarness({
    durationMinutes = 145,
    agreedPriceKopecks = 300000,
} = {}) {
    const {
        buildHourlyAgreement,
    } = require("../services/hourlyAgreementService");

    const h = createHarness();

    const agreement = buildHourlyAgreement({
        agreedPriceKopecks: 300000,

        serviceDetails: {
            pricingCalculator: "cargo_hourly",
            pricingMinimumHours: 2,
            pricingFirstHourPrice: 1500,
            pricingNextHourPrice: 1000,
        },
    });

    Object.assign(h.order, {
        finalPriceKopecks: agreedPriceKopecks,

        proposedSum:
            Math.round(agreedPriceKopecks / 100),

        hourlyAgreement: agreement,

        hourlySettlement: null,

        settledPriceKopecks: null,

        workStartedAt: new Date(
            Date.now() -
            durationMinutes * 60000
        ),
    });

    const assignment = {
        id: 501,
        orderId: h.order.id,
        type: "verified_assignment",
        status: "fully_signed",
        fullySignedAt: new Date(),
        documentHash: "a".repeat(64),
        supersededAt: null,

        metadata: {
            snapshot: {
                customer: {
                    userId: h.order.creatorId,
                },

                executor: {
                    userId: h.order.executorId,
                },

                terms: {
                    orderId: h.order.id,
                    paymentType: "cash",
                    priceKopecks: 300000,

                    hourlyAgreement:
                        JSON.parse(
                            JSON.stringify(agreement)
                        ),
                },
            },
        },
    };

    h.setHourlyAssignment(assignment);

    const submit = h.submit;

    h.submit = async (userId, completion) => {
        if (
            userId === 20 &&
            h.order.hourlySettlement == null
        ) {
            await h.freeze(userId);
        }

        return submit(userId, {
            workConfirmed: true,
            cashStatus: "full",
            qualityDecision: "accepted",

            ...completion,

            acceptedPriceKopecks:
                h.order.settledPriceKopecks,
        });
    };

    h.submitRaw = submit;

    return { h, assignment };
}

test(
    "Hourly completion fixes one payable amount for both parties",
    async () => {
        const { h } = createHourlyHarness({
            durationMinutes: 175,
        });

        await h.submit(20);

        assert.equal(
            h.order.finalPriceKopecks,
            300000
        );

        assert.equal(
            h.order.settledPriceKopecks,
            420000
        );

        assert.equal(
            h.order.hourlySettlement.billedHours,
            3
        );

        assert.equal(
            h.decisions[0].cashAmountKopecks,
            420000
        );

        const originalSettlement =
            JSON.stringify(h.order.hourlySettlement);

        const originalEnd =
            h.order.workEndedAt.getTime();

        await h.submit(20);

        assert.equal(h.decisions.length, 1);

        await h.submit(10);

        assert.equal(h.order.status, "completed");

        assert.equal(
            h.decisions[1].cashAmountKopecks,
            420000
        );

        assert.equal(
            JSON.stringify(h.order.hourlySettlement),
            originalSettlement
        );

        assert.equal(
            h.order.workEndedAt.getTime(),
            originalEnd
        );
    }
);

test(
    "Hourly completion remains available without signed assignment",
    async () => {
        const { h, assignment } =
            createHourlyHarness();

        assignment.status = "draft";

        const executor = await h.submit(20);

        assert.equal(executor.changed, true);
        assert.equal(executor.completed, false);

        assert.equal(h.decisions.length, 1);
        assert.ok(h.order.workEndedAt);
        assert.ok(h.order.hourlySettlement);

        assert.ok(
            Number.isSafeInteger(
                h.order.settledPriceKopecks
            )
        );

        assert.ok(
            h.order.settledPriceKopecks > 0
        );

        const settledPrice =
            h.order.settledPriceKopecks;

        const customer = await h.submit(10);

        assert.equal(customer.completed, true);
        assert.equal(h.decisions.length, 2);

        assert.equal(
            h.order.settledPriceKopecks,
            settledPrice
        );

        assert.equal(assignment.status, "draft");

        for (const decision of h.decisions) {
            assert.equal(
                decision.payoutAuthorized,
                false
            );

            assert.equal(
                decision.signatureEvidence ?? null,
                null
            );
        }
    }
);

test(
    "Hourly completion rejects changed agreed tariff",
    async () => {
        const { h } = createHourlyHarness();

        h.order.hourlyAgreement = {
            ...h.order.hourlyAgreement,

            nextHourPriceKopecks: 150000,
        };

        await assert.rejects(
            h.submit(20),
            { httpStatus: 409 }
        );

        assert.equal(h.decisions.length, 0);
        assert.equal(h.order.settledPriceKopecks, null);
    }
);

test(
    "Hourly completion rolls back price and time on save failure",
    async () => {
        const { h } = createHourlyHarness();

        h.setFailSave(true);

        await assert.rejects(
            h.submit(20),
            /ISOLATED_ORDER_SAVE_FAILURE/
        );

        assert.equal(h.decisions.length, 0);
        assert.equal(h.order.workEndedAt, null);
        assert.equal(h.order.hourlySettlement, null);
        assert.equal(h.order.settledPriceKopecks, null);

        h.setFailSave(false);

        await h.submit(20);

        assert.equal(h.decisions.length, 1);
        assert.ok(h.order.hourlySettlement);
        assert.ok(h.order.settledPriceKopecks > 0);
    }
);

test(
    "Hourly customer acceptance rejects tampered settlement",
    async () => {
        const { h } = createHourlyHarness();

        await h.submit(20);

        h.order.settledPriceKopecks += 1;

        await assert.rejects(
            h.submit(10),
            { httpStatus: 409 }
        );

        assert.equal(h.decisions.length, 1);
        assert.equal(h.order.status, "active");
    }
);

test(
    "Hourly completion validates partial payment against final amount",
    async () => {
        const { h } = createHourlyHarness({
            durationMinutes: 175,
        });

        await h.submit(20, {
            workConfirmed: true,
            cashStatus: "partial",
            cashAmountKopecks: 400000,
        });

        assert.equal(
            h.order.settledPriceKopecks,
            420000
        );

        assert.equal(
            h.decisions[0].cashAmountKopecks,
            400000
        );

        await assert.rejects(
            h.submit(10, {
                workConfirmed: true,
                qualityDecision: "accepted",
                cashStatus: "partial",
                cashAmountKopecks: 420000,
            }),
            { httpStatus: 400 }
        );

        await h.submit(10, {
            workConfirmed: true,
            qualityDecision: "accepted",
            cashStatus: "partial",
            cashAmountKopecks: 400000,
        });

        assert.equal(h.order.status, "completed");

        assert.equal(
            h.decisions[1].cashAmountKopecks,
            400000
        );
    }
);


test("Hourly settlement is frozen before payment confirmation", async () => {
    const { h } = createHourlyHarness({
        durationMinutes: 175,
    });

    const result = await h.freeze();

    assert.equal(result.changed, true);
    assert.equal(result.settledPriceKopecks, 420000);

    assert.equal(h.decisions.length, 0);
    assert.equal(h.order.status, "active");
    assert.deepEqual(h.order.completedBy, []);

    const repeated = await h.freeze();

    assert.equal(repeated.changed, false);

    assert.equal(
        repeated.settledPriceKopecks,
        result.settledPriceKopecks
    );

    assert.equal(
        new Date(repeated.workEndedAt).getTime(),
        new Date(result.workEndedAt).getTime()
    );
});

test("Hourly payment cannot be confirmed before freeze", async () => {
    const { h } = createHourlyHarness();

    await assert.rejects(
        h.submitRaw(20, {
            workConfirmed: true,
            cashStatus: "full",
        }),
        { httpStatus: 409 }
    );

    assert.equal(h.decisions.length, 0);
    assert.equal(h.order.workEndedAt, null);
});

test("Hourly payment requires explicit final price acceptance", async () => {
    const { h } = createHourlyHarness();

    await h.freeze();

    for (const price of [
        undefined,
        h.order.settledPriceKopecks - 1,
        h.order.settledPriceKopecks + 1,
    ]) {
        await assert.rejects(
            h.submitRaw(20, {
                workConfirmed: true,
                cashStatus: "full",
                acceptedPriceKopecks: price,
            }),
            { httpStatus: 409 }
        );
    }

    assert.equal(h.decisions.length, 0);

    await h.submit(20);

    assert.equal(h.decisions.length, 1);
});

test("Customer cannot freeze executor work time", async () => {
    const { h } = createHourlyHarness();

    await assert.rejects(
        h.freeze(10),
        { httpStatus: 403 }
    );

    assert.equal(h.order.workEndedAt, null);
});

test(
    "Pending addendum is cancelled before hourly settlement",
    async () => {
        const { h } = createHourlyHarness();
        const reference = createHourlyHarness();

        await reference.h.freeze();

        const expectedPrice =
            reference.h.order.settledPriceKopecks;

        h.setPendingChange(true);

        await h.freeze();

        assert.equal(h.hasPendingChange(), false);
        assert.ok(h.order.hourlySettlement);

        assert.equal(
            h.order.settledPriceKopecks,
            expectedPrice
        );

        assert.equal(h.order.status, "active");
        assert.equal(h.decisions.length, 0);
    }
);

test("Concurrent freeze requests preserve one settlement", async () => {
    const { h } = createHourlyHarness();

    const results = await Promise.all([
        h.freeze(),
        h.freeze(),
    ]);

    assert.equal(
        results.filter(item => item.changed).length,
        1
    );

    assert.equal(
        results[0].settledPriceKopecks,
        results[1].settledPriceKopecks
    );

    assert.equal(
        new Date(results[0].workEndedAt).getTime(),
        new Date(results[1].workEndedAt).getTime()
    );

    assert.equal(h.decisions.length, 0);
});


test(
    "Signed hourly assignment prevents fallback to fixed price",
    async () => {
        const { h } =
            createHourlyHarness();

        h.order.hourlyAgreement = null;

        await assert.rejects(
            h.submitRaw(20, {
                workConfirmed: true,
                cashStatus: "full",
            }),

            { httpStatus: 409 }
        );

        assert.equal(h.decisions.length, 0);
        assert.equal(h.order.status, "active");
        assert.equal(h.order.workEndedAt, null);
    }
);

test(
    "Missing hourly agreement cannot bypass frozen settlement validation",
    async () => {
        const { h } =
            createHourlyHarness();

        await h.freeze();

        const price =
            h.order.settledPriceKopecks;

        h.order.hourlyAgreement = null;

        await assert.rejects(
            h.submitRaw(20, {
                workConfirmed: true,
                cashStatus: "full",

                acceptedPriceKopecks:
                    price,
            }),

            { httpStatus: 409 }
        );

        assert.equal(h.decisions.length, 0);
        assert.equal(
            h.order.settledPriceKopecks,
            price
        );
    }
);

test(
    "Orphaned settlement cannot be accepted as a fixed order",
    async () => {
        const h = createHarness();

        h.order.settledPriceKopecks =
            500000;

        await assert.rejects(
            h.submit(20),

            { httpStatus: 409 }
        );

        assert.equal(h.decisions.length, 0);
        assert.equal(h.order.status, "active");
    }
);

test(
    "Repeated confirmation validates existing hourly settlement",
    async () => {
        const { h } =
            createHourlyHarness();

        await h.submit(20);

        const repeated =
            await h.submit(20);

        assert.equal(
            repeated.changed,
            false
        );

        assert.equal(h.decisions.length, 1);

        h.order.settledPriceKopecks += 1;

        await assert.rejects(
            h.submit(20),

            { httpStatus: 409 }
        );

        assert.equal(h.decisions.length, 1);
    }
);

test(
    "Customer cannot accept order after hourly agreement disappears",
    async () => {
        const { h } =
            createHourlyHarness();

        await h.submit(20);

        h.order.hourlyAgreement = null;
        h.order.hourlySettlement = null;
        h.order.settledPriceKopecks = null;

        await assert.rejects(
            h.submitRaw(10, {
                workConfirmed: true,

                qualityDecision: "accepted",

                cashStatus: "full",
            }),

            { httpStatus: 409 }
        );

        assert.equal(h.order.status, "active");
        assert.equal(h.decisions.length, 1);

        assert.deepEqual(
            h.order.completedBy,
            [20]
        );
    }
);
