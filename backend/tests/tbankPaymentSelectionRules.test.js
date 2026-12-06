"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    normalizeTbankPaymentSelection,
    assertTbankPaymentSelectionEnabled,
} = require(
    "../services/tbankPaymentSelectionRules"
);

const bankId = "100000000111";

function normalize(overrides = {}) {
    return normalizeTbankPaymentSelection({
        provider: "tbank",
        paymentMode: "redirect",
        ...overrides,
    });
}

for (const mode of ["redirect", "saved_card"]) {
    test(`Payment selection: preserves ${mode}`, () => {
        assert.deepEqual(
            normalize({
                paymentMode: mode,
            }),
            {
                paymentMode: mode,
                nspkBankId: null,
                savedPaymentMethodId: null,
                agreementConfirmed: false,
            }
        );
    });
}

test("Payment selection: preserves YooKassa redirect", () => {
    assert.equal(
        normalize({
            provider: "yookassa",
        }).paymentMode,
        "redirect"
    );
});

test("Payment selection: accepts one-time SBP", () => {
    assert.deepEqual(
        normalize({
            paymentMode: "sbp",
            nspkBankId: bankId,
        }),
        {
            paymentMode: "sbp",
            nspkBankId: bankId,
            savedPaymentMethodId: null,
            agreementConfirmed: false,
        }
    );
});

test("Payment selection: rejects invalid SBP bank", () => {
    for (const value of [
        null,
        "",
        "invalid",
        bankId + "\n",
        Number(bankId),
    ]) {
        assert.throws(() =>
            normalize({
                paymentMode: "sbp",
                nspkBankId: value,
            })
        );
    }
});

test("Payment selection: requires binding consent", () => {
    for (const value of [
        false,
        "true",
        1,
        null,
    ]) {
        assert.throws(() =>
            normalize({
                paymentMode: "sbp_bind",
                nspkBankId: bankId,
                agreementConfirmed: value,
            })
        );
    }
});

test("Payment selection: accepts voluntary binding", () => {
    const result = normalize({
        paymentMode: "sbp_bind",
        nspkBankId: bankId,
        agreementConfirmed: true,
    });

    assert.equal(
        result.agreementConfirmed,
        true
    );
});

test("Payment selection: rejects consent for ordinary SBP", () => {
    assert.throws(() =>
        normalize({
            paymentMode: "sbp",
            nspkBankId: bankId,
            agreementConfirmed: true,
        })
    );
});

test("Payment selection: accepts saved account ID", () => {
    assert.equal(
        normalize({
            paymentMode: "saved_sbp",
            savedPaymentMethodId: "55",
        }).savedPaymentMethodId,
        55
    );
});

test("Payment selection: rejects invalid saved account IDs", () => {
    for (const value of [
        null,
        0,
        -1,
        1.5,
        "invalid",
        "55\n",
        Number.MAX_SAFE_INTEGER + 1,
    ]) {
        assert.throws(() =>
            normalize({
                paymentMode: "saved_sbp",
                savedPaymentMethodId: value,
            })
        );
    }
});

test("Payment selection: rejects bank override for saved account", () => {
    assert.throws(() =>
        normalize({
            paymentMode: "saved_sbp",
            savedPaymentMethodId: 55,
            nspkBankId: bankId,
        })
    );
});

test("Payment selection: rejects saved account in redirect mode", () => {
    assert.throws(() =>
        normalize({
            paymentMode: "redirect",
            savedPaymentMethodId: 55,
        })
    );
});

for (const mode of [
    "sbp",
    "sbp_bind",
    "saved_sbp",
]) {
    test(`Payment selection: rejects ${mode} for YooKassa`, () => {
        assert.throws(() =>
            normalize({
                provider: "yookassa",
                paymentMode: mode,
            })
        );
    });
}

test("Payment selection: feature flags protect saved accounts", t => {
    const keys = [
        "TBANK_SBP_BINDING_ENABLED",
        "TBANK_SBP_CHARGE_ENABLED",
    ];

    const previous = Object.fromEntries(
        keys.map(
            key => [key, process.env[key]]
        )
    );

    t.after(() => {
        for (const key of keys) {
            if (previous[key] === undefined) {
                delete process.env[key];
            } else {
                process.env[key] =
                    previous[key];
            }
        }
    });

    process.env.TBANK_SBP_BINDING_ENABLED =
        "false";

    process.env.TBANK_SBP_CHARGE_ENABLED =
        "false";

    assert.doesNotThrow(() =>
        assertTbankPaymentSelectionEnabled({
            paymentMode: "sbp",
        })
    );

    assert.throws(() =>
        assertTbankPaymentSelectionEnabled({
            paymentMode: "sbp_bind",
        }),
        { httpStatus: 503 }
    );

    process.env.TBANK_SBP_BINDING_ENABLED =
        "true";

    assert.doesNotThrow(() =>
        assertTbankPaymentSelectionEnabled({
            paymentMode: "sbp_bind",
        })
    );

    assert.throws(() =>
        assertTbankPaymentSelectionEnabled({
            paymentMode: "saved_sbp",
        }),
        { httpStatus: 503 }
    );

    process.env.TBANK_SBP_CHARGE_ENABLED =
        "true";

    assert.doesNotThrow(() =>
        assertTbankPaymentSelectionEnabled({
            paymentMode: "saved_sbp",
        })
    );
});
