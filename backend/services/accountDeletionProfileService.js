"use strict";

const crypto = require("node:crypto");
const bcrypt = require("bcrypt");

const {
    sequelize,
    User,
    AuthSession,
    PushToken,
    ExpressSavedAddress,
} = require("../models");

async function anonymizeAccountProfile({
    userId,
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

    const randomPassword = await bcrypt.hash(
        crypto.randomBytes(32).toString("hex"),
        10
    );

    await ExpressSavedAddress.destroy({
        where: { userId },
        transaction,
    });

    await PushToken.destroy({
        where: { userId },
        transaction,
    });

    await AuthSession.update({
        revokedAt: new Date(),
    }, {
        where: {
            userId,
            revokedAt: null,
        },
        transaction,
    });

    await sequelize.query(`
        DELETE FROM payment_notification_preferences
        WHERE user_id = :userId
    `, {
        replacements: { userId },
        transaction,
    });

    await user.update({
        username: "Удалённый пользователь",
        phone: null,
        password: randomPassword,

        avatar: null,
        documentPhotos: [],

        locationAddress: null,
        locationLat: null,
        locationLng: null,
        locationSource: null,
        locationUpdatedAt: null,

        preferredCategoryIds: [],

        vehicleBrand: null,
        vehicleModel: null,
        vehicleColor: null,
        vehiclePlate: null,
        vehicleYear: null,
        vehiclePhoto: null,
        vehicleVerificationStatus: "none",
        vehicleVerificationNote: null,

        subscription_type: "standard",
        subscription_expires_at: null,

        autoCommissionProvider: "none",
        role: "banned",
    }, {
        transaction,
    });

    return {
        userId: user.id,
        profileAnonymized: true,
    };
}

module.exports = {
    anonymizeAccountProfile,
};
