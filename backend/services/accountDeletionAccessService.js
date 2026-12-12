"use strict";

const {
    sequelize,
    User,
    AuthSession,
    PushToken,
    ActionLog,
} = require("../models");

/*
 * Внутренний этап удаления аккаунта.
 *
 * Вызывается внутри транзакции после проверки
 * заказов, платежей и других обязательств.
 *
 * Сам по себе не означает завершение удаления.
 */
async function terminateAccountAccess({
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

    if (!user || user.role === "admin") {
        throw new Error("Account deletion unavailable");
    }

    if (user.accountDeletionState === "deleted") {
        return {
            changed: false,
            state: "deleted",
        };
    }

    const changed =
        user.accountDeletionState !== "deleting";

    const now = new Date();

    await user.update({
        accountDeletionState: "deleting",
        autoCommissionProvider: "none",
    }, {
        transaction,
    });

    await AuthSession.update({
        revokedAt: now,
    }, {
        where: {
            userId,
            revokedAt: null,
        },
        transaction,
    });

    await PushToken.update({
        isActive: false,
    }, {
        where: {
            userId,
            isActive: true,
        },
        transaction,
    });

    if (changed) {
        await ActionLog.create({
            actorUserId: adminId,
            actorRole: "admin",
            actionType: "account_deletion_access_terminated",
            entityType: "user",
            entityId: userId,
            severity: "security",
            success: true,
            meta: {
                requestId: String(requestId),
                nextState: "deleting",
            },
        }, {
            transaction,
        });
    }

    return {
        changed,
        state: "deleting",
    };
}

/*
 * Отключение WebSocket после успешного commit.
 * Комнаты формируются сервером в socket.js.
 */
function disconnectAccountSockets(io, userId) {
    if (!io || !userId) return;

    io.in(`user_${String(userId)}`)
        .disconnectSockets(true);
}

module.exports = {
    terminateAccountAccess,
    disconnectAccountSockets,
};
