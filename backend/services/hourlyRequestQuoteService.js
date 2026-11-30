const crypto = require("node:crypto");

const {
    buildHourlyAgreement,
} = require("./hourlyAgreementService");

function fail(status, message) {
    return Object.assign(
        new Error(message),
        { httpStatus: status }
    );
}

function positiveId(value) {
    const id = Number(value);

    if (
        !Number.isSafeInteger(id) ||
        id <= 0
    ) {
        throw fail(
            400,
            "Некорректный идентификатор"
        );
    }

    return id;
}

function buildHourlyRequestQuote({
    order,
    executorId,
    proposedSum,
}) {
    if (!order) {
        throw fail(404, "Заказ не найден");
    }

    const orderId = positiveId(order.id);
    const workerId = positiveId(executorId);

    if (
        Number(order.creatorId) === workerId
    ) {
        throw fail(
            403,
            "Нельзя откликаться на собственный заказ"
        );
    }

    if (
        order.status !== "pending" ||
        order.executorId ||
        order.creatorHidden ||
        order.adminDeleted
    ) {
        throw fail(
            409,
            "Заказ больше не принимает отклики"
        );
    }

    if (order.paymentType !== "cash") {
        throw fail(
            409,
            "Почасовая оплата доступна только для прямых расчётов"
        );
    }

    const rawPrice = Number(
        String(proposedSum ?? "")
            .replace(",", ".")
            .trim()
    );

    if (
        !Number.isFinite(rawPrice) ||
        rawPrice <= 0 ||
        rawPrice > 300000
    ) {
        throw fail(
            400,
            "Предложите стоимость от 1 до 300 000 ₽"
        );
    }

    const price = Math.round(rawPrice);

    if (price < 1) {
        throw fail(
            400,
            "Минимальное предложение — 1 ₽"
        );
    }

    let agreement;

    try {
        agreement = buildHourlyAgreement({
            serviceDetails: order.serviceDetails,
            agreedPriceKopecks: price * 100,
        });
    } catch (error) {
        throw fail(409, error.message);
    }

    if (!agreement) {
        throw fail(
            409,
            "Для заказа не предусмотрена почасовая оплата"
        );
    }

    const payload = {
        schemaVersion: 1,

        purpose: "hourly_request_quote",

        orderId,

        executorId: workerId,

        creatorId:
            positiveId(order.creatorId),

        paymentType:
            order.paymentType,

        proposedSum: price,

        agreement,
    };

    const quoteHash = crypto
        .createHash("sha256")
        .update(
            JSON.stringify(payload),
            "utf8"
        )
        .digest("hex");

    return Object.freeze({
        ...payload,
        quoteHash,
    });
}

function assertHourlyRequestQuote({
    order,
    executorId,
    proposedSum,
    acceptedQuoteHash,
}) {
    const quote = buildHourlyRequestQuote({
        order,
        executorId,
        proposedSum,
    });

    if (
        typeof acceptedQuoteHash !== "string" ||
        acceptedQuoteHash !== quote.quoteHash
    ) {
        throw fail(
            409,
            "Почасовые условия изменились. " +
            "Проверьте и подтвердите актуальный тариф."
        );
    }

    return quote;
}

module.exports = {
    buildHourlyRequestQuote,
    assertHourlyRequestQuote,
};
