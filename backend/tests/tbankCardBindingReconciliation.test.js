"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

function fixture(t) {
    const state = {
        attempt: {
            payment_id: "payment-101",
            request_key: "request-101",
            user_id: 7,
            binding_generation: 2,
            confirmed: 0,
            created_at: new Date("2026-01-01"),
        },

        generation: 2,

        bank: {
            Success: true,
            Status: "COMPLETED",
            RequestKey: "request-101",
            PaymentId: "payment-101",
            CustomerKey: "cargocamp_7",
            CardId: "card-101",
            RebillId: "rebill-101",
        },

        cards: [{
            CardId: "card-101",
            RebillId: "rebill-101",
            Status: "A",
            Pan: "220000******1234",
        }],

        calls: [],
        savedCards: [],
        writes: [],
    };

    const transaction = {
        LOCK: { UPDATE: "UPDATE" },
    };

    const user = {
        id: 7,
        tbankCardBoundAt: null,

        async update(values) {
            assert.fail("Unexpected direct user update");
        },
    };

    const sequelize = {
        async transaction(callback) {
            return callback(transaction);
        },

        async query(sql, options) {
            if (sql.includes("JOIN users")) {
                assert.equal(
                    options.replacements.userId,
                    7
                );

                if (
                    !state.attempt ||
                    state.attempt.confirmed ||
                    !state.attempt.request_key ||
                    state.attempt.binding_generation !==
                        state.generation
                ) {
                    return [];
                }

                return [{ ...state.attempt }];
            }

            if (
                sql.includes("SELECT user_id") &&
                sql.includes("tbank_card_bind_attempts")
            ) {
                return state.attempt
                    ? [{ user_id: state.attempt.user_id }]
                    : [];
            }

            if (sql.includes("FOR UPDATE")) {
                return state.attempt
                    ? [{ ...state.attempt }]
                    : [];
            }

            if (sql.includes("UPDATE tbank_card_bind_attempts")) {
                state.writes.push(
                    options.replacements
                );

                state.attempt.confirmed = 1;

                return [];
            }

            assert.fail("Unexpected SQL: " + sql);
        },
    };

    const stubs = {

        "./tbankSavedCardService": {
            normalizeCardMask(value) {
                const lastFour = String(value || "")
                    .match(/([0-9]{4})$/)?.[1];

                return lastFour
                    ? `•••• ${lastFour}`
                    : null;
            },

            async saveConfirmedCard(values) {
                state.savedCards.push(values);

                return values.cardMask;
            },
        },

        "./tbankBindingGenerationService": {
            async isCurrentBindingGeneration({
                generation,
            }) {
                return generation === state.generation;
            },
        },

        "../models": {
            sequelize,

            User: {
                async findByPk(id) {
                    assert.equal(id, 7);
                    return user;
                },
            },
        },

        "../config/tbankClient": {
            async requestTBank(method, params) {
                state.calls.push(method);

                if (method === "GetAddCardState") {
                    assert.equal(
                        params.RequestKey,
                        "request-101"
                    );

                    return state.bank;
                }

                if (method === "GetCardList") {
                    assert.equal(
                        params.CustomerKey,
                        "cargocamp_7"
                    );

                    return state.cards;
                }

                assert.fail(
                    "Unexpected bank method: " + method
                );
            },
        },
    };

    const servicePath = require.resolve(
        "../services/tbankCardBindingService"
    );

    const originalLoad = Module._load;

    delete require.cache[servicePath];

    let service;

    try {
        Module._load = function (
            request,
            parent,
            isMain
        ) {
            if (
                parent?.filename === servicePath &&
                Object.hasOwn(stubs, request)
            ) {
                return stubs[request];
            }

            return originalLoad.call(
                this,
                request,
                parent,
                isMain
            );
        };

        service = require(servicePath);
    } finally {
        Module._load = originalLoad;
    }

    t.after(() => {
        delete require.cache[servicePath];
    });

    return {
        state,
        user,
        reconcile: () =>
            service.reconcileTBankCardBinding(7),
    };
}

test("Восстанавливает подтвержденную привязку без webhook", async t => {
    const { state, reconcile } = fixture(t);

    const result = await reconcile();

    assert.equal(result.status, "reconciled");

    assert.deepEqual(state.calls, [
        "GetAddCardState",
        "GetCardList",
    ]);

    assert.equal(state.savedCards.length, 1);
    assert.equal(state.writes.length, 1);

    assert.equal(
        state.savedCards[0].cardId,
        "card-101"
    );

    assert.equal(
        state.savedCards[0].rebillId,
        "rebill-101"
    );

    assert.equal(
        state.savedCards[0].cardMask,
        "•••• 1234"
    );
});

test("Не обращается в банк без активной попытки", async t => {
    const { state, reconcile } = fixture(t);

    state.attempt = null;

    assert.equal(
        (await reconcile()).status,
        "no_pending_binding"
    );

    assert.equal(state.calls.length, 0);
    assert.equal(state.savedCards.length, 0);
});

test("Не восстанавливает старую попытку без RequestKey", async t => {
    const { state, reconcile } = fixture(t);

    state.attempt.request_key = null;

    assert.equal(
        (await reconcile()).status,
        "no_pending_binding"
    );

    assert.equal(state.calls.length, 0);
    assert.equal(state.savedCards.length, 0);
});

test("Не восстанавливает устаревшее поколение", async t => {
    const { state, reconcile } = fixture(t);

    state.generation = 3;

    assert.equal(
        (await reconcile()).status,
        "no_pending_binding"
    );

    assert.equal(state.savedCards.length, 0);
});

test("Повторная сверка не сохраняет карту второй раз", async t => {
    const { state, reconcile } = fixture(t);

    await reconcile();
    await reconcile();

    assert.equal(state.savedCards.length, 1);
    assert.equal(state.writes.length, 1);
});

for (const status of ["NEW", "REJECTED"]) {
    test(`Не сохраняет карту при статусе ${status}`, async t => {
        const { state, reconcile } = fixture(t);

        state.bank.Status = status;

        await reconcile();

        assert.equal(state.savedCards.length, 0);
        assert.equal(state.writes.length, 0);
    });
}

for (const field of [
    "RequestKey",
    "CustomerKey",
    "PaymentId",
    "RebillId",
]) {
    test(`Отклоняет несовпадающий ${field}`, async t => {
        const { state, reconcile } = fixture(t);

        state.bank[field] = "incorrect";

        await assert.rejects(reconcile());

        assert.equal(state.savedCards.length, 0);
        assert.equal(state.writes.length, 0);
    });
}

test("Не сохраняет другую карту из списка банка", async t => {
    const { state, reconcile } = fixture(t);

    state.cards[0].CardId = "another-card";

    await reconcile();

    assert.equal(state.savedCards.length, 0);
});

test("Не сохраняет неактивную карту", async t => {
    const { state, reconcile } = fixture(t);

    state.cards[0].Status = "D";

    await reconcile();

    assert.equal(state.savedCards.length, 0);
});

test("Не сохраняет карту без RebillId", async t => {
    const { state, reconcile } = fixture(t);

    delete state.cards[0].RebillId;

    await reconcile();

    assert.equal(state.savedCards.length, 0);
});

test("Не сохраняет карту без CardId операции", async t => {
    const { state, reconcile } = fixture(t);

    delete state.bank.CardId;

    await assert.rejects(reconcile());

    assert.equal(state.savedCards.length, 0);
});

test("Не восстанавливает карту при отвязке во время сверки", async t => {
    const { state, reconcile } = fixture(t);

    const cards = state.cards;

    Object.defineProperty(state, "cards", {
        get() {
            state.generation = 3;
            return cards;
        },
    });

    await reconcile();

    assert.equal(state.savedCards.length, 0);
    assert.equal(state.writes.length, 0);
});

test("Сохраняет новую карту отдельно от предыдущей", async t => {
    const { state, user, reconcile } = fixture(t);

    user.tbankCardBoundAt =
        new Date("2026-02-01");

    user.tbankCardId = "previous-card";
    user.tbankRebillId = "previous-token";
    user.autoCommissionProvider = "tbank";

    await reconcile();

    assert.equal(state.savedCards.length, 1);

    assert.equal(
        state.savedCards[0].cardId,
        "card-101"
    );

    assert.equal(
        user.tbankCardId,
        "previous-card"
    );
});
