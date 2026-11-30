"use strict";

const {
    getCurrentVerifiedIdentity,
} = require("./identityStatusService");

function fail(message) {
    return Object.assign(
        new Error(message),
        {
            httpStatus: 409,
            code: "HOURLY_IDENTITY_REQUIRED",
        }
    );
}

async function assertHourlyPartiesVerified({
    order,
    executorId,
    transaction,
}) {
    const creatorId =
        Number(order?.creatorId);

    const workerId =
        Number(executorId);

    if (
        !Number.isSafeInteger(creatorId) ||
        creatorId <= 0 ||
        !Number.isSafeInteger(workerId) ||
        workerId <= 0 ||
        creatorId === workerId
    ) {
        throw fail(
            "Некорректные участники почасового заказа"
        );
    }

    if (!transaction) {
        throw new Error(
            "Проверка почасового соглашения требует транзакцию"
        );
    }

    // Единый момент проверки для обеих сторон.
    const now = new Date();

    const creatorIdentity =
        await getCurrentVerifiedIdentity(
            creatorId,
            {
                transaction,
                now,
            }
        );

    if (!creatorIdentity) {
        throw fail(
            "Заказчику необходимо подтвердить личность"
        );
    }

    const executorIdentity =
        await getCurrentVerifiedIdentity(
            workerId,
            {
                transaction,
                now,
            }
        );

    if (!executorIdentity) {
        throw fail(
            "Исполнителю необходимо подтвердить личность"
        );
    }

    return true;
}

module.exports = {
    assertHourlyPartiesVerified,
};
