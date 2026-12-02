"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    getVerifiedWorkStartBlockReason,
} = require(
    "../services/verifiedWorkStartGuard"
);

function assignment(overrides = {}) {
    return {
        type: "verified_assignment",
        orderId: 25,
        documentHash: "a".repeat(64),
        status: "draft",
        fullySignedAt: null,
        supersededAt: null,
        ...overrides,
    };
}

test("Работа доступна без электронного договора", () => {
    assert.equal(
        getVerifiedWorkStartBlockReason(null),
        null
    );
});

test("Черновик не блокирует начало работы", () => {
    assert.equal(
        getVerifiedWorkStartBlockReason(
            assignment()
        ),
        null
    );
});

test("Одна подпись не блокирует начало работы", () => {
    assert.equal(
        getVerifiedWorkStartBlockReason(
            assignment({
                status: "partially_signed",
            })
        ),
        null
    );
});

test("Две подписи разрешают работу", () => {
    assert.equal(
        getVerifiedWorkStartBlockReason(
            assignment({
                status: "fully_signed",
                fullySignedAt: new Date(),
            })
        ),
        null
    );
});

test("Некорректный SHA-256 по-прежнему обнаруживается", () => {
    assert.ok(
        getVerifiedWorkStartBlockReason(
            assignment({
                documentHash: "invalid",
            })
        )
    );
});

test("Заменённый документ не считается действующим", () => {
    assert.ok(
        getVerifiedWorkStartBlockReason(
            assignment({
                supersededAt: new Date(),
            })
        )
    );
});

test("Подписанный статус без даты обнаруживается", () => {
    assert.ok(
        getVerifiedWorkStartBlockReason(
            assignment({
                status: "fully_signed",
            })
        )
    );
});
