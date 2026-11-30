"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    loadIsolatedService,
} = require("./helpers/loadIsolatedService");

function createHarness({
    verifiedUsers = [10, 20],
    databaseError = null,
} = {}) {
    const calls = [];

    const transaction = {
        id: "test-transaction",
    };

    const service = loadIsolatedService(
        "hourlyIdentityGuard.js",

        {
            "./identityStatusService": {
                async getCurrentVerifiedIdentity(
                    userId,
                    options
                ) {
                    calls.push({
                        userId,
                        ...options,
                    });

                    if (databaseError) {
                        throw databaseError;
                    }

                    return verifiedUsers.includes(
                        userId
                    )
                        ? { userId }
                        : null;
                },
            },
        }
    );

    const check = (overrides = {}) =>
        service.assertHourlyPartiesVerified({
            order: {
                id: 101,
                creatorId: 10,
            },

            executorId: 20,

            transaction,

            ...overrides,
        });

    return {
        check,
        calls,
        transaction,
    };
}

test("разрешает почасовой заказ при верификации обеих сторон", async () => {
    const h = createHarness();

    assert.equal(
        await h.check(),
        true
    );

    assert.deepEqual(
        h.calls.map(
            call => call.userId
        ),

        [10, 20]
    );
});

test("использует одну транзакцию для обеих проверок", async () => {
    const h = createHarness();

    await h.check();

    for (const call of h.calls) {
        assert.equal(
            call.transaction,
            h.transaction
        );
    }
});

test("использует единый момент проверки личности", async () => {
    const h = createHarness();

    await h.check();

    assert.ok(
        h.calls[0].now instanceof Date
    );

    assert.equal(
        h.calls[0].now,
        h.calls[1].now
    );
});

test("отклоняет отсутствие верификации заказчика", async () => {
    const h = createHarness({
        verifiedUsers: [20],
    });

    await assert.rejects(
        h.check(),

        {
            httpStatus: 409,

            code:
                "HOURLY_IDENTITY_REQUIRED",

            message:
                /Заказчику необходимо подтвердить личность/,
        }
    );
});

test("отклоняет отсутствие верификации исполнителя", async () => {
    const h = createHarness({
        verifiedUsers: [10],
    });

    await assert.rejects(
        h.check(),

        {
            httpStatus: 409,

            code:
                "HOURLY_IDENTITY_REQUIRED",

            message:
                /Исполнителю необходимо подтвердить личность/,
        }
    );
});

test("отклоняет заказ без верификации обеих сторон", async () => {
    const h = createHarness({
        verifiedUsers: [],
    });

    await assert.rejects(
        h.check(),

        { httpStatus: 409 }
    );
});

test("не разрешает отклик на собственный заказ", async () => {
    const h = createHarness();

    await assert.rejects(
        h.check({
            executorId: 10,
        }),

        { httpStatus: 409 }
    );

    assert.equal(h.calls.length, 0);
});

test("не принимает отсутствующий заказ", async () => {
    const h = createHarness();

    await assert.rejects(
        h.check({
            order: null,
        }),

        { httpStatus: 409 }
    );
});

test("не принимает некорректного исполнителя", async () => {
    const h = createHarness();

    await assert.rejects(
        h.check({
            executorId: -1,
        }),

        { httpStatus: 409 }
    );
});

test("требует серверную транзакцию", async () => {
    const h = createHarness();

    await assert.rejects(
        h.check({
            transaction: null,
        }),

        /требует транзакцию/
    );
});

test("не скрывает неожиданные ошибки базы данных", async () => {
    const databaseError =
        new Error("Database unavailable");

    const h = createHarness({
        databaseError,
    });

    await assert.rejects(
        h.check(),

        error =>
            error === databaseError
    );
});
