"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    loadIsolatedService,
} = require("./helpers/loadIsolatedService");

function setup(currentUser) {
    return loadIsolatedService(
        "tbankAutoPaymentCard.js",
        {
            "./paymentTokenCrypto":
                require("../services/paymentTokenCrypto"),

            "../models": {
                User: {
                    async findByPk() {
                        return currentUser;
                    },
                },
            },
        }
    );
}

const validUser = {
    id: 1,
    autoCommissionProvider: "tbank",
    tbankCardId: "100",
    tbankRebillId: "200",
};

test("Automatic payment requires selected T-Bank card", () => {
    const service = setup(validUser);

    assert.equal(
        service.hasTbankAutoPaymentCard(validUser),
        true
    );
});

test("Bound card without automatic payment is not used", () => {
    const service = setup(validUser);

    assert.equal(
        service.hasTbankAutoPaymentCard({
            ...validUser,
            autoCommissionProvider: "none",
        }),
        false
    );
});

test("YooKassa is not used for new automatic payments", () => {
    const service = setup(validUser);

    assert.equal(
        service.hasTbankAutoPaymentCard({
            ...validUser,
            autoCommissionProvider: "yookassa",
        }),
        false
    );
});

test("Missing bank credentials prevent automatic payment", () => {
    const service = setup(validUser);

    for (const user of [
        null,
        { ...validUser, tbankCardId: null },
        { ...validUser, tbankRebillId: null },
    ]) {
        assert.equal(
            service.hasTbankAutoPaymentCard(user),
            false
        );
    }
});

test("Unchanged selected card can be charged", async () => {
    const service = setup(validUser);

    assert.deepEqual(
        await service.requireCurrentAutoPaymentCard(validUser),
        validUser
    );
});

test("Changed card prevents payment", async () => {
    const service = setup({
        ...validUser,
        tbankCardId: "999",
    });

    await assert.rejects(
        service.requireCurrentAutoPaymentCard(validUser),
        { code: "AUTO_PAYMENT_CARD_CHANGED" }
    );
});

test("Changed RebillId prevents payment", async () => {
    const service = setup({
        ...validUser,
        tbankRebillId: "999",
    });

    await assert.rejects(
        service.requireCurrentAutoPaymentCard(validUser),
        { code: "AUTO_PAYMENT_CARD_CHANGED" }
    );
});

test("Revoked automatic payment prevents charge", async () => {
    const service = setup({
        ...validUser,
        autoCommissionProvider: "none",
    });

    await assert.rejects(
        service.requireCurrentAutoPaymentCard(validUser),
        { code: "AUTO_PAYMENT_CARD_CHANGED" }
    );
});


test("Payment confirmation is tied to the selected card", t => {
    const oldKey =
        process.env.PAYMENT_TOKEN_ENCRYPTION_KEY;

    process.env.PAYMENT_TOKEN_ENCRYPTION_KEY =
        "ab".repeat(32);

    t.after(() => {
        if (oldKey === undefined) {
            delete process.env.PAYMENT_TOKEN_ENCRYPTION_KEY;
        } else {
            process.env.PAYMENT_TOKEN_ENCRYPTION_KEY =
                oldKey;
        }
    });

    const service = setup(validUser);

    const key =
        service.getAutoPaymentCardSelectionKey(validUser);

    assert.match(key, /^[a-f0-9]{64}$/);

    assert.equal(
        service.hasTbankAutoPaymentCard(validUser, key),
        true
    );

    assert.equal(
        service.hasTbankAutoPaymentCard({
            ...validUser,
            tbankCardId: "999",
        }, key),
        false
    );

    assert.equal(
        service.hasTbankAutoPaymentCard({
            ...validUser,
            tbankRebillId: "999",
        }, key),
        false
    );

    assert.equal(
        service.hasTbankAutoPaymentCard({
            ...validUser,
            id: 2,
        }, key),
        false
    );

    assert.equal(
        service.hasTbankAutoPaymentCard({
            ...validUser,
            autoCommissionProvider: "none",
        }, key),
        false
    );

    assert.equal(
        service.hasTbankAutoPaymentCard(validUser, null),
        false
    );

    assert.equal(
        service.hasTbankAutoPaymentCard(validUser, "invalid"),
        false
    );

    assert.equal(
        service.hasTbankAutoPaymentCard(validUser),
        true
    );
});

test("Charge is submitted under the user row lock", async () => {
    let locked = false;
    let bankCalls = 0;

    const transaction = {
        LOCK: { UPDATE: "UPDATE" },
    };

    const service = loadIsolatedService(
        "tbankAutoPaymentCard.js",
        {
            "../models": {
                sequelize: {
                    async transaction(callback) {
                        locked = true;

                        try {
                            return await callback(transaction);
                        } finally {
                            locked = false;
                        }
                    },
                },

                User: {
                    async findByPk(id, options) {
                        assert.equal(id, validUser.id);
                        assert.equal(options.transaction, transaction);
                        assert.equal(options.lock, "UPDATE");
                        assert.equal(locked, true);

                        return validUser;
                    },
                },
            },
        }
    );

    await service.chargeCurrentAutoPaymentCard({
        user: validUser,
        paymentId: "test-payment",

        async requestTBank(method, payload) {
            assert.equal(locked, true);
            assert.equal(method, "Charge");
            assert.equal(payload.PaymentId, "test-payment");

            bankCalls++;
        },
    });

    assert.equal(bankCalls, 1);
    assert.equal(locked, false);
});

test("Committed card revocation prevents Charge", async () => {
    const service = loadIsolatedService(
        "tbankAutoPaymentCard.js",
        {
            "../models": {
                sequelize: {
                    async transaction(callback) {
                        return callback({
                            LOCK: { UPDATE: "UPDATE" },
                        });
                    },
                },

                User: {
                    async findByPk() {
                        return {
                            ...validUser,
                            autoCommissionProvider: "none",
                        };
                    },
                },
            },
        }
    );

    await assert.rejects(
        service.chargeCurrentAutoPaymentCard({
            user: validUser,
            paymentId: "test-payment",

            async requestTBank() {
                assert.fail(
                    "Charge must not be sent after revocation"
                );
            },
        }),
        {
            code: "AUTO_PAYMENT_CARD_CHANGED",
        }
    );
});
