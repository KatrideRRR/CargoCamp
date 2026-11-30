const crypto = require("node:crypto");

const {
    validateHourlyAgreement,
} = require("./hourlySettlementService");

function fail(message) {
    return Object.assign(
        new Error(message),
        { httpStatus: 409 }
    );
}

function positiveId(value, name) {
    const number = Number(value);

    if (
        !Number.isSafeInteger(number) ||
        number <= 0
    ) {
        throw fail(
            `Некорректный идентификатор: ${name}`
        );
    }

    return number;
}

function buildConsentPayload(orderId, request) {
    if (!request?.hourlyAgreement) {
        return null;
    }

    const agreement = validateHourlyAgreement(
        request.hourlyAgreement
    );

    const proposedSum = Number(
        request.proposedSum
    );

    if (
        !Number.isSafeInteger(proposedSum) ||
        proposedSum < 1 ||
        proposedSum > 300000 ||
        proposedSum * 100 !==
            agreement.agreedMinimumPriceKopecks
    ) {
        throw fail(
            "Стоимость отклика не совпадает с тарифным соглашением"
        );
    }

    return {
        schemaVersion: 1,

        orderId:
            positiveId(orderId, "заказ"),

        executorId:
            positiveId(
                request.executorId,
                "исполнитель"
            ),

        requestCreatedAt:
            request.createdAt || null,

        availableAt:
            request.availableAt || null,

        sourceOrderId:
            request.sourceOrderId == null
                ? null
                : positiveId(
                    request.sourceOrderId,
                    "предыдущий заказ"
                ),

        agreement: {
            schemaVersion:
                agreement.schemaVersion,

            mode:
                agreement.mode,

            calculator:
                agreement.calculator,

            roundingMinutes:
                agreement.roundingMinutes,

            minimumHalfHourBlocks:
                agreement.minimumHalfHourBlocks,

            minimumHours:
                agreement.minimumHours,

            agreedMinimumPriceKopecks:
                agreement.agreedMinimumPriceKopecks,

            firstHourPriceKopecks:
                agreement.firstHourPriceKopecks,

            nextHourPriceKopecks:
                agreement.nextHourPriceKopecks,

            recommendedFirstHourPriceKopecks:
                agreement.recommendedFirstHourPriceKopecks,

            recommendedNextHourPriceKopecks:
                agreement.recommendedNextHourPriceKopecks,

            priceConfigVersion:
                agreement.priceConfigVersion ?? null,
        },
    };
}

function getHourlyConsentHash(orderId, request) {
    const payload = buildConsentPayload(
        orderId,
        request
    );

    if (!payload) {
        return null;
    }

    return crypto
        .createHash("sha256")
        .update(
            JSON.stringify(payload),
            "utf8"
        )
        .digest("hex");
}

function resolveHourlyRequestAgreement({
    orderId,
    request,
    acceptedHourlyTermsHash,
}) {
    const expectedHash =
        getHourlyConsentHash(
            orderId,
            request
        );

    if (!expectedHash) {
        if (acceptedHourlyTermsHash != null) {
            throw fail(
                "Условия отклика изменились. Обновите заказ."
            );
        }

        return null;
    }

    if (
        typeof acceptedHourlyTermsHash !== "string" ||
        acceptedHourlyTermsHash !== expectedHash
    ) {
        throw fail(
            "Подтвердите актуальные условия почасовой оплаты"
        );
    }

    return Object.freeze({
        ...request.hourlyAgreement,
    });
}

function resolveReservedHourlyAgreement({
    orderId,
    request,
    storedAgreement,
}) {
    const requestedHash =
        getHourlyConsentHash(orderId, request);

    if (!requestedHash && storedAgreement == null) {
        return null;
    }

    if (!requestedHash || storedAgreement == null) {
        throw fail(
            "Условия почасового бронирования не совпадают"
        );
    }

    const storedHash = getHourlyConsentHash(
        orderId,
        {
            ...request,
            hourlyAgreement: storedAgreement,
        }
    );

    if (requestedHash !== storedHash) {
        throw fail(
            "Почасовой тариф изменился после бронирования"
        );
    }

    return Object.freeze({
        ...storedAgreement,
    });
}

module.exports = {
    buildConsentPayload,
    getHourlyConsentHash,
    resolveHourlyRequestAgreement,
    resolveReservedHourlyAgreement,
};
