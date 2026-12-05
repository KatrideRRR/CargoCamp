const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const path = require("node:path");

const {
    loadIsolatedService,
} = require("./helpers/loadIsolatedService");

function fixture() {
    const contracts = [];
    const events = [];
    const files = new Map();

    const controls = {
        failPdf: false,
        failEvent: false,
        beforeTransaction: null,
    };

    const order = {
        id: 101,
        creatorId: 10,
        executorId: 20,
        status: "active",
        verifiedAssignmentEligible: true,
        completedBy: [],
        workEndedAt: null,
        finalPriceKopecks: 500000,
        proposedSum: 5000,
        paymentType: "cash",
    };

    let nextId = 1;
    let queue = Promise.resolve();

    function attachUpdate(contract) {
        contract.update = async function (values) {
            Object.assign(this, values);
            return this;
        };

        return contract;
    }

    const sequelize = {
        async transaction(callback) {
            const previous = queue;

            let release;

            queue = new Promise(resolve => {
                release = resolve;
            });

            await previous;

            try {
                if (controls.beforeTransaction) {
                    const hook = controls.beforeTransaction;
                    controls.beforeTransaction = null;
                    await hook();
                }

                const backup = contracts.map(item => ({
                    ...item,
                }));

                const eventCount = events.length;

                try {
                    return await callback({
                        LOCK: { UPDATE: "UPDATE" },
                    });
                } catch (error) {
                    contracts.splice(
                        0,
                        contracts.length,
                        ...backup.map(attachUpdate)
                    );

                    events.length = eventCount;

                    throw error;
                }
            } finally {
                release();
            }
        },
    };

    const Contract = {
        async findOne({ where }) {
            return contracts
                .filter(item =>
                    Object.entries(where).every(
                        ([key, value]) => item[key] === value
                    )
                )
                .sort((a, b) => b.version - a.version)[0] || null;
        },

        async create(values) {
            assert.equal(
                contracts.some(item =>
                    item.orderId === values.orderId &&
                    item.type === values.type &&
                    item.version === values.version
                ),
                false,
                "Duplicate document version"
            );

            const contract = attachUpdate({
                id: nextId++,
                supersededAt: null,
                ...values,
            });

            contracts.push(contract);

            return contract;
        },
    };

    const service = loadIsolatedService(
        "verifiedContractService.js",
        {
            "fs/promises": {
                async mkdir() {},

                async writeFile(filename, buffer) {
                    assert.equal(files.has(filename), false);
                    files.set(filename, Buffer.from(buffer));
                },

                async rm(filename) {
                    files.delete(filename);
                },
            },

            path,
            crypto,

            "./hourlySettlementService": {
                validateHourlyAgreement: value => value,
            },

            "./identityStatusService": {
                async getCurrentVerifiedIdentity(userId) {
                    return {
                        id: userId,
                        status: "verified",
                        verifiedAt: new Date(),
                    };
                },
            },

            "./orderContractDetailsService": {
                buildOrderContractDetails() {
                    return { raw: {}, rows: [] };
                },
            },

            "./orderPhotoAnnexService": {
                async collectOrderPhotoAnnex() {
                    return { manifest: [] };
                },
            },

            "../models": {
                sequelize,

                Order: {
                    async findByPk(id, options) {
                        assert.equal(id, order.id);
                        assert.equal(options.lock, "UPDATE");
                        return order;
                    },
                },

                Contract,

                ContractEvent: {
                    async create(values) {
                        if (controls.failEvent) {
                            throw new Error("TEST_EVENT_FAILURE");
                        }

                        events.push(values);
                    },
                },
            },

            "../config/storagePaths": {
                contractsRoot: "/isolated-contract-tests",
            },

            "../utils/generateVerifiedAssignmentPDF":
                async snapshot => {
                    if (controls.failPdf) {
                        throw new Error("TEST_PDF_FAILURE");
                    }

                    return Buffer.from(
                        "%PDF-1.7\n" +
                        JSON.stringify(snapshot)
                    );
                },
        }
    );

    return {
        order,
        contracts,
        events,
        files,
        controls,

        create() {
            return service.createVerifiedAssignmentIfEligible({
                ...order,
            });
        },

        requiresReplacement(contract) {
            return service.requiresAssignmentReplacement(
                contract,
                order
            );
        },
    };
}

test("creates the first assignment version", async () => {
    const f = fixture();
    const result = await f.create();

    assert.equal(result.created, true);
    assert.equal(result.contract.version, 1);
    assert.equal(result.contract.documentNumber, "CC-VA-101-V1");
    assert.equal(f.contracts.length, 1);
    assert.equal(f.files.size, 1);
    assert.equal(f.events.length, 1);
});

test("unchanged price returns the existing assignment", async () => {
    const f = fixture();
    const first = await f.create();
    const second = await f.create();

    assert.equal(second.created, false);
    assert.equal(second.contract.id, first.contract.id);
    assert.equal(f.contracts.length, 1);
    assert.equal(f.files.size, 1);
});

test("changed price creates V2 and preserves original PDF", async () => {
    const f = fixture();
    const first = (await f.create()).contract;
    const hash = first.documentHash;

    const originalFiles = [...f.files.entries()];

    f.order.finalPriceKopecks = 700000;

    assert.equal(f.requiresReplacement(first), true);

    const second = (await f.create()).contract;

    assert.equal(second.version, 2);
    assert.equal(second.documentNumber, "CC-VA-101-V2");
    assert.equal(second.metadata.snapshot.version, 2);
    assert.equal(
        second.metadata.snapshot.terms.priceKopecks,
        700000
    );

    assert.equal(second.status, "draft");
    assert.ok(first.supersededAt);
    assert.equal(first.documentHash, hash);
    assert.notEqual(second.documentHash, hash);
    assert.equal(second.supersededAt, null);
    assert.equal(f.files.size, 2);

    for (const [filename, buffer] of originalFiles) {
        assert.deepEqual(f.files.get(filename), buffer);
    }
});

test("partially signed assignment is replaced without changing its status", async () => {
    const f = fixture();
    const first = (await f.create()).contract;

    first.status = "partially_signed";
    first.metadata.signatureState = "partially_signed";

    f.order.finalPriceKopecks = 700000;

    const second = (await f.create()).contract;

    assert.equal(first.status, "partially_signed");
    assert.equal(
        first.metadata.signatureState,
        "partially_signed"
    );

    assert.ok(first.supersededAt);
    assert.equal(second.version, 2);
    assert.equal(second.status, "draft");
    assert.equal(
        second.metadata.signatureState,
        "not_signed"
    );
});

test("fully signed assignment cannot be replaced", async () => {
    const f = fixture();
    const first = (await f.create()).contract;

    first.status = "fully_signed";
    first.fullySignedAt = new Date();

    f.order.finalPriceKopecks = 700000;

    assert.equal(f.requiresReplacement(first), false);

    const second = await f.create();

    assert.equal(second.created, false);
    assert.equal(second.contract.id, first.id);
    assert.equal(first.supersededAt, null);
    assert.equal(f.contracts.length, 1);
});

test("repeated price changes produce sequential versions", async () => {
    const f = fixture();

    await f.create();

    f.order.finalPriceKopecks = 700000;
    await f.create();

    f.order.finalPriceKopecks = 900000;
    const third = (await f.create()).contract;

    assert.equal(third.version, 3);

    assert.equal(
        f.contracts.filter(item => !item.supersededAt).length,
        1
    );

    assert.equal(f.files.size, 3);
});

test("PDF generation failure preserves current assignment", async () => {
    const f = fixture();
    const first = (await f.create()).contract;

    f.order.finalPriceKopecks = 700000;
    f.controls.failPdf = true;

    await assert.rejects(f.create(), /TEST_PDF_FAILURE/);

    assert.equal(first.supersededAt, null);
    assert.equal(f.contracts.length, 1);
    assert.equal(f.files.size, 1);
});

test("failed audit rolls back replacement and removes new PDF", async () => {
    const f = fixture();

    await f.create();

    f.order.finalPriceKopecks = 700000;
    f.controls.failEvent = true;

    await assert.rejects(f.create(), /TEST_EVENT_FAILURE/);

    assert.equal(f.contracts.length, 1);
    assert.equal(f.contracts[0].supersededAt, null);
    assert.equal(f.files.size, 1);
    assert.equal(f.events.length, 1);
});

test("price change during PDF generation prevents stale document creation", async () => {
    const f = fixture();

    await f.create();

    f.order.finalPriceKopecks = 700000;

    f.controls.beforeTransaction = () => {
        f.order.finalPriceKopecks = 800000;
    };

    await assert.rejects(
        f.create(),
        error => error.httpStatus === 409
    );

    assert.equal(f.contracts.length, 1);
    assert.equal(f.contracts[0].supersededAt, null);
    assert.equal(f.files.size, 1);
});

test("concurrent final signature prevents replacement", async () => {
    const f = fixture();
    const first = (await f.create()).contract;

    f.order.finalPriceKopecks = 700000;

    f.controls.beforeTransaction = () => {
        first.status = "fully_signed";
        first.fullySignedAt = new Date();
    };

    await assert.rejects(
        f.create(),
        error => error.httpStatus === 409
    );

    assert.equal(f.contracts.length, 1);
    assert.equal(f.contracts[0].supersededAt, null);
    assert.equal(f.files.size, 1);
});

test("concurrent requests cannot create duplicate versions", async () => {
    const f = fixture();

    await f.create();

    f.order.finalPriceKopecks = 700000;

    const results = await Promise.allSettled([
        f.create(),
        f.create(),
    ]);

    assert.equal(
        results.filter(item =>
            item.status === "fulfilled" &&
            item.value.created
        ).length,
        1
    );

    assert.equal(f.contracts.length, 2);

    assert.equal(
        f.contracts.filter(item => !item.supersededAt).length,
        1
    );

    assert.equal(f.files.size, 2);
});

test("completed order cannot create a new assignment", async () => {
    const f = fixture();

    await f.create();

    f.order.finalPriceKopecks = 700000;
    f.order.status = "completed";

    await assert.rejects(
        f.create(),
        error => error.httpStatus === 409
    );

    assert.equal(f.contracts.length, 1);
    assert.equal(f.files.size, 1);
});
