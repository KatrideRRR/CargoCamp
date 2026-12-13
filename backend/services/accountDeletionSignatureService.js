"use strict";

const {
    User,
    PepEnrollment,
    ActionLog,
} = require("../models");

async function revokeAccountSignature({
    userId,
    adminId,
    requestId,
    transaction,
}) {
    if (!transaction) {
        throw new Error("Transaction required");
    }

    const user = await User.findByPk(userId, {
        transaction,
        lock: transaction.LOCK.UPDATE,
    });

    if (
        !user ||
        user.role === "admin" ||
        user.accountDeletionState !== "deleting"
    ) {
        throw new Error(
            "Account is not undergoing deletion"
        );
    }

    const enrollment = await PepEnrollment.findOne({
        where: { userId },
        transaction,
        lock: transaction.LOCK.UPDATE,
    });

    if (!enrollment || enrollment.revokedAt) {
        return {
            revoked: false,
            alreadyInactive: true,
        };
    }

    const reason = "Удаление аккаунта пользователя";

    enrollment.revokedAt = new Date();
    enrollment.revokedBy = adminId;
    enrollment.revokeReason = reason;

    await enrollment.save({ transaction });

    await ActionLog.create({
        actorUserId: adminId,
        actorRole: "admin",
        actionType: "pep_enrollment_revoked",
        entityType: "user",
        entityId: userId,
        severity: "security",
        success: true,
        meta: {
            requestId: String(requestId),
            enrollmentId: String(enrollment.id),
            reason,
        },
    }, {
        transaction,
    });

    return {
        revoked: true,
        alreadyInactive: false,
    };
}

module.exports = {
    revokeAccountSignature,
};
