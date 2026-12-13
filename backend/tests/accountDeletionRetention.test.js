"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");

const modelsPath = require.resolve("../models");

let identityDocuments = [];
let benefitDocuments = [];

require.cache[modelsPath] = {
    id: modelsPath,
    filename: modelsPath,
    loaded: true,
    exports: {
        User: {
            async findByPk() {
                return { id: 42, role: "user" };
            },
        },
        sequelize: {
            async query(sql) {
                if (sql.includes("FROM verification_documents")) {
                    return identityDocuments;
                }

                if (sql.includes("FROM benefit_verification_documents")) {
                    return benefitDocuments;
                }

                throw new Error("Unexpected SQL");
            },
        },
    },
};

const { inspectAccountDocumentRetention } =
    require("../services/accountDeletionRetentionService");

const inspect = () =>
    inspectAccountDocumentRetention({ userId: 42 });

test("Account without documents can be deleted", async () => {
    identityDocuments = [];
    benefitDocuments = [];

    const result = await inspect();

    assert.equal(result.requiresReview, false);
});

test("Signature evidence is retained without blocking deletion", async () => {
    identityDocuments = [{
        id: "1",
        signature_evidence: 1,
        retention_until: null,
    }];

    benefitDocuments = [];

    const result = await inspect();

    assert.equal(result.requiresReview, false);
    assert.equal(result.summary.signatureEvidence, 1);
    assert.equal(
        result.documents[0].classification,
        "signature_evidence"
    );
});

test("Active retention does not block account deletion", async () => {
    identityDocuments = [];

    benefitDocuments = [{
        id: "2",
        retention_until: new Date(Date.now() + 86400000),
    }];

    const result = await inspect();

    assert.equal(result.requiresReview, false);
    assert.equal(result.summary.retentionActive, 1);
});

test("Expired retention requires document review", async () => {
    identityDocuments = [];

    benefitDocuments = [{
        id: "3",
        retention_until: new Date(Date.now() - 86400000),
    }];

    const result = await inspect();

    assert.equal(result.requiresReview, true);
    assert.equal(result.summary.retentionExpired, 1);
});

test("Undefined retention requires document review", async () => {
    identityDocuments = [{
        id: "4",
        signature_evidence: 0,
        retention_until: null,
    }];

    benefitDocuments = [];

    const result = await inspect();

    assert.equal(result.requiresReview, true);
    assert.equal(result.summary.retentionUndefined, 1);
});

test("Signature evidence does not bypass other retention checks", async () => {
    identityDocuments = [{
        id: "5",
        signature_evidence: 1,
        retention_until: null,
    }];

    benefitDocuments = [{
        id: "6",
        retention_until: null,
    }];

    const result = await inspect();

    assert.equal(result.requiresReview, true);
    assert.equal(result.summary.signatureEvidence, 1);
    assert.equal(result.summary.retentionUndefined, 1);
});
