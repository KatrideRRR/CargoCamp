const test = require("node:test");
const assert = require("node:assert/strict");

const {
    buildHourlyAgreement,
} = require("../services/hourlyAgreementService");

const {
    getHourlyConsentHash,
    resolveHourlyRequestAgreement,
    resolveReservedHourlyAgreement,
} = require("../services/hourlyRequestConsentService");

const ORDER_ID = 101;

function createRequest() {
    return {
        executorId: 20,
        proposedSum: 3000,

        createdAt:
            "2026-11-29T10:00:00.000Z",

        availableAt: null,
        sourceOrderId: null,

        hourlyAgreement: buildHourlyAgreement({
            agreedPriceKopecks: 300000,

            serviceDetails: {
                pricingCalculator: "cargo_hourly",
                pricingMinimumHours: 2,
                pricingFirstHourPrice: 1500,
                pricingNextHourPrice: 1000,
                pricingConfigVersion: 1,
            },
        }),
    };
}

function resolve(request, hash, orderId = ORDER_ID) {
    return resolveHourlyRequestAgreement({
        orderId,
        request,
        acceptedHourlyTermsHash: hash,
    });
}

test("старый отклик сохраняет фиксированную стоимость", () => {
    const request = {
        executorId: 20,
        proposedSum: 3000,
    };

    assert.equal(
        getHourlyConsentHash(ORDER_ID, request),
        null
    );

    assert.equal(
        resolve(request, undefined),
        null
    );
});

test("формирует детерминированный SHA-256", () => {
    const request = createRequest();

    const hash = getHourlyConsentHash(
        ORDER_ID,
        request
    );

    assert.match(hash, /^[a-f0-9]{64}$/);

    assert.equal(
        hash,
        getHourlyConsentHash(
            ORDER_ID,
            createRequest()
        )
    );
});

test("подтверждает актуальное предложение", () => {
    const request = createRequest();

    const hash = getHourlyConsentHash(
        ORDER_ID,
        request
    );

    const agreement = resolve(
        request,
        hash
    );

    assert.deepEqual(
        agreement,
        request.hourlyAgreement
    );

    assert.equal(
        Object.isFrozen(agreement),
        true
    );
});

test("не допускает почасовой оплаты без согласия заказчика", () => {
    assert.throws(
        () => resolve(createRequest(), undefined),
        { httpStatus: 409 }
    );
});

test("отклоняет чужой хеш", () => {
    assert.throws(
        () => resolve(
            createRequest(),
            "a".repeat(64)
        ),
        { httpStatus: 409 }
    );
});

test("не переносит подтверждение на другой заказ", () => {
    const request = createRequest();

    const hash = getHourlyConsentHash(
        ORDER_ID,
        request
    );

    assert.throws(
        () => resolve(
            request,
            hash,
            ORDER_ID + 1
        ),
        { httpStatus: 409 }
    );
});

test("не переносит подтверждение на другого исполнителя", () => {
    const request = createRequest();

    const hash = getHourlyConsentHash(
        ORDER_ID,
        request
    );

    request.executorId = 21;

    assert.throws(
        () => resolve(request, hash),
        { httpStatus: 409 }
    );
});

test("отклоняет изменение суммы отклика", () => {
    const request = createRequest();

    const hash = getHourlyConsentHash(
        ORDER_ID,
        request
    );

    request.proposedSum = 3500;

    assert.throws(
        () => resolve(request, hash),
        { httpStatus: 409 }
    );
});

test("отклоняет изменение тарифа дополнительного времени", () => {
    const request = createRequest();

    const hash = getHourlyConsentHash(
        ORDER_ID,
        request
    );

    request.hourlyAgreement = {
        ...request.hourlyAgreement,
        nextHourPriceKopecks: 150000,
    };

    assert.throws(
        () => resolve(request, hash),
        { httpStatus: 409 }
    );
});

test("отклоняет изменение минимального периода", () => {
    const request = createRequest();

    const hash = getHourlyConsentHash(
        ORDER_ID,
        request
    );

    request.hourlyAgreement = {
        ...request.hourlyAgreement,
        minimumHalfHourBlocks: 6,
        minimumHours: 3,
    };

    assert.throws(
        () => resolve(request, hash),
        { httpStatus: 409 }
    );
});

test("отклоняет изменение времени готовности", () => {
    const request = createRequest();

    const hash = getHourlyConsentHash(
        ORDER_ID,
        request
    );

    request.availableAt =
        "2026-11-29T12:00:00.000Z";

    assert.throws(
        () => resolve(request, hash),
        { httpStatus: 409 }
    );
});

test("отклоняет перенос брони на другой исходный заказ", () => {
    const request = createRequest();

    request.sourceOrderId = 100;

    const hash = getHourlyConsentHash(
        ORDER_ID,
        request
    );

    request.sourceOrderId = 99;

    assert.throws(
        () => resolve(request, hash),
        { httpStatus: 409 }
    );
});

test("отклоняет повторно созданный отклик", () => {
    const request = createRequest();

    const hash = getHourlyConsentHash(
        ORDER_ID,
        request
    );

    request.createdAt =
        "2026-11-29T11:00:00.000Z";

    assert.throws(
        () => resolve(request, hash),
        { httpStatus: 409 }
    );
});

test("не принимает почасовое согласие для фиксированного заказа", () => {
    const request = createRequest();

    const hash = getHourlyConsentHash(
        ORDER_ID,
        request
    );

    delete request.hourlyAgreement;

    assert.throws(
        () => resolve(request, hash),
        { httpStatus: 409 }
    );
});

test("хеш сохраняется при сериализации JSON", () => {
    const request = createRequest();

    const saved = JSON.parse(
        JSON.stringify(request)
    );

    assert.equal(
        getHourlyConsentHash(
            ORDER_ID,
            request
        ),

        getHourlyConsentHash(
            ORDER_ID,
            saved
        )
    );
});

test("проверка согласия не изменяет отклик", () => {
    const request = createRequest();

    const before = JSON.stringify(request);

    resolve(
        request,
        getHourlyConsentHash(
            ORDER_ID,
            request
        )
    );

    assert.equal(
        JSON.stringify(request),
        before
    );
});


test("фиксированная бронь активируется без почасового соглашения", () => {
    const result = resolveReservedHourlyAgreement({
        orderId: ORDER_ID,

        request: {
            executorId: 20,
            proposedSum: 3000,
        },

        storedAgreement: null,
    });

    assert.equal(result, null);
});

test("активирует ранее согласованный почасовой тариф", () => {
    const request = createRequest();

    const saved = resolve(
        request,
        getHourlyConsentHash(ORDER_ID, request)
    );

    const result = resolveReservedHourlyAgreement({
        orderId: ORDER_ID,
        request,
        storedAgreement: saved,
    });

    assert.deepEqual(result, saved);
    assert.equal(Object.isFrozen(result), true);
});

test("не активирует почасовую бронь без соглашения", () => {
    assert.throws(
        () => resolveReservedHourlyAgreement({
            orderId: ORDER_ID,
            request: createRequest(),
            storedAgreement: null,
        }),
        { httpStatus: 409 }
    );
});

test("не активирует бронь с изменённым тарифом", () => {
    const request = createRequest();

    const saved = {
        ...request.hourlyAgreement,
    };

    request.hourlyAgreement = {
        ...request.hourlyAgreement,
        nextHourPriceKopecks: 150000,
    };

    assert.throws(
        () => resolveReservedHourlyAgreement({
            orderId: ORDER_ID,
            request,
            storedAgreement: saved,
        }),
        { httpStatus: 409 }
    );
});

test("не переводит почасовую бронь в фиксированный режим", () => {
    const request = createRequest();

    const saved = request.hourlyAgreement;

    delete request.hourlyAgreement;

    assert.throws(
        () => resolveReservedHourlyAgreement({
            orderId: ORDER_ID,
            request,
            storedAgreement: saved,
        }),
        { httpStatus: 409 }
    );
});

test("отклоняет подмену минимальной стоимости бронирования", () => {
    const request = createRequest();

    const saved = request.hourlyAgreement;

    request.proposedSum = 3500;

    request.hourlyAgreement = {
        ...request.hourlyAgreement,
        agreedMinimumPriceKopecks: 350000,
    };

    assert.throws(
        () => resolveReservedHourlyAgreement({
            orderId: ORDER_ID,
            request,
            storedAgreement: saved,
        }),
        { httpStatus: 409 }
    );
});
