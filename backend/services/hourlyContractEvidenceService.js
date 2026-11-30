const {
    validateHourlyAgreement,
} = require("./hourlySettlementService");

function canonicalAgreement(value) {
    const terms = validateHourlyAgreement(value);

    return JSON.stringify([
        terms.schemaVersion,
        terms.mode,
        terms.calculator,
        terms.roundingMinutes,
        terms.minimumHalfHourBlocks,
        terms.minimumHours,
        terms.agreedMinimumPriceKopecks,
        terms.firstHourPriceKopecks,
        terms.nextHourPriceKopecks,
        terms.recommendedFirstHourPriceKopecks,
        terms.recommendedNextHourPriceKopecks,
        terms.priceConfigVersion ?? null,
    ]);
}

function assertHourlyContractAgreement(
    order,
    assignment
) {
    const saved = order.hourlyAgreement;

    const terms =
        assignment?.metadata?.snapshot?.terms;

    const documented =
        terms?.hourlyAgreement;

    if (saved == null && documented == null) {
        return null;
    }

    if (
        !saved ||
        !documented ||
        !assignment ||
        assignment.type !== "verified_assignment" ||
        assignment.status !== "fully_signed" ||
        !assignment.fullySignedAt ||
        !/^[a-f0-9]{64}$/i.test(
            String(assignment.documentHash || "")
        ) ||
        assignment.supersededAt ||
        Number(assignment.orderId) !== Number(order.id) ||
        Number(terms.orderId) !== Number(order.id) ||
        Number(assignment.metadata.snapshot.customer?.userId) !==
            Number(order.creatorId) ||
        Number(assignment.metadata.snapshot.executor?.userId) !==
            Number(order.executorId)
    ) {
        throw new Error(
            "Не найдено действующее подписанное " +
            "почасовое соглашение"
        );
    }

    if (
        canonicalAgreement(saved) !==
        canonicalAgreement(documented)
    ) {
        throw new Error(
            "Почасовой тариф не совпадает " +
            "с подписанным договором"
        );
    }

    if (
        Number(terms.priceKopecks) !==
            saved.agreedMinimumPriceKopecks ||
        terms.paymentType !== "cash" ||
        order.paymentType !== "cash"
    ) {
        throw new Error(
            "Несоответствие условий оплаты договора"
        );
    }

    return saved;
}

module.exports = {
    assertHourlyContractAgreement,
};
