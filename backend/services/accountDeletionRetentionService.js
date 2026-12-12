"use strict";

const { QueryTypes } = require("sequelize");

const {
    sequelize,
    User,
} = require("../models");

async function inspectAccountDocumentRetention({
    userId,
    transaction,
}) {
    const user = await User.findByPk(userId, {
        transaction,
    });

    if (!user || user.role === "admin") {
        throw new Error("Account deletion unavailable");
    }

    const identityDocuments = await sequelize.query(`
        SELECT
            CAST(d.id AS CHAR) AS id,
            d.retention_until,
            CASE WHEN EXISTS (
                SELECT 1
                FROM contract_signatures s
                WHERE s.verification_id = d.verification_id
            ) OR EXISTS (
                SELECT 1
                FROM pep_enrollments p
                WHERE p.verification_id = d.verification_id
            )
            THEN 1 ELSE 0 END AS signature_evidence
        FROM verification_documents d
        WHERE d.user_id = :userId
          AND d.deleted_at IS NULL
    `, {
        replacements: { userId },
        type: QueryTypes.SELECT,
        transaction,
    });

    const benefitDocuments = await sequelize.query(`
        SELECT
            CAST(id AS CHAR) AS id,
            retention_until
        FROM benefit_verification_documents
        WHERE user_id = :userId
          AND deleted_at IS NULL
    `, {
        replacements: { userId },
        type: QueryTypes.SELECT,
        transaction,
    });

    const now = Date.now();

    const summary = {
        identityDocuments: identityDocuments.length,
        benefitDocuments: benefitDocuments.length,
        signatureEvidence: 0,
        retentionActive: 0,
        retentionExpired: 0,
        retentionUndefined: 0,
    };

    const documents = [
        ...identityDocuments.map(document => ({
            ...document,
            type: "identity",
        })),
        ...benefitDocuments.map(document => ({
            ...document,
            type: "benefit",
        })),
    ].map(document => {
        let classification;

        const retention = document.retention_until
            ? new Date(document.retention_until).getTime()
            : NaN;

        if (Number(document.signature_evidence) === 1) {
            classification = "signature_evidence";
            summary.signatureEvidence++;
        } else if (!Number.isFinite(retention)) {
            classification = "retention_undefined";
            summary.retentionUndefined++;
        } else if (retention > now) {
            classification = "retention_active";
            summary.retentionActive++;
        } else {
            classification = "retention_expired";
            summary.retentionExpired++;
        }

        return {
            id: document.id,
            type: document.type,
            classification,
            retentionUntil: document.retention_until,
        };
    });

    return {
        summary,
        documents,
        requiresReview:
            summary.retentionUndefined > 0 ||
            summary.retentionExpired > 0 ||
            summary.signatureEvidence > 0,
    };
}

module.exports = {
    inspectAccountDocumentRetention,
};
