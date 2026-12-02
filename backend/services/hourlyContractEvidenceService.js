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
    if (!order) {
        throw new Error(
            "Заказ не найден"
        );
    }

    const saved = order.hourlyAgreement;

    const terms =
        assignment?.metadata?.snapshot?.terms;

    const documented =
        terms?.hourlyAgreement;

    if (saved == null && documented == null) {
        return null;
    }

    if (!saved) {
        throw new Error(
            "Отсутствуют согласованные почасовые условия"
        );
    }

    const agreement =
        validateHourlyAgreement(saved);

    if (order.paymentType !== "cash") {
        throw new Error(
            "Несоответствие условий оплаты договора"
        );
    }

    const creatorId = Number(order.creatorId);
    const executorId = Number(order.executorId);

    if (
        !Number.isSafeInteger(creatorId) ||
        creatorId <= 0 ||
        !Number.isSafeInteger(executorId) ||
        executorId <= 0 ||
        creatorId === executorId
    ) {
        throw new Error(
            "Некорректные участники заказа"
        );
    }

    // В обычном режиме действуют условия,
    // согласованные при назначении исполнителя.
    if (!assignment) {
        return agreement;
    }

    // Наличие электронного документа не требует
    // обязательного подписания, но его содержание
    // должно соответствовать заказу.
    if (
        !documented ||
        assignment.type !== "verified_assignment" ||
        ![
            "draft",
            "partially_signed",
            "fully_signed",
        ].includes(assignment.status) ||
        (
            assignment.status === "fully_signed" &&
            !assignment.fullySignedAt
        ) ||
        !/^[a-f0-9]{64}$/i.test(
            String(assignment.documentHash || "")
        ) ||
        assignment.supersededAt ||
        Number(assignment.orderId) !== Number(order.id) ||
        Number(terms.orderId) !== Number(order.id) ||
        Number(
            assignment.metadata.snapshot.customer?.userId
        ) !== creatorId ||
        Number(
            assignment.metadata.snapshot.executor?.userId
        ) !== executorId
    ) {
        throw new Error(
            "Не найдено действующее почасовое соглашение"
        );
    }

    if (
        canonicalAgreement(agreement) !==
        canonicalAgreement(documented)
    ) {
        throw new Error(
            "Почасовой тариф не совпадает " +
            "с условиями договора"
        );
    }

    if (
        Number(terms.priceKopecks) !==
            agreement.agreedMinimumPriceKopecks ||
        terms.paymentType !== "cash"
    ) {
        throw new Error(
            "Несоответствие условий оплаты договора"
        );
    }

    return agreement;
}

module.exports = {
    assertHourlyContractAgreement,
};
