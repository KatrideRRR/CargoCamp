"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    matchesTbankReconciledAmount,
} = require("../services/tbankReconciledAmount");

test("CANCELED with zero amount is accepted", () => {
    assert.equal(
        matchesTbankReconciledAmount({
            Success: true,
            Status: "CANCELED",
            Amount: 0,
        }, 5000),
        true
    );
});

for (const status of [
    "NEW",
    "AUTHORIZED",
    "CONFIRMED",
    "UNKNOWN",
    "REFUNDED",
    "REJECTED",
]) {
    test(`${status} with zero amount is rejected`, () => {
        assert.equal(
            matchesTbankReconciledAmount({
                Success: true,
                Status: status,
                Amount: 0,
            }, 5000),
            false
        );
    });
}

for (const Amount of [
    null, undefined, "", false, -1, 100, 4999
]) {
    test(`Invalid canceled amount: ${String(Amount)}`, () => {
        assert.equal(
            matchesTbankReconciledAmount({
                Success: true,
                Status: "CANCELED",
                Amount,
            }, 5000),
            false
        );
    });
}

test("Unsuccessful bank response cannot authorize zero amount", () => {
    assert.equal(
        matchesTbankReconciledAmount({
            Success: false,
            Status: "CANCELED",
            Amount: 0,
        }, 5000),
        false
    );
});

test("Confirmed payment still requires full amount", () => {
    assert.equal(
        matchesTbankReconciledAmount({
            Success: true,
            Status: "CONFIRMED",
            Amount: 5000,
        }, 5000),
        true
    );
});
