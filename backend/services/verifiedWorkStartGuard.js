const {
    assertHourlyContractAgreement,
} = require("./hourlyContractEvidenceService");

function getVerifiedWorkStartBlockReason(
    assignment,
    order = null
) {
    if (
        order?.hourlyAgreement != null ||
        assignment?.metadata?.snapshot?.terms?.hourlyAgreement != null
    ) {
        try {
            assertHourlyContractAgreement(
                order,
                assignment
            );
        } catch (error) {
            return error.message;
        }
    }

    // Если подтверждённого договора нет,
    // действует обычный порядок выполнения заказа.
    if (!assignment) {
        return null;
    }

    if (
        assignment.type !== "verified_assignment" ||
        assignment.status !== "fully_signed" ||
        !assignment.fullySignedAt ||
        assignment.supersededAt ||
        !/^[a-f0-9]{64}$/i.test(
            String(assignment.documentHash || "")
        )
    ) {
        return (
            "Перед началом работы заказчик и исполнитель " +
            "должны подписать договор-задание."
        );
    }

    return null;
}

module.exports = {
    getVerifiedWorkStartBlockReason,
};