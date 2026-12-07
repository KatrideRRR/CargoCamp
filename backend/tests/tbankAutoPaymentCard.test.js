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
