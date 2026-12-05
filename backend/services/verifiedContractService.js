const fs = require("fs/promises");
const path = require("path");
const crypto = require("crypto");

const {
    validateHourlyAgreement,
} = require("./hourlySettlementService");
const {
    getCurrentVerifiedIdentity,
} = require("./identityStatusService");
const {
    buildOrderContractDetails,
} = require("./orderContractDetailsService");
const {
    collectOrderPhotoAnnex,
} = require("./orderPhotoAnnexService");

const {
    sequelize,
    Order,
    Contract,
    ContractEvent,
} = require("../models");

const {
    contractsRoot,
} = require("../config/storagePaths");

const generateVerifiedAssignmentPDF =
    require("../utils/generateVerifiedAssignmentPDF");

const CONTRACT_TYPE = "verified_assignment";
function requiresAssignmentReplacement(contract, order) {
    if (
        !contract ||
        !["draft", "partially_signed"].includes(contract.status) ||
        contract.fullySignedAt
    ) {
        return false;
    }

    const currentPrice = Number(order.finalPriceKopecks);

    return (
        Number.isSafeInteger(currentPrice) &&
        currentPrice > 0 &&
        (
            Boolean(contract.supersededAt) ||
            Number(contract.metadata?.snapshot?.terms?.priceKopecks) !==
                currentPrice
        )
    );
}

function assignmentConflict() {
    return Object.assign(
        new Error(
            "Условия заказа изменились. Повторите создание договора."
        ),
        { httpStatus: 409 }
    );
}

const verifiedRoot = path.join(
    contractsRoot,
    "verified"
);

async function findActiveVerification(
    userId,
    now
) {
    return getCurrentVerifiedIdentity(
        userId,
        { now }
    );
}

function identitySnapshot(record, userId) {
    return {
        userId,
        verificationId: String(record.id),
        statusAtCreation: record.status,
        verifiedAt: record.verifiedAt,
        expiresAt: record.expiresAt,
        method: record.verificationMethod,
        assuranceLevel: record.assuranceLevel,
    };
}

function createSnapshot(
    order,
    creatorVerification,
    executorVerification,
    generatedAt,
    version
) {
    const orderId = Number(order.id);

    const priceKopecks =
        order.finalPriceKopecks != null
            ? Number(order.finalPriceKopecks)
            : Math.round(
                Number(order.proposedSum || 0) * 100
            );

    if (
        !Number.isSafeInteger(priceKopecks) ||
        priceKopecks <= 0
    ) {
        throw new Error(
            "Невозможно сформировать договор: " +
            "некорректная стоимость заказа"
        );
    }

    const hourlyAgreement =
        order.hourlyAgreement == null
            ? null
            : validateHourlyAgreement(
                order.hourlyAgreement
            );

    if (
        hourlyAgreement &&
        (
            order.paymentType !== "cash" ||
            hourlyAgreement.agreedMinimumPriceKopecks !==
                priceKopecks
        )
    ) {
        throw new Error(
            "Почасовые условия не совпадают " +
            "с согласованной стоимостью договора"
        );
    }

    const detailSnapshot = buildOrderContractDetails(order);

    return {
        schemaVersion: 1,
        version: version,

        documentNumber:
            `CC-VA-${orderId}-V${version}`,

        generatedAt:
            generatedAt.toISOString(),

        customer: {
            userId: Number(order.creatorId),
            profileName:
                order.creator?.username ||
                `Пользователь ${order.creatorId}`,

            identity: identitySnapshot(
                creatorVerification,
                Number(order.creatorId)
            ),
        },

        executor: {
            userId: Number(order.executorId),
            profileName:
                order.executor?.username ||
                `Пользователь ${order.executorId}`,

            identity: identitySnapshot(
                executorVerification,
                Number(order.executorId)
            ),
        },

        terms: {
            orderId,

            service:
                order.service?.name || "—",

            isAsap:
                order.isAsap === true,

            serviceDetails:
            detailSnapshot.raw,

            serviceDetailRows:
            detailSnapshot.rows,

            category:
                order.category?.name || "—",

            subcategory:
                order.subcategory?.name || "—",

            address: order.address || "—",

            description:
                order.description || "—",

            workTime:
                order.workTime || null,

            priceKopecks,

            ...(hourlyAgreement
                ? {
                    hourlyAgreement:
                        JSON.parse(
                            JSON.stringify(hourlyAgreement)
                        ),
                }
                : {}),

            paymentType:
                order.paymentType || "—",
        },
    };
}

async function createVerifiedAssignmentIfEligible(order) {
    if (
        !order ||
        !order.id ||
        !order.creatorId ||
        !order.executorId
    ) {
        return null;
    }

    const orderId = Number(order.id);

    if (
        Number(order.creatorId) ===
        Number(order.executorId)
    ) {
        return null;
    }

    /*
     * Идемпотентность:
     * повторный вызов не создаёт вторую
     * первую версию документа.
     */
    const existing = await Contract.findOne({
        where: {
            orderId,
            type: CONTRACT_TYPE,
        },
        order: [["version", "DESC"]],
    });

    if (
        existing &&
        !requiresAssignmentReplacement(existing, order)
    ) {
        return {
            contract: existing,
            created: false,
        };
    }

    const version = existing
        ? Number(existing.version) + 1
        : 1;

    const lookup = {
        orderId,
        type: CONTRACT_TYPE,
        version,
    };

    const now = new Date();

    const [
        creatorVerification,
        executorVerification,
    ] = await Promise.all([
        findActiveVerification(order.creatorId, now),
        findActiveVerification(order.executorId, now),
    ]);

    /*
     * Если хотя бы одна сторона не подтверждена,
     * остаётся действующий обычный договор.
     */
    if (
        !creatorVerification ||
        !executorVerification
    ) {
        return null;
    }

    const snapshot = createSnapshot(
        order,
        creatorVerification,
        executorVerification,
        now,
        version
    );

    const photoAnnex =
        await collectOrderPhotoAnnex(
            order,
            "assignment"
        );

    snapshot.photoManifest =
        photoAnnex.manifest;

    await fs.mkdir(verifiedRoot, {
        recursive: true,
        mode: 0o700,
    });

    /*
     * Уникальное имя исключает перезапись
     * старой версии даже при повторных запросах.
     */
    const fileName =
        `verified_assignment_${orderId}_v${version}_` +
        `${crypto.randomUUID()}.pdf`;

    const storageKey =
        `verified/${fileName}`;

    const absolutePath = path.join(
        verifiedRoot,
        fileName
    );

    let fileWritten = false;

    try {
        const pdfBuffer =
            await generateVerifiedAssignmentPDF(
                snapshot,
                photoAnnex
            );

        if (
            !Buffer.isBuffer(pdfBuffer) ||
            pdfBuffer.length < 100 ||
            pdfBuffer.subarray(0, 5)
                .toString("ascii") !== "%PDF-"
        ) {
            throw new Error(
                "Генератор вернул некорректный PDF"
            );
        }

        const documentHash = crypto
            .createHash("sha256")
            .update(pdfBuffer)
            .digest("hex");

        await fs.writeFile(
            absolutePath,
            pdfBuffer,
            {
                flag: "wx",
                mode: 0o600,
            }
        );

        fileWritten = true;

        const contract =
            await sequelize.transaction(
                async (transaction) => {
                    const lockedOrder = await Order.findByPk(
                        orderId,
                        {
                            transaction,
                            lock: transaction.LOCK.UPDATE,
                        }
                    );

                    if (
                        !lockedOrder ||
                        lockedOrder.status !== "active" ||
                        lockedOrder.verifiedAssignmentEligible !== true ||
                        lockedOrder.workEndedAt ||
                        !Array.isArray(lockedOrder.completedBy) ||
                        lockedOrder.completedBy.length !== 0 ||
                        Number(lockedOrder.creatorId) !==
                            Number(order.creatorId) ||
                        Number(lockedOrder.executorId) !==
                            Number(order.executorId) ||
                        Number(lockedOrder.finalPriceKopecks) !==
                            snapshot.terms.priceKopecks
                    ) {
                        throw assignmentConflict();
                    }

                    const latest = await Contract.findOne({
                        where: {
                            orderId,
                            type: CONTRACT_TYPE,
                        },
                        order: [["version", "DESC"]],
                        transaction,
                        lock: transaction.LOCK.UPDATE,
                    });

                    if (
                        String(latest?.id || "") !==
                        String(existing?.id || "")
                    ) {
                        throw assignmentConflict();
                    }

                    if (latest) {
                        if (
                            !requiresAssignmentReplacement(
                                latest,
                                lockedOrder
                            )
                        ) {
                            throw assignmentConflict();
                        }

                        await latest.update(
                            { supersededAt: new Date() },
                            { transaction }
                        );
                    }

                    const created =
                        await Contract.create(
                            {
                                orderId,
                                parentContractId: null,

                                type: CONTRACT_TYPE,
                                version: version,
                                status: "draft",

                                documentNumber:
                                snapshot.documentNumber,

                                jurisdiction: "RU",

                                templateCode:
                                    "verified_assignment_default",

                                templateVersion: "5",

                                storageKey,
                                documentHash,

                                finalizedAt: null,
                                fullySignedAt: null,

                                metadata: {
                                    snapshot,

                                    signatureState:
                                        "not_signed",
                                },
                            },
                            {transaction}
                        );

                    await ContractEvent.create(
                        {
                            contractId: created.id,

                            actorUserId: null,
                            actorRole: "system",

                            eventType:
                                "draft_created",

                            eventAt: now,

                            metadata: {
                                documentHash,
                                documentNumber:
                                snapshot.documentNumber,

                                creatorVerificationId:
                                    String(
                                        creatorVerification.id
                                    ),

                                executorVerificationId:
                                    String(
                                        executorVerification.id
                                    ),
                            },
                        },
                        {transaction}
                    );

                    return created;
                }
            );

        return {
            contract,
            created: true,
        };

    } catch (error) {
        if (fileWritten) {
            await fs.rm(absolutePath, {
                force: true,
            }).catch((cleanupError) => {
                console.error(
                    "Не удалось очистить PDF:",
                    cleanupError
                );
            });
        }

        /*
         * Если два запроса одновременно пытались
         * создать v1, уникальный индекс
         * предотвращает дублирование.
         */
        if (
            error.name ===
            "SequelizeUniqueConstraintError"
        ) {
            const winner =
                await Contract.findOne({
                    where: lookup,
                });

            if (winner) {
                return {
                    contract: winner,
                    created: false,
                };
            }
        }

        throw error;
    }
}

module.exports = {
    createVerifiedAssignmentIfEligible,
    requiresAssignmentReplacement,
};
