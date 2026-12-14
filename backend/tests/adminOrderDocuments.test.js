const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { createRequire } = require("node:module");

const servicePath = path.resolve(
    __dirname,
    "../services/adminOrderDocumentsService.js"
);

const integrityPath = path.resolve(
    __dirname,
    "../services/verifiedPdfIntegrity.js"
);

async function loadModule(filename, mocks) {
    const source = await fs.readFile(
        filename, "utf8"
    );

    const nativeRequire = createRequire(filename);

    const module = { exports: {} };

    const localRequire = name =>
        Object.prototype.hasOwnProperty.call(
            mocks, name
        )
            ? mocks[name]
            : nativeRequire(name);

    new Function(
        "require",
        "module",
        "exports",
        source
    )(
        localRequire,
        module,
        module.exports
    );

    return module.exports;
}

async function setup(t) {
    const root = await fs.mkdtemp(
        path.join(os.tmpdir(), "cc-admin-documents-")
    );

    t.after(() => fs.rm(root, {
        recursive: true,
        force: true,
    }));

    await fs.mkdir(
        path.join(root, "verified")
    );

    const pdf = Buffer.from(
        "%PDF-1.4\n" +
        "Synthetic test PDF fixture\n".repeat(12) +
        "%%EOF\n"
    );

    const sha256 = crypto
        .createHash("sha256")
        .update(pdf)
        .digest("hex");

    const types = [
        "verified_assignment",
        "verified_completion_act",
        "verified_addendum",
        "regular_addendum",
        "verified_completion_confirmation",
    ];

    const documents = [
        ...types.map((type, index) => ({
            id: String(index + 1),
            orderId: 101,
            type,
            version: 1,
            status: "fully_signed",
            documentHash: sha256,
            storageKey:
                `verified/${type}_101_v1_` +
                `${crypto.randomUUID()}.pdf`,
        })),
        {
            id: "6",
            orderId: 101,
            type: "verified_assignment",
            version: 2,
            status: "draft",
            documentHash: sha256,
            storageKey:
                "verified/verified_assignment_101_v2_" +
                `${crypto.randomUUID()}.pdf`,
        },
    ];

    for (const doc of documents) {
        await fs.writeFile(
            path.join(root, doc.storageKey),
            pdf
        );
    }

    documents.push({
        ...documents[0],
        id: "999",
        orderId: 202,
    });

    const audits = [];

    const state = {
        failAudit: false,
        legacyPath: null,
    };

    const { Op } = require("sequelize");

    const models = {
        Order: {
            findByPk: async id =>
                [101, 202].includes(Number(id))
                    ? {
                        id: Number(id),
                        creatorId: 15,
                        executorId: 32,
                        contractPath: state.legacyPath,
                    }
                    : null,
        },

        Contract: {
            findAll: async ({ where }) =>
                documents.filter(doc =>
                    doc.orderId === where.orderId &&
                    where.type[Op.in].includes(doc.type)
                ),

            findOne: async ({ where }) =>
                documents.find(doc =>
                    String(doc.id) === String(where.id) &&
                    doc.orderId === where.orderId &&
                    where.type[Op.in].includes(doc.type)
                ) || null,
        },

        ContractSignature: {
            findAll: async ({ where }) => [
                {
                    id: "11",
                    contractId: "1",
                    userId: 15,
                    partyRole: "creator",
                    method: "authenticated_click",
                    signedAt: new Date(),
                    documentHash: sha256,
                },
                {
                    id: "12",
                    contractId: "1",
                    userId: 32,
                    partyRole: "executor",
                    method: "authenticated_click",
                    signedAt: new Date(),
                    documentHash: "0".repeat(64),
                },
            ].filter(signature =>
                where.contractId[Op.in].includes(
                    signature.contractId
                )
            ),
        },

        ActionLog: {
            create: async entry => {
                if (state.failAudit) {
                    throw new Error("TEST_AUDIT_FAILED");
                }

                audits.push(entry);
            },
        },
    };

    const storage = {
        contractsRoot: root,
    };

    const integrity = await loadModule(
        integrityPath,
        {
            "../config/storagePaths": storage,
        }
    );

    const service = await loadModule(
        servicePath,
        {
            "../models": models,
            "../config/storagePaths": storage,
            "./verifiedPdfIntegrity": integrity,
        }
    );

    const read = (
        documentId = "1",
        orderId = 101,
        adminId = 7
    ) => service.readOrderDocument({
        documentId,
        orderId,
        adminId,
    });

    return {
        root,
        pdf,
        sha256,
        documents,
        audits,
        state,
        service,
        integrity,
        read,
    };
}

test("Archive returns all five types and all revisions", async t => {
    const x = await setup(t);

    const result =
        await x.service.listOrderDocuments(101);

    assert.equal(result.documents.length, 6);

    assert.equal(
        new Set(result.documents.map(d => d.type)).size,
        5
    );

    assert.equal(
        result.documents.filter(
            d => d.type === "verified_assignment"
        ).length,
        2
    );

    assert.ok(
        result.documents.every(d => d.orderId === 101)
    );
});

test("Archive exposes signature consistency but not storage paths", async t => {
    const x = await setup(t);

    const result =
        await x.service.listOrderDocuments(101);

    const doc = result.documents.find(
        item => item.id === "1"
    );

    assert.equal(doc.signatures.length, 2);

    assert.equal(
        doc.signatures[0].matchesDocumentHash,
        true
    );

    assert.equal(
        doc.signatures[1].matchesDocumentHash,
        false
    );

    assert.ok(!JSON.stringify(result).includes("storageKey"));
    assert.ok(!JSON.stringify(result).includes(x.root));
});

test("Archive reads original bytes for every document type", async t => {
    const x = await setup(t);

    for (let id = 1; id <= 6; id++) {
        const result = await x.read(String(id));

        assert.deepEqual(result.buffer, x.pdf);
        assert.equal(result.sha256, x.sha256);
    }

    assert.equal(x.audits.length, 6);

    for (const audit of x.audits) {
        assert.equal(audit.actorUserId, 7);
        assert.equal(audit.actorRole, "admin");
        assert.equal(audit.orderId, 101);
        assert.equal(
            audit.actionType,
            "admin_contract_pdf_accessed"
        );
    }
});

test("Archive rejects documents belonging to another order", async t => {
    const x = await setup(t);

    await assert.rejects(
        x.read("999"),
        { httpStatus: 404 }
    );

    assert.equal(x.audits.length, 0);
});

test("Archive rejects unknown orders", async t => {
    const x = await setup(t);

    await assert.rejects(
        x.service.listOrderDocuments(404),
        { httpStatus: 404 }
    );

    await assert.rejects(
        x.read("1", 404),
        { httpStatus: 404 }
    );
});

test("Archive rejects malformed IDs", async t => {
    const x = await setup(t);

    for (const id of [
        "0", "-1", "../1", "1.5", "1e2"
    ]) {
        await assert.rejects(
            x.service.listOrderDocuments(id),
            { httpStatus: 400 }
        );

        await assert.rejects(
            x.read(id),
            { httpStatus: 400 }
        );
    }
});

test("Archive rejects missing administrator identity", async t => {
    const x = await setup(t);

    await assert.rejects(
        x.read("1", 101, null),
        { httpStatus: 403 }
    );

    assert.equal(x.audits.length, 0);
});

test("Archive rejects modified PDF", async t => {
    const x = await setup(t);

    await fs.appendFile(
        path.join(x.root, x.documents[0].storageKey),
        "\nMODIFIED"
    );

    await assert.rejects(
        x.read(),
        { httpStatus: 409 }
    );

    assert.equal(x.audits.length, 0);
});

test("Archive rejects missing PDF", async t => {
    const x = await setup(t);

    await fs.unlink(
        path.join(x.root, x.documents[0].storageKey)
    );

    await assert.rejects(
        x.read(),
        { httpStatus: 409 }
    );
});

test("Archive rejects unsafe stored paths", async t => {
    const x = await setup(t);

    x.documents[0].storageKey =
        "verified/../../foreign.pdf";

    await assert.rejects(
        x.read(),
        { httpStatus: 409 }
    );
});

test("Archive never returns PDF when audit fails", async t => {
    const x = await setup(t);

    x.state.failAudit = true;

    await assert.rejects(
        x.read(),
        /TEST_AUDIT_FAILED/
    );

    assert.equal(x.audits.length, 0);
});

test("Archive includes and reads legacy PDF", async t => {
    const x = await setup(t);

    await fs.writeFile(
        path.join(x.root, "contract_101.pdf"),
        x.pdf
    );

    const result =
        await x.service.listOrderDocuments(101);

    const legacy = result.documents.find(
        d => d.id === "legacy"
    );

    assert.ok(legacy);
    assert.equal(legacy.documentHash, null);
    assert.equal(legacy.evidenceAvailable, false);
    assert.equal(legacy.pdfAvailable, true);

    const file = await x.read("legacy");

    assert.deepEqual(file.buffer, x.pdf);

    assert.equal(
        x.audits[0].meta.historicalHashVerified,
        false
    );
});

test("Archive reports missing legacy PDF", async t => {
    const x = await setup(t);

    x.state.legacyPath = "contract_101.pdf";

    const result =
        await x.service.listOrderDocuments(101);

    const doc = result.documents.find(
        d => d.id === "legacy"
    );

    assert.equal(doc.pdfAvailable, false);

    await assert.rejects(
        x.read("legacy"),
        { httpStatus: 404 }
    );
});

test("Archive rejects non-PDF legacy files", async t => {
    const x = await setup(t);

    await fs.writeFile(
        path.join(x.root, "contract_101.pdf"),
        "This is not a PDF"
    );

    await assert.rejects(
        x.read("legacy"),
        { httpStatus: 409 }
    );
});

test("Existing integrity API still returns SHA-256", async t => {
    const x = await setup(t);

    const result =
        await x.integrity.assertVerifiedPdfIntegrity(
            x.documents[0]
        );

    assert.equal(result, x.sha256);
});

test("Archive rejects a legacy symlink to another order", async t => {
    const x = await setup(t);

    await fs.writeFile(
        path.join(x.root, "contract_202.pdf"),
        x.pdf
    );

    await fs.symlink(
        path.join(x.root, "contract_202.pdf"),
        path.join(x.root, "contract_101.pdf")
    );

    await assert.rejects(
        x.read("legacy"),
        { httpStatus: 409 }
    );

    assert.equal(x.audits.length, 0);
});
