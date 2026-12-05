"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

function fixture(overrides = {}) {
    const state = {
        contract: {
            id: 501,
            orderId: 101,
            type: "verified_completion_confirmation",
        },

        order: {
            id: 101,
            creatorId: 10,
            executorId: 20,
            status: "completed",
        },

        fullySigned: true,
        actorId: 10,
        generationError: null,

        generated: [],
        notifications: [],
        socketEvents: [],
        errors: [],

        ...overrides,
    };

    const filename = path.resolve(
        __dirname,
        "../routes/contractSigning.js"
    );

    const source = fs.readFileSync(
        filename,
        "utf8"
    );

    const start = source.indexOf(
        "async function afterCompletionConfirmation("
    );

    const end = source.indexOf(
        "const router = express.Router();",
        start
    );

    assert.ok(start >= 0);
    assert.ok(end > start);

    const functionSource = source.slice(start, end);

    const load = new Function(
        "Contract",
        "Order",
        "require",
        "notifyAddendumUser",
        "console",
        functionSource +
            "\nreturn afterCompletionConfirmation;"
    );

    const afterCompletionConfirmation = load(
        {
            async findByPk(id) {
                assert.equal(Number(id), 501);
                return state.contract;
            },
        },

        {
            async findByPk(id) {
                assert.equal(Number(id), 101);
                return state.order;
            },
        },

        name => {
            assert.equal(
                name,
                "../services/verifiedCompletionActService"
            );

            return {
                async createVerifiedCompletionActIfEligible(order) {
                    state.generated.push(order.id);

                    if (state.generationError) {
                        throw state.generationError;
                    }

                    return {
                        contract: {
                            id: 601,
                            status: "draft",
                        },
                    };
                },
            };
        },

        async notification => {
            state.notifications.push(notification);
        },

        {
            error(...args) {
                state.errors.push(args);
            },
        }
    );

    async function run() {
        await afterCompletionConfirmation(
            {
                params: {
                    contractId: "501",
                },

                user: {
                    id: state.actorId,
                },

                app: {
                    locals: {
                        io: {
                            to(room) {
                                return {
                                    emit(event, payload) {
                                        state.socketEvents.push({
                                            room,
                                            event,
                                            payload,
                                        });
                                    },
                                };
                            },
                        },
                    },
                },
            },

            {
                fullySigned: state.fullySigned,
            }
        );
    }

    return { state, run };
}

test("После окончательного подтверждения формируется акт", async () => {
    const { state, run } = fixture();

    await run();

    assert.deepEqual(state.generated, [101]);

    assert.equal(
        state.notifications[0].type,
        "review_needed"
    );

    assert.equal(state.errors.length, 0);
});

test("Первое подтверждение не создаёт итоговый акт", async () => {
    const { state, run } = fixture();

    state.order.status = "active";
    state.actorId = 20;

    await run();

    assert.equal(state.generated.length, 0);

    assert.equal(
        state.notifications[0].type,
        "order_completion_requested"
    );

    assert.equal(
        state.notifications[0].userId,
        10
    );
});

test("Неподписанное подтверждение не создаёт акт", async () => {
    const { state, run } = fixture({
        fullySigned: false,
    });

    await run();

    assert.equal(state.generated.length, 0);
    assert.equal(state.notifications.length, 0);
    assert.equal(state.socketEvents.length, 0);
});

test("Подписание обычного договора не создаёт акт", async () => {
    const { state, run } = fixture();

    state.contract.type = "verified_assignment";

    await run();

    assert.equal(state.generated.length, 0);
    assert.equal(state.notifications.length, 0);
});

test("Подписание допсоглашения не создаёт акт", async () => {
    const { state, run } = fixture();

    state.contract.type = "verified_addendum";

    await run();

    assert.equal(state.generated.length, 0);
    assert.equal(state.notifications.length, 0);
});

test("Отсутствующий документ не запускает формирование", async () => {
    const { state, run } = fixture({
        contract: null,
    });

    await run();

    assert.equal(state.generated.length, 0);
    assert.equal(state.notifications.length, 0);
});

test("Отсутствующий заказ не запускает формирование", async () => {
    const { state, run } = fixture({
        order: null,
    });

    await run();

    assert.equal(state.generated.length, 0);
    assert.equal(state.notifications.length, 0);
});

test("После завершения обновляются данные обеих сторон", async () => {
    const { state, run } = fixture();

    await run();

    assert.deepEqual(
        state.socketEvents.map(item => item.room),
        ["user_10", "user_20"]
    );

    assert.ok(
        state.socketEvents.every(
            item => item.event === "activeOrdersUpdated"
        )
    );
});

test("Исполнитель получает уведомление о завершении", async () => {
    const { state, run } = fixture();

    await run();

    assert.equal(
        state.notifications[0].userId,
        20
    );

    assert.equal(
        state.notifications[0].orderId,
        101
    );
});

test("Ошибка PDF не отменяет сохранённое завершение", async () => {
    const { state, run } = fixture({
        generationError: new Error("TEST_PDF_FAILURE"),
    });

    await run();

    assert.equal(state.order.status, "completed");
    assert.equal(state.errors.length, 1);
    assert.equal(state.socketEvents.length, 2);

    assert.equal(
        state.notifications[0].type,
        "review_needed"
    );
});

test("Оба способа подписания вызывают обработчик после транзакции", () => {
    const source = fs.readFileSync(
        path.resolve(
            __dirname,
            "../routes/contractSigning.js"
        ),
        "utf8"
    );

    const calls = source.match(
        /await afterCompletionConfirmation\(req, result\);/g
    ) || [];

    assert.equal(calls.length, 2);
});
