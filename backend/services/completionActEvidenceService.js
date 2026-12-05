
const {
    Contract,
    Dispute,
    OrderChangeRequest,
} = require("../models");

const {
    getOrderPayablePriceKopecks,
} = require("./orderPayablePriceService");

const {
    assertHourlyContractAgreement,
} = require("./hourlyContractEvidenceService");

function validPrice(value) {
    const number = Number(value);

    if (!Number.isSafeInteger(number) || number <= 0) {
        throw new Error("Некорректная стоимость в истории заказа");
    }

    return number;
}

function evidencePhotos(value) {
    if (Array.isArray(value)) return value;

    if (typeof value === "string") {
        try {
            const parsed = JSON.parse(value);
            return Array.isArray(parsed) ? parsed : [];
        } catch {
            return [];
        }
    }

    return [];
}

async function readDisputesSnapshot(orderId) {
    const disputes = await Dispute.findAll({
        where: {
            orderId,
            orderType: "regular",
        },
        order: [
            ["createdAt", "ASC"],
            ["id", "ASC"],
        ],
    });

    return disputes.map((dispute) => ({
        id: Number(dispute.id),
        openedById: Number(dispute.openedById),
        openedByRole: dispute.openedByRole,
        createdAt: dispute.createdAt,
        reasonCode: dispute.reasonCode,
        reason: dispute.reason,
        description: dispute.description || null,
        status: dispute.status,
        resolution: dispute.resolution || null,
        resolvedAt: dispute.resolvedAt || null,
        evidence: evidencePhotos(dispute.evidencePhotos)
            .map((photo) => ({
                id: photo.id || null,
                sha256: photo.sha256 || null,
                uploadedById: photo.uploadedById || null,
            })),
    }));
}

function evidenceTimestamp(value) {
    if (value == null || value === "") {
        return NaN;
    }

    return new Date(value).getTime();
}

function validateRegularAddendum(
    order,
    assignment,
    change,
    contract,
    previousPrice
) {
    const snapshot = contract.metadata?.snapshot || {};

    const before = validPrice(change.basePriceKopecks);
    const after = validPrice(change.proposedPriceKopecks);

    const appliedAt = evidenceTimestamp(change.appliedAt);
    const finalizedAt = evidenceTimestamp(contract.finalizedAt);
    const signedAt = evidenceTimestamp(assignment.fullySignedAt);

    if (
        contract.type !== "regular_addendum" ||
        contract.status !== "agreed" ||
        contract.supersededAt ||
        contract.parentContractId != null ||
        !/^[a-f0-9]{64}$/i.test(
            String(contract.documentHash || "")
        ) ||
        Number(contract.orderId) !== Number(order.id) ||
        Number(snapshot.orderId) !== Number(order.id) ||
        String(snapshot.changeId) !== String(change.id) ||
        snapshot.electronic !== false ||
        snapshot.parentId != null ||
        snapshot.parentHash != null ||
        Number(snapshot.creatorId) !== Number(order.creatorId) ||
        Number(snapshot.executorId) !== Number(order.executorId) ||
        Number(snapshot.basePriceKopecks) !== before ||
        Number(snapshot.proposedPriceKopecks) !== after ||
        String(snapshot.additionalWork) !==
            String(change.additionalWork) ||
        !Number.isFinite(appliedAt) ||
        !Number.isFinite(finalizedAt) ||
        !Number.isFinite(signedAt) ||
        finalizedAt > appliedAt ||
        appliedAt > signedAt ||
        (
            previousPrice !== null &&
            previousPrice !== before
        )
    ) {
        throw new Error(
            `Некорректное обычное соглашение №${change.id}`
        );
    }

    return after;
}

async function buildAgreedPriceEvidence(
    order,
    assignment,
    transaction = null
) {
    const initialPrice = validPrice(
        assignment.metadata?.snapshot?.terms?.priceKopecks
    );

    const finalPrice = validPrice(
        order.finalPriceKopecks
    );

    const changes = await OrderChangeRequest.findAll({
        where: {
            orderId: order.id,
            status: "applied",
        },
        order: [
            ["appliedAt", "ASC"],
            ["id", "ASC"],
        ],
        transaction,
    });

    const addenda = [];

    let calculatedPrice = initialPrice;
    let regularPrice = null;
    let electronicHistoryStarted = false;

    const seenContractIds = new Set();

    for (const change of changes) {
        const contract = change.agreementContractId
            ? await Contract.findByPk(
                change.agreementContractId,
                { transaction }
            )
            : null;

        if (
            !contract ||
            seenContractIds.has(String(contract.id))
        ) {
            throw new Error(
                `Отсутствующее или повторное соглашение №${change.id}`
            );
        }

        seenContractIds.add(String(contract.id));

        if (contract.type === "regular_addendum") {
            if (electronicHistoryStarted) {
                throw new Error(
                    "Обычное соглашение после электронного"
                );
            }

            regularPrice = validateRegularAddendum(
                order,
                assignment,
                change,
                contract,
                regularPrice
            );

            continue;
        }

        if (!electronicHistoryStarted) {
            if (
                regularPrice !== null &&
                regularPrice !== initialPrice
            ) {
                throw new Error(
                    "Обычные соглашения не совпадают " +
                    "с начальной стоимостью электронного договора"
                );
            }

            electronicHistoryStarted = true;
        }

        if (
            contract.type !== "verified_addendum" ||
            contract.status !== "fully_signed" ||
            !contract.fullySignedAt ||
            !contract.documentHash ||
            contract.supersededAt ||
            Number(contract.orderId) !== Number(order.id) ||
            String(contract.parentContractId) !==
            String(assignment.id)
        ) {
            throw new Error(
                `Не найдено подписанное соглашение для изменения №${change.id}`
            );
        }

        const snapshot = contract.metadata?.snapshot || {};

        const before = validPrice(change.basePriceKopecks);
        const after = validPrice(change.proposedPriceKopecks);

        if (
            before !== calculatedPrice ||
            String(snapshot.changeId) !== String(change.id) ||
            String(snapshot.parentHash) !==
            String(assignment.documentHash) ||
            Number(snapshot.basePriceKopecks) !== before ||
            Number(snapshot.proposedPriceKopecks) !== after ||
            String(snapshot.additionalWork) !==
            String(change.additionalWork)
        ) {
            throw new Error(
                `Несоответствие истории стоимости: изменение №${change.id}`
            );
        }

        addenda.push({
            changeId: String(change.id),
            contractId: String(contract.id),
            documentNumber: contract.documentNumber,
            documentHash: contract.documentHash,
            signedAt: contract.fullySignedAt,
            appliedAt: change.appliedAt,
            additionalWork: snapshot.additionalWork,
            beforePriceKopecks: before,
            afterPriceKopecks: after,
        });

        calculatedPrice = after;
    }

    if (
        regularPrice !== null &&
        regularPrice !== initialPrice
    ) {
        throw new Error(
            "Стоимость электронного договора " +
            "не соответствует обычным соглашениям"
        );
    }

    if (calculatedPrice !== finalPrice) {
        throw new Error(
            "Итоговая цена отличается от истории подписанных соглашений"
        );
    }

    return {
        initialPrice,
        finalPrice,
        addenda,
    };
}

async function buildCompletionActEvidence(order, assignment) {
    const {
        initialPrice,
        finalPrice,
        addenda,
    } = await buildAgreedPriceEvidence(
        order,
        assignment
    );

    const hourlyAgreement =
        assertHourlyContractAgreement(
            order,
            assignment
        );

    let payablePrice = finalPrice;

    let hourlyEvidence = {};

    if (hourlyAgreement) {
        if (
            !order.hourlySettlement ||
            order.settledPriceKopecks == null
        ) {
            throw new Error(
                "Окончательный почасовой расчёт отсутствует"
            );
        }

        payablePrice =
            getOrderPayablePriceKopecks(order);

        hourlyEvidence = {
            agreedPriceKopecks:
                finalPrice,

            hourlySettlement:
                JSON.parse(
                    JSON.stringify(order.hourlySettlement)
                ),
        };
    } else {
        getOrderPayablePriceKopecks(order);
    }

    return {
        originalPriceKopecks: initialPrice,
        finalPriceKopecks: payablePrice,

        ...hourlyEvidence,

        addenda,
        disputesCapturedAt: new Date().toISOString(),
        disputes: await readDisputesSnapshot(order.id),
    };
}

module.exports = {
    buildAgreedPriceEvidence,
    buildCompletionActEvidence,
    readDisputesSnapshot,
};
