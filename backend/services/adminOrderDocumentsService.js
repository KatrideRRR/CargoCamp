const fs = require("fs/promises");
const path = require("path");
const crypto = require("crypto");
const { Op } = require("sequelize");

const {
    Order,
    Contract,
    ContractSignature,
    ActionLog,
} = require("../models");

const {
    contractsRoot,
} = require("../config/storagePaths");

const {
    readVerifiedPdfIntegrity,
} = require("./verifiedPdfIntegrity");

const DOCUMENT_TYPES = [
    "verified_assignment",
    "verified_completion_act",
    "verified_addendum",
    "regular_addendum",
    "verified_completion_confirmation",
];

const EVIDENCE_TYPES = new Set([
    "verified_assignment",
    "verified_completion_act",
    "verified_addendum",
]);

const MAX_PDF_SIZE = 20 * 1024 * 1024;

function fail(httpStatus, message) {
    return Object.assign(
        new Error(message),
        { httpStatus }
    );
}

function validId(value) {
    return /^[1-9][0-9]{0,19}$/.test(
        String(value ?? "")
    );
}

function sameHash(a, b) {
    return /^[a-f0-9]{64}$/i.test(
        String(a || "")
    ) && String(a).toLowerCase() ===
        String(b || "").toLowerCase();
}

async function getOrder(orderId) {
    if (
        !validId(orderId) ||
        !Number.isSafeInteger(Number(orderId)) ||
        Number(orderId) > 2147483647
    ) {
        throw fail(400, "Некорректный ID заказа");
    }

    const order = await Order.findByPk(
        Number(orderId),
        {
            attributes: [
                "id",
                "creatorId",
                "executorId",
                "contractPath",
            ],
        }
    );

    if (!order) {
        throw fail(404, "Заказ не найден");
    }

    return order;
}

async function findLegacyFile(order) {
    const filename =
        `contract_${order.id}.pdf`;

    const candidate =
        path.join(contractsRoot, filename);

    try {
        const root = await fs.realpath(
            contractsRoot
        );

        const realFile = await fs.realpath(
            candidate
        );

        if (
            realFile !== path.join(root, filename)
        ) {
            throw fail(
                409,
                "Недопустимый путь договора"
            );
        }

        const stats = await fs.stat(realFile);

        if (!stats.isFile()) {
            throw fail(
                409,
                "Некорректный файл договора"
            );
        }

        return {
            realFile,
            filename,
            stats,
        };

    } catch (error) {
        if (error.code === "ENOENT") {
            return null;
        }

        throw error;
    }
}

async function readLegacyFile(order) {
    const file = await findLegacyFile(order);

    if (!file) {
        throw fail(
            404,
            "Оригинал договора не найден"
        );
    }

    if (
        file.stats.size < 5 ||
        file.stats.size > MAX_PDF_SIZE
    ) {
        throw fail(
            409,
            "Недопустимый размер договора"
        );
    }

    const buffer = await fs.readFile(
        file.realFile
    );

    validatePdf(buffer);

    return {
        buffer,
        filename: file.filename,

        // Hash calculated now, not a historical
        // signature or integrity certificate.
        sha256: crypto
            .createHash("sha256")
            .update(buffer)
            .digest("hex"),
    };
}

function validatePdf(buffer) {
    if (
        !Buffer.isBuffer(buffer) ||
        buffer.length < 5 ||
        buffer.length > MAX_PDF_SIZE ||
        buffer.subarray(0, 5)
            .toString("ascii") !== "%PDF-"
    ) {
        throw fail(
            409,
            "Некорректный PDF-документ"
        );
    }
}

async function listOrderDocuments(orderId) {
    const order = await getOrder(orderId);

    const contracts = await Contract.findAll({
        where: {
            orderId: order.id,
            type: {
                [Op.in]: DOCUMENT_TYPES,
            },
        },

        attributes: [
            "id",
            "orderId",
            "parentContractId",
            "type",
            "version",
            "status",
            "documentNumber",
            "documentHash",
            "storageKey",
            "createdAt",
            "finalizedAt",
            "fullySignedAt",
            "supersededAt",
        ],

        order: [
            ["createdAt", "ASC"],
            ["id", "ASC"],
        ],
    });

    const ids = contracts.map(
        item => item.id
    );

    const signatures = ids.length
        ? await ContractSignature.findAll({
            where: {
                contractId: {
                    [Op.in]: ids,
                },
            },

            attributes: [
                "id",
                "contractId",
                "userId",
                "partyRole",
                "method",
                "signedAt",
                "documentHash",
            ],

            order: [
                ["signedAt", "ASC"],
                ["id", "ASC"],
            ],
        })
        : [];

    const signaturesByContract = new Map();

    for (const signature of signatures) {
        const key = String(
            signature.contractId
        );

        const items =
            signaturesByContract.get(key) || [];

        items.push(signature);

        signaturesByContract.set(
            key,
            items
        );
    }

    const documents = contracts.map(
        contract => ({
            id: String(contract.id),
            orderId: order.id,

            parentContractId:
                contract.parentContractId == null
                    ? null
                    : String(
                        contract.parentContractId
                    ),

            type: contract.type,
            version: contract.version,
            status: contract.status,

            documentNumber:
                contract.documentNumber,

            documentHash:
                contract.documentHash,

            createdAt:
                contract.createdAt,

            finalizedAt:
                contract.finalizedAt,

            fullySignedAt:
                contract.fullySignedAt,

            supersededAt:
                contract.supersededAt,

            pdfAvailable: Boolean(
                contract.storageKey &&
                contract.documentHash
            ),

            evidenceAvailable:
                EVIDENCE_TYPES.has(
                    contract.type
                ) &&
                Boolean(
                    contract.storageKey &&
                    contract.documentHash
                ),

            signatures: (
                signaturesByContract.get(
                    String(contract.id)
                ) || []
            ).map(signature => ({
                id: String(signature.id),

                userId:
                    signature.userId,

                partyRole:
                    signature.partyRole,

                method:
                    signature.method,

                signedAt:
                    signature.signedAt,

                matchesDocumentHash:
                    sameHash(
                        signature.documentHash,
                        contract.documentHash
                    ),
            })),
        })
    );

    // Old orders can have a PDF outside
    // the versioned contracts table.

    const legacy = await findLegacyFile(order);

    if (legacy || order.contractPath) {
        documents.unshift({
            id: "legacy",

            orderId: order.id,

            type: "legacy_contract",

            version: null,

            status: "legacy",

            documentNumber:
                `contract_${order.id}`,

            documentHash: null,

            createdAt: null,

            fullySignedAt: null,

            supersededAt: null,

            pdfAvailable: Boolean(legacy),

            evidenceAvailable: false,

            signatures: [],
        });
    }

    return {
        success: true,
        orderId: order.id,
        documents,
    };
}

async function readOrderDocument({
    orderId,
    documentId,
    adminId,
}) {
    const order = await getOrder(orderId);

    if (!validId(adminId)) {
        throw fail(
            403,
            "Доступ запрещён"
        );
    }

    let result;
    let type;
    let version = null;

    if (documentId === "legacy") {
        result = await readLegacyFile(order);
        type = "legacy_contract";

    } else {
        if (!validId(documentId)) {
            throw fail(
                400,
                "Некорректный ID документа"
            );
        }

        // Document must belong to this order.
        const contract = await Contract.findOne({
            where: {
                id: documentId,
                orderId: order.id,
                type: {
                    [Op.in]: DOCUMENT_TYPES,
                },
            },
        });

        if (!contract) {
            throw fail(
                404,
                "Документ не найден"
            );
        }

        if (!contract.storageKey) {
            throw fail(
                404,
                "PDF ещё не сформирован"
            );
        }

        const verified =
            await readVerifiedPdfIntegrity(
                contract
            );

        validatePdf(verified.buffer);

        type = contract.type;
        version = contract.version;

        result = {
            ...verified,

            filename:
                `${type}-${order.id}-` +
                `${contract.id}-v${version}.pdf`,
        };
    }

    // Fail closed: do not disclose the PDF
    // if the audit record cannot be written.

    await ActionLog.create({
        actorUserId: adminId,
        actorRole: "admin",

        actionType:
            "admin_contract_pdf_accessed",

        entityType: "order",
        entityId: order.id,
        orderId: order.id,

        severity: "info",
        success: true,

        meta: {
            documentId:
                String(documentId),

            documentType: type,
            version,

            sha256: result.sha256,

            historicalHashVerified:
                documentId !== "legacy",
        },
    });

    return result;
}

module.exports = {
    listOrderDocuments,
    readOrderDocument,
};
