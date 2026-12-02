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

    if (!assignment) {
        return null;
    }

    // Электронное подписание добровольное.
    // Проверяем целостность метаданных документа,
    // но не требуем подписей для начала работы.
    if (
        assignment.type !== "verified_assignment" ||
        ![
            "draft",
            "partially_signed",
            "fully_signed",
        ].includes(assignment.status) ||
        assignment.supersededAt ||
        !/^[a-f0-9]{64}$/i.test(
            String(assignment.documentHash || "")
        ) ||
        (
            assignment.status === "fully_signed" &&
            !assignment.fullySignedAt
        )
    ) {
        return "Некорректные данные договора-задания";
    }

    return null;
}

module.exports = {
    getVerifiedWorkStartBlockReason,
};
