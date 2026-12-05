const test = require("node:test");
const assert = require("node:assert/strict");

const {
    loadIsolatedService,
} = require("./helpers/loadIsolatedService");

function fixture() {
    const changes = [];
    const contracts = new Map();

    const order = {
        id: 101,
        creatorId: 10,
        executorId: 20,
        finalPriceKopecks: 700000,
    };

    const assignment = {
        id: 501,
        orderId: 101,
        type: "verified_assignment",
        status: "fully_signed",
        fullySignedAt: new Date("2026-12-05T10:00:00Z"),
        documentHash: "a".repeat(64),
        supersededAt: null,

        metadata: {
            snapshot: {
                terms: {
                    priceKopecks: 700000,
                },
            },
        },
    };

    const service = loadIsolatedService(
        "completionActEvidenceService.js",
        {
            "../models": {
                Contract: {
                    async findByPk(id) {
                        return contracts.get(String(id)) || null;
                    },
                },

                OrderChangeRequest: {
                    async findAll(options) {
                        assert.equal(options.where.orderId, order.id);
                        assert.equal(options.where.status, "applied");

                        return [...changes]
                            .filter(item =>
                                item.orderId === order.id &&
                                item.status === "applied"
                            )
                            .sort((a, b) =>
                                new Date(a.appliedAt) -
                                new Date(b.appliedAt) ||
                                a.id - b.id
                            );
                    },
                },

                Dispute: {
                    async findAll() {
                        return [];
                    },
                },
            },

            "./orderPayablePriceService": {
                getOrderPayablePriceKopecks:
                    value => value.finalPriceKopecks,
            },

            "./hourlyContractEvidenceService": {
                assertHourlyContractAgreement:
                    () => null,
            },
        }
    );

    function add({
        electronic = false,
        before = 500000,
        after = 700000,
        appliedAt = electronic
            ? "2026-12-05T11:00:00Z"
            : "2026-12-05T09:00:00Z",
    } = {}) {
        const id = changes.length + 1;
        const contractId = 600 + id;
        const applied = new Date(appliedAt);

        const change = {
            id,
            orderId: order.id,
            status: "applied",
            agreementContractId: contractId,
            basePriceKopecks: before,
            proposedPriceKopecks: after,
            additionalWork: `Работы №${id}`,
            appliedAt: applied,
        };

        const contract = {
            id: contractId,
            orderId: order.id,

            type: electronic
                ? "verified_addendum"
                : "regular_addendum",

            status: electronic
                ? "fully_signed"
                : "agreed",

            parentContractId: electronic
                ? assignment.id
                : null,

            finalizedAt: new Date(
                applied.getTime() - 1000
            ),

            fullySignedAt: electronic
                ? applied
                : null,

            supersededAt: null,
            documentNumber: `CC-ADD-101-V${id}`,
            documentHash: "b".repeat(64),

            metadata: {
                snapshot: {
                    orderId: order.id,
                    changeId: String(id),
                    electronic,

                    parentId: electronic
                        ? String(assignment.id)
                        : null,

                    parentHash: electronic
                        ? assignment.documentHash
                        : null,

                    creatorId: order.creatorId,
                    executorId: order.executorId,
                    basePriceKopecks: before,
                    proposedPriceKopecks: after,
                    additionalWork: change.additionalWork,
                },
            },
        };

        changes.push(change);

        contracts.set(
            String(contractId),
            contract
        );

        return { change, contract };
    }

    return {
        order,
        assignment,
        changes,
        contracts,
        add,

        build() {
            return service.buildAgreedPriceEvidence(
                order,
                assignment
            );
        },

        buildAct() {
            return service.buildCompletionActEvidence(
                order,
                assignment
            );
        },
    };
}

test("unchanged price without addenda", async () => {
    const f = fixture();
    const result = await f.build();

    assert.equal(result.initialPrice, 700000);
    assert.equal(result.finalPrice, 700000);
    assert.deepEqual(result.addenda, []);
});

test("regular addendum is already included in assignment price", async () => {
    const f = fixture();
    f.add();

    const result = await f.build();

    assert.equal(result.initialPrice, 700000);
    assert.equal(result.finalPrice, 700000);
    assert.deepEqual(result.addenda, []);
});

test("completion act uses correct price after regular addendum", async () => {
    const f = fixture();
    f.add();

    const result = await f.buildAct();

    assert.equal(result.originalPriceKopecks, 700000);
    assert.equal(result.finalPriceKopecks, 700000);
    assert.deepEqual(result.addenda, []);
});

test("regular addendum without price increase is accepted", async () => {
    const f = fixture();

    f.add({
        before: 700000,
        after: 700000,
    });

    const result = await f.build();

    assert.equal(result.finalPrice, 700000);
    assert.deepEqual(result.addenda, []);
});

test("multiple regular addenda form a continuous price chain", async () => {
    const f = fixture();

    f.add({
        before: 400000,
        after: 500000,
        appliedAt: "2026-12-05T08:00:00Z",
    });

    f.add({
        before: 500000,
        after: 700000,
    });

    const result = await f.build();

    assert.equal(result.initialPrice, 700000);
    assert.equal(result.finalPrice, 700000);
    assert.deepEqual(result.addenda, []);
});

test("regular and electronic addenda are not counted twice", async () => {
    const f = fixture();

    f.add();

    f.add({
        electronic: true,
        before: 700000,
        after: 900000,
    });

    f.order.finalPriceKopecks = 900000;

    const result = await f.build();

    assert.equal(result.initialPrice, 700000);
    assert.equal(result.finalPrice, 900000);
    assert.equal(result.addenda.length, 1);
    assert.equal(result.addenda[0].beforePriceKopecks, 700000);
    assert.equal(result.addenda[0].afterPriceKopecks, 900000);
});

test("electronic-only history remains supported", async () => {
    const f = fixture();

    f.add({
        electronic: true,
        before: 700000,
        after: 900000,
    });

    f.order.finalPriceKopecks = 900000;

    const result = await f.build();

    assert.equal(result.finalPrice, 900000);
    assert.equal(result.addenda.length, 1);
});

test("regular price chain must match signed assignment", async () => {
    const f = fixture();

    f.add({ after: 800000 });

    await assert.rejects(f.build());
});

test("broken regular price sequence is rejected", async () => {
    const f = fixture();

    f.add({
        before: 400000,
        after: 500000,
        appliedAt: "2026-12-05T08:00:00Z",
    });

    f.add({
        before: 600000,
        after: 700000,
    });

    await assert.rejects(f.build());
});

test("regular addendum after assignment signing is rejected", async () => {
    const f = fixture();

    f.add({
        appliedAt: "2026-12-05T11:00:00Z",
    });

    await assert.rejects(f.build());
});

test("regular addendum after electronic history is rejected", async () => {
    const f = fixture();

    f.add({
        electronic: true,
        before: 700000,
        after: 800000,
    });

    f.add({
        before: 800000,
        after: 900000,
        appliedAt: "2026-12-05T12:00:00Z",
    });

    f.order.finalPriceKopecks = 900000;

    await assert.rejects(f.build());
});

test("document from another order is rejected", async () => {
    const f = fixture();
    const { contract } = f.add();

    contract.orderId = 999;

    await assert.rejects(f.build());
});

test("tampered regular price snapshot is rejected", async () => {
    const f = fixture();
    const { contract } = f.add();

    contract.metadata.snapshot.proposedPriceKopecks = 900000;

    await assert.rejects(f.build());
});

test("tampered additional work is rejected", async () => {
    const f = fixture();
    const { contract } = f.add();

    contract.metadata.snapshot.additionalWork = "Подмена";

    await assert.rejects(f.build());
});

test("tampered executor identity is rejected", async () => {
    const f = fixture();
    const { contract } = f.add();

    contract.metadata.snapshot.executorId = 999;

    await assert.rejects(f.build());
});

test("superseded regular agreement is rejected", async () => {
    const f = fixture();
    const { contract } = f.add();

    contract.supersededAt = new Date();

    await assert.rejects(f.build());
});

test("unapproved regular agreement is rejected", async () => {
    const f = fixture();
    const { contract } = f.add();

    contract.status = "draft";

    await assert.rejects(f.build());
});

test("missing document hash is rejected", async () => {
    const f = fixture();
    const { contract } = f.add();

    contract.documentHash = null;

    await assert.rejects(f.build());
});

test("missing agreement document is rejected", async () => {
    const f = fixture();
    const { contract } = f.add();

    f.contracts.delete(String(contract.id));

    await assert.rejects(f.build());
});

test("duplicate agreement document is rejected", async () => {
    const f = fixture();
    const first = f.add();
    const second = f.add({
        before: 700000,
        after: 700000,
    });

    second.change.agreementContractId =
        first.contract.id;

    await assert.rejects(f.build());
});

test("unsigned electronic agreement remains rejected", async () => {
    const f = fixture();

    const { contract } = f.add({
        electronic: true,
        before: 700000,
        after: 900000,
    });

    contract.status = "partially_signed";
    contract.fullySignedAt = null;

    f.order.finalPriceKopecks = 900000;

    await assert.rejects(f.build());
});

test("electronic agreement linked to wrong assignment is rejected", async () => {
    const f = fixture();

    const { contract } = f.add({
        electronic: true,
        before: 700000,
        after: 900000,
    });

    contract.parentContractId = 999;
    f.order.finalPriceKopecks = 900000;

    await assert.rejects(f.build());
});

test("incorrect final order price is rejected", async () => {
    const f = fixture();

    f.add();

    f.order.finalPriceKopecks = 900000;

    await assert.rejects(f.build());
});

test("missing application timestamp is rejected", async () => {
    const f = fixture();
    const { change } = f.add();

    change.appliedAt = null;

    await assert.rejects(f.build());
});

test("regular agreement cannot be finalized after application", async () => {
    const f = fixture();
    const { contract } = f.add();

    contract.finalizedAt =
        new Date("2026-12-05T09:30:00Z");

    await assert.rejects(f.build());
});
