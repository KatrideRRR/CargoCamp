"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    renderHtml,
} = require("../utils/generateVerifiedCompletionActPDF");

const {
    summarizeDocumentSignatures,
} = require("../services/documentSignatureStatusService");

const HASH_EXECUTOR = "a".repeat(64);
const HASH_CUSTOMER = "b".repeat(64);
const HASH_ACT = "c".repeat(64);

function fixture() {
    return {
        orderId: 101,
        version: 1,
        paymentType: "cash",
        originalPriceKopecks: 50000,
        finalPriceKopecks: 50000,
        addenda: [],
        disputes: [],

        paymentEvidence: {
            paymentType: "cash",
            cashReconciled: true,
            corrections: [],

            executor: {
                userId: 20,
                confirmedAt: "2026-12-01T10:00:00Z",
                cashAmountKopecks: 50000,

                signatureEvidence: {
                    documentNumber: "CC-CONF-EXECUTOR-101",
                    documentHash: HASH_EXECUTOR,
                    signedAt: "2026-12-01T10:00:00Z",
                    policyVersion: "1.1",
                    method: "authenticated_click",
                },
            },

            customer: {
                userId: 10,
                qualityDecision: "accepted",
                originalQualityDecision: "accepted",
                confirmedAt: "2026-12-01T10:05:00Z",
                cashAmountKopecks: 50000,

                signatureEvidence: {
                    documentNumber: "CC-CONF-CUSTOMER-101",
                    documentHash: HASH_CUSTOMER,
                    signedAt: "2026-12-01T10:05:00Z",
                    policyVersion: "1.1",
                    method: "authenticated_click",
                },
            },
        },
    };
}

function render(data) {
    return renderHtml(data, { sections: [] });
}

test("Акт содержит доказательства подписания обеими сторонами", () => {
    const html = render(fixture());

    assert.match(html, /CC-CONF-EXECUTOR-101/);
    assert.match(html, /CC-CONF-CUSTOMER-101/);

    assert.ok(html.includes(HASH_EXECUTOR));
    assert.ok(html.includes(HASH_CUSTOMER));

    assert.match(
        html,
        /Сформированный документ не подписывается автоматически/
    );
});

test("Обе стороны завершили заказ без подписи", () => {
    const data = fixture();

    delete data.paymentEvidence.executor.signatureEvidence;
    delete data.paymentEvidence.customer.signatureEvidence;

    const html = render(data);

    assert.equal(
        (html.match(
            /Подтверждение без электронной подписи/g
        ) || []).length,
        2
    );

    assert.ok(!html.includes(HASH_EXECUTOR));
    assert.ok(!html.includes(HASH_CUSTOMER));
});

test("Исполнитель подписал, заказчик принял без подписи", () => {
    const data = fixture();

    delete data.paymentEvidence.customer.signatureEvidence;

    const html = render(data);

    assert.ok(html.includes(HASH_EXECUTOR));
    assert.ok(!html.includes(HASH_CUSTOMER));

    assert.equal(
        (html.match(
            /Подтверждение без электронной подписи/g
        ) || []).length,
        1
    );
});

test("Исполнитель завершил без подписи, заказчик подписал", () => {
    const data = fixture();

    delete data.paymentEvidence.executor.signatureEvidence;

    const html = render(data);

    assert.ok(!html.includes(HASH_EXECUTOR));
    assert.ok(html.includes(HASH_CUSTOMER));

    assert.equal(
        (html.match(
            /Подтверждение без электронной подписи/g
        ) || []).length,
        1
    );
});

test("Акт сохраняет историю приёмки после исправлений", () => {
    const data = fixture();

    Object.assign(data.paymentEvidence.customer, {
        originalQualityDecision: "remarks",
        originalRemarks: "Требовалось устранить недостатки",
        qualityDecision: "accepted",
        acceptedAfterCorrectionsAt: "2026-12-01T12:00:00Z",
    });

    data.paymentEvidence.corrections = [{
        roundNumber: 1,
        eventType: "accepted",
        eventAt: "2026-12-01T12:00:00Z",
        comment: "Недостатки устранены",
    }];

    const html = render(data);

    assert.match(
        html,
        /Работы приняты после устранения замечаний/
    );

    assert.match(
        html,
        /Дата окончательной приёмки/
    );

    assert.match(
        html,
        /Требовалось устранить недостатки/
    );

    assert.match(
        html,
        /а не к настоящему PDF акта/
    );
});

function signatureState(signatures) {
    return summarizeDocumentSignatures({
        contract: {
            type: "verified_completion_act",
            documentHash: HASH_ACT,
        },
        order: {
            creatorId: 10,
            executorId: 20,
        },
        signatures,
    });
}

const creatorSignature = {
    userId: 10,
    partyRole: "creator",
    method: "authenticated_click",
    documentHash: HASH_ACT,
};

const executorSignature = {
    userId: 20,
    partyRole: "executor",
    method: "authenticated_click",
    documentHash: HASH_ACT,
};

test("Акт без собственных подписей не считается подписанным", () => {
    assert.equal(
        signatureState([]).fullySigned,
        false
    );
});

test("Подпись одной стороны не делает акт полностью подписанным", () => {
    const result = signatureState([creatorSignature]);

    assert.equal(result.creatorSigned, true);
    assert.equal(result.executorSigned, false);
    assert.equal(result.fullySigned, false);
});

test("Подписи подтверждений не заменяют подписи итогового акта", () => {
    const result = signatureState([
        {
            ...creatorSignature,
            documentHash: HASH_CUSTOMER,
        },
        {
            ...executorSignature,
            documentHash: HASH_EXECUTOR,
        },
    ]);

    assert.equal(result.creatorSigned, false);
    assert.equal(result.executorSigned, false);
    assert.equal(result.fullySigned, false);
});

test("Обе подписи одного PDF делают акт полностью подписанным", () => {
    const result = signatureState([
        creatorSignature,
        executorSignature,
    ]);

    assert.equal(result.creatorSigned, true);
    assert.equal(result.executorSigned, true);
    assert.equal(result.fullySigned, true);
});

test("Посторонняя подпись не может заменить подпись исполнителя", () => {
    const result = signatureState([
        creatorSignature,
        {
            ...executorSignature,
            userId: 999,
        },
    ]);

    assert.equal(result.fullySigned, false);
});

test("Две подписи одного участника не заменяют подписи обеих сторон", () => {
    const result = signatureState([
        creatorSignature,
        creatorSignature,
    ]);

    assert.equal(result.fullySigned, false);
});

test("Неизвестный метод подписи не принимается", () => {
    const result = signatureState([
        creatorSignature,
        {
            ...executorSignature,
            method: "automatic",
        },
    ]);

    assert.equal(result.fullySigned, false);
});
