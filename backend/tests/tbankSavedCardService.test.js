"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    loadIsolatedService,
} = require("./helpers/loadIsolatedService");

const service = loadIsolatedService(
    "tbankSavedCardService.js",
    {
        sequelize: {},
        "../models": {},
        "./paymentTokenCrypto": {},
    }
);

test("Card mask contains only the last four digits", () => {
    assert.equal(
        service.normalizeCardMask("220000******1234"),
        "•••• 1234"
    );

    assert.equal(
        service.normalizeCardMask("МИР •••• 9876"),
        "•••• 9876"
    );

    assert.equal(
        service.normalizeCardMask("1234"),
        "•••• 1234"
    );
});

test("Does not expose an incomplete card mask", () => {
    for (const value of [
        null,
        "",
        "220000******",
        "123",
        "unknown",
    ]) {
        assert.equal(
            service.normalizeCardMask(value),
            null
        );
    }
});

test("Legacy card requires both bank credentials", () => {
    assert.equal(
        service.hasLegacyCard({
            tbankCardId: "100",
            tbankRebillId: "200",
        }),
        true
    );

    assert.equal(
        service.hasLegacyCard({
            tbankCardId: "100",
        }),
        false
    );
});

test("Only active cards can be used for payment", () => {
    const card = {
        provider_card_id: "100",
        provider_rebill_id_encrypted: "encrypted",
        status: "active",
        revoked_at: null,
    };

    assert.deepEqual(
        service.getActiveCards([
            card,
            { ...card, status: "revoked" },
            { ...card, status: "invalid" },
            { ...card, revoked_at: new Date() },
            {
                ...card,
                provider_rebill_id_encrypted: null,
            },
        ]),
        [card]
    );
});

test("Public response never exposes bank credentials", () => {
    const result = service.publicCard(
        {
            id: 1,
            status: "active",
            card_mask: "•••• 1234",
            provider_card_id: "100",
            provider_rebill_id_encrypted: "secret",
        },
        {
            autoCommissionProvider: "tbank",
            tbankCardId: "100",
        }
    );

    assert.deepEqual(result, {
        id: "1",
        mask: "•••• 1234",
        selected: true,
    });
});

test("Disabling automatic payment removes selection", () => {
    const result = service.publicCard(
        {
            id: 1,
            status: "active",
            card_mask: "•••• 1234",
            provider_card_id: "100",
        },
        {
            autoCommissionProvider: "none",
            tbankCardId: "100",
        }
    );

    assert.equal(result.selected, false);
});

function createCardFixture() {
    const rows = [];
    const bankCalls = [];

    const user = {
        id: 7,
        tbankCardId: "card-1",
        tbankRebillId: "token-1",
        tbankCardMask: "•••• 1234",
        tbankCardBoundAt: new Date(),
        autoCommissionProvider: "tbank",

        async update(values) {
            Object.assign(this, values);
        },
    };

    const transaction = {
        LOCK: { UPDATE: "UPDATE" },
    };

    let nextId = 1;

    const sequelize = {
        async transaction(callback) {
            return callback(transaction);
        },

        async query(sql, options) {
            const p = options.replacements;

            if (
                sql.includes("SELECT *") &&
                sql.includes("user_payment_methods")
            ) {
                return rows.map(row => ({ ...row }));
            }

            if (
                sql.includes("INSERT INTO user_payment_methods")
            ) {
                rows.push({
                    id: nextId++,
                    user_id: p.userId,
                    provider_card_id: p.cardId,
                    provider_rebill_id_encrypted:
                        p.encrypted,
                    card_mask: p.cardMask,
                    status: "active",
                    revoked_at: null,
                    consent_at: p.consentAt,
                });

                return [];
            }

            if (
                sql.includes("UPDATE user_payment_methods")
            ) {
                const row = rows.find(item =>
                    String(item.id) === String(p.id)
                );

                assert.ok(row);
                assert.equal(row.user_id, p.userId);

                if (sql.includes("status = 'removing'")) {
                    row.status = "removing";
                } else if (sql.includes("status = 'revoked'")) {
                    row.status = "revoked";
                    row.revoked_at = new Date();
                    row.provider_rebill_id_encrypted = null;
                } else {
                    row.card_mask = p.mask;

                    if (p.encrypted) {
                        row.provider_rebill_id_encrypted =
                            p.encrypted;

                        row.status = "active";
                        row.revoked_at = null;
                        row.consent_at = p.consentAt;
                    }
                }

                return [];
            }

            if (
                sql.includes("UPDATE users") ||
                sql.includes("UPDATE tbank_card_bind_attempts")
            ) {
                return [];
            }

            assert.fail("Unexpected SQL: " + sql);
        },
    };

    const fixture = {
        rows,
        user,
        transaction,
        bankCalls,

        bankCards: [],

        removeFailure: false,
    };

    fixture.service = loadIsolatedService(
        "tbankSavedCardService.js",
        {
            sequelize: {
                QueryTypes: { SELECT: "SELECT" },
            },

            "../models": {
                sequelize,

                User: {
                    async findByPk(id) {
                        return String(id) === String(user.id)
                            ? user
                            : null;
                    },
                },
            },

            "./paymentTokenCrypto": {
                encryptPaymentToken(value) {
                    return "encrypted:" + value;
                },

                decryptPaymentToken(value) {
                    return value.replace(
                        /^encrypted:/,
                        ""
                    );
                },

                fingerprintPaymentToken(value) {
                    return value;
                },
            },

            "../config/tbankClient": {
                async requestTBank(method, params) {
                    bankCalls.push({ method, params });

                    assert.equal(
                        params.CustomerKey,
                        "cargocamp_7"
                    );

                    if (method === "GetCardList") {
                        return fixture.bankCards;
                    }

                    if (method === "RemoveCard") {
                        if (fixture.removeFailure) {
                            throw new Error(
                                "Bank unavailable"
                            );
                        }

                        fixture.bankCards =
                            fixture.bankCards.filter(card =>
                                card.CardId !== params.CardId
                            );

                        return { Success: true };
                    }

                    assert.fail("Unexpected bank method");
                },
            },
        }
    );

    fixture.addSecondCard = () =>
        fixture.service.saveConfirmedCard({
            user,
            transaction,
            cardId: "card-2",
            rebillId: "token-2",
            cardMask: "•••• 9876",
            consentAt: new Date(),
        });

    return fixture;
}

test("Adding a second card preserves selected card", async () => {
    const f = createCardFixture();

    await f.addSecondCard();

    const cards =
        await f.service.listSavedCards(7);

    assert.equal(cards.length, 2);

    assert.equal(cards[0].selected, true);
    assert.equal(cards[1].selected, false);

    assert.equal(f.user.tbankCardId, "card-1");
    assert.equal(f.user.tbankRebillId, "token-1");
});

test("Selecting another card updates payment credentials", async () => {
    const f = createCardFixture();

    await f.addSecondCard();

    const cards = await f.service.selectAutoPaymentCard({
        userId: 7,
        paymentMethodId: "2",
    });

    assert.equal(cards[0].selected, false);
    assert.equal(cards[1].selected, true);

    assert.equal(f.user.tbankCardId, "card-2");
    assert.equal(f.user.tbankRebillId, "token-2");
    assert.equal(f.user.tbankCardMask, "•••• 9876");
});

test("Disabling automatic payment preserves both cards", async () => {
    const f = createCardFixture();

    await f.addSecondCard();

    const cards = await f.service.selectAutoPaymentCard({
        userId: 7,
        paymentMethodId: null,
    });

    assert.equal(cards.length, 2);

    assert.ok(
        cards.every(card => !card.selected)
    );

    assert.equal(
        f.user.autoCommissionProvider,
        "none"
    );
});

test("Removing an unselected card preserves automatic payment", async () => {
    const f = createCardFixture();

    await f.addSecondCard();

    await f.service.removeSavedCard({
        userId: 7,
        paymentMethodId: "2",
    });

    assert.equal(f.rows[1].status, "revoked");

    assert.equal(
        f.user.autoCommissionProvider,
        "tbank"
    );

    assert.equal(f.user.tbankCardId, "card-1");

    assert.equal(
        f.bankCalls[0].params.CardId,
        "card-2"
    );
});

test("Removing selected card never selects another automatically", async () => {
    const f = createCardFixture();

    await f.addSecondCard();

    await f.service.removeSavedCard({
        userId: 7,
        paymentMethodId: "1",
    });

    const cards =
        await f.service.listSavedCards(7);

    assert.equal(cards.length, 1);
    assert.equal(cards[0].selected, false);

    assert.equal(f.user.tbankCardId, null);

    assert.equal(
        f.user.autoCommissionProvider,
        "none"
    );
});

test("Missing card mask is restored from matching bank card", async () => {
    const f = createCardFixture();

    f.user.tbankCardMask = null;

    f.bankCards = [
        {
            CardId: "another-card",
            Pan: "220000******1111",
            Status: "A",
        },
        {
            CardId: "card-1",
            Pan: "220000******1234",
            Status: "A",
        },
    ];

    const cards =
        await f.service.listSavedCards(7);

    assert.equal(cards[0].mask, "•••• 1234");

    assert.equal(
        f.user.tbankCardMask,
        "•••• 1234"
    );
});

test("Unknown card cannot be selected or removed", async () => {
    const f = createCardFixture();

    await f.addSecondCard();

    await assert.rejects(
        f.service.selectAutoPaymentCard({
            userId: 7,
            paymentMethodId: "999",
        })
    );

    await assert.rejects(
        f.service.removeSavedCard({
            userId: 7,
            paymentMethodId: "999",
        })
    );

    assert.equal(f.bankCalls.length, 0);
    assert.equal(f.user.tbankCardId, "card-1");
});

test("Repeated binding does not duplicate a card", async () => {
    const f = createCardFixture();

    await f.addSecondCard();
    await f.addSecondCard();

    assert.equal(f.rows.length, 2);
    assert.equal(f.user.tbankCardId, "card-1");
});

test("First binding does not enable automatic payment", async () => {
    const f = createCardFixture();

    f.user.tbankCardId = null;
    f.user.tbankRebillId = null;
    f.user.autoCommissionProvider = "none";

    await f.addSecondCard();

    const cards =
        await f.service.listSavedCards(7);

    assert.equal(cards.length, 1);
    assert.equal(cards[0].selected, false);
});

test("Unconfirmed removal disables automatic payment without losing card", async () => {
    const f = createCardFixture();

    f.removeFailure = true;

    f.bankCards = [{
        CardId: "card-1",
        Status: "A",
        Pan: "220000******1234",
    }];

    const result = await f.service.removeSavedCard({
        userId: 7,
        paymentMethodId: "1",
    });

    assert.equal(result.success, false);
    assert.equal(f.rows[0].status, "removing");
    assert.equal(f.user.autoCommissionProvider, "none");

    await assert.rejects(
        f.service.selectAutoPaymentCard({
            userId: 7,
            paymentMethodId: "1",
        })
    );

    const cards = await f.service.listSavedCards(7);

    assert.equal(cards[0].selected, false);
    assert.equal(cards[0].removalPending, true);

    f.removeFailure = false;

    const retry = await f.service.removeSavedCard({
        userId: 7,
        paymentMethodId: "1",
    });

    assert.equal(retry.success, true);
    assert.equal(f.rows[0].status, "revoked");
});

test("Old application cannot remove an ambiguous card", async () => {
    const f = createCardFixture();

    await f.addSecondCard();

    await assert.rejects(
        f.service.removeSavedCard({
            userId: 7,
        })
    );

    assert.equal(f.bankCalls.length, 0);
    assert.equal(f.rows.length, 2);
});
