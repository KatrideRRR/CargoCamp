const test = require("node:test");
const assert = require("node:assert/strict");

const {
    verifyDocumentChain,
} = require("../services/verifiedDocumentChainService");

const assignmentHash = "a".repeat(64);
const actHash = "b".repeat(64);
const addendumHash = "c".repeat(64);

function makeAssignment() {
    return {
        id: 10,
        orderId: 5,
        type: "verified_assignment",
        version: 1,
        status: "fully_signed",
        fullySignedAt: new Date(),
        documentHash: assignmentHash,

        metadata: {
            snapshot: {
                terms: {
                    priceKopecks: 100000,
                },
            },
        },
    };
}

function makeAct() {
    return {
        id: 20,
        orderId: 5,
        parentContractId: 10,
        type: "verified_completion_act",
        version: 1,
        documentHash: actHash,

        metadata: {
            snapshot: {
                assignmentId: "10",
                assignmentHash,

                originalPriceKopecks: 100000,
                finalPriceKopecks: 100000,

                addenda: [],
            },
        },
    };
}

test("Корректная цепочка договора и акта v1", () => {
    assert.deepEqual(
        verifyDocumentChain({
            contract: makeAct(),
            assignment: makeAssignment(),
        }),
        []
    );
});

test("Подмена исходного договора обнаруживается", () => {
    const act = makeAct();

    act.metadata.snapshot.assignmentHash =
        "f".repeat(64);

    assert.notEqual(
        verifyDocumentChain({
            contract: act,
            assignment: makeAssignment(),
        }).length,
        0
    );
});

test("Неподписанный договор не подтверждает акт", () => {
    const assignment = makeAssignment();

    assignment.status = "draft";
    assignment.fullySignedAt = null;

    assert.notEqual(
        verifyDocumentChain({
            contract: makeAct(),
            assignment,
        }).length,
        0
    );
});

test("Акт другого заказа не подтверждается", () => {
    const act = makeAct();

    act.orderId = 999;

    assert.notEqual(
        verifyDocumentChain({
            contract: act,
            assignment: makeAssignment(),
        }).length,
        0
    );
});

test("Корректная новая цена через допсоглашение", () => {
    const act = makeAct();

    const addendum = {
        id: 30,
        orderId: 5,
        parentContractId: 10,
        type: "verified_addendum",
        status: "fully_signed",
        fullySignedAt: new Date(),
        supersededAt: null,
        documentHash: addendumHash,
    };

    act.metadata.snapshot.addenda = [
        {
            contractId: "30",
            documentHash: addendumHash,
            beforePriceKopecks: 100000,
            afterPriceKopecks: 150000,
        },
    ];

    act.metadata.snapshot.finalPriceKopecks =
        150000;

    assert.deepEqual(
        verifyDocumentChain({
            contract: act,
            assignment: makeAssignment(),
            addenda: [addendum],
        }),
        []
    );
});

test("Несогласованная стоимость обнаруживается", () => {
    const act = makeAct();

    act.metadata.snapshot.finalPriceKopecks =
        200000;

    assert.notEqual(
        verifyDocumentChain({
            contract: act,
            assignment: makeAssignment(),
        }).length,
        0
    );
});

test("Акт v2 связан с исходным актом v1", () => {
    const original = makeAct();

    original.supersededAt = new Date();

    const revised = makeAct();

    revised.id = 21;
    revised.version = 2;
    revised.parentContractId = 20;

    revised.metadata.snapshot.remediation = {
        previousActId: "20",
        previousDocumentHash: actHash,
    };

    assert.deepEqual(
        verifyDocumentChain({
            contract: revised,
            assignment: makeAssignment(),
            previousAct: original,
        }),
        []
    );
});

test("Подмена исходного акта v1 обнаруживается", () => {
    const original = makeAct();

    original.supersededAt = new Date();

    const revised = makeAct();

    revised.id = 21;
    revised.version = 2;
    revised.parentContractId = 20;

    revised.metadata.snapshot.remediation = {
        previousActId: "20",
        previousDocumentHash: "f".repeat(64),
    };

    assert.notEqual(
        verifyDocumentChain({
            contract: revised,
            assignment: makeAssignment(),
            previousAct: original,
        }).length,
        0
    );
});

function makeHourlyChain() {
    const {
        buildHourlyAgreement,
    } = require("../services/hourlyAgreementService");

    const {
        buildHourlyPayablePrice,
    } = require("../services/orderPayablePriceService");

    const agreement = buildHourlyAgreement({
        agreedPriceKopecks: 300000,

        serviceDetails: {
            pricingCalculator: "cargo_hourly",
            pricingMinimumHours: 2,
            pricingFirstHourPrice: 1500,
            pricingNextHourPrice: 1000,
        },
    });

    const assignment = makeAssignment();

    assignment.metadata.snapshot.terms = {
        priceKopecks: 300000,
        hourlyAgreement: agreement,
        paymentType: "cash",
    };

    const act = makeAct();

    const addendum = {
        id: 30,
        orderId: 5,
        parentContractId: 10,
        type: "verified_addendum",
        status: "fully_signed",
        fullySignedAt: new Date(),
        supersededAt: null,
        documentHash: addendumHash,

        metadata: {
            snapshot: {
                changeId: "501",
                parentHash: assignmentHash,

                additionalWork:
                    "Дополнительные погрузочные работы",

                basePriceKopecks: 300000,
                proposedPriceKopecks: 380000,
            },
        },
    };

    const workStartedAt =
        "2026-11-29T10:00:00.000Z";

    const workEndedAt =
        "2026-11-29T13:00:00.000Z";

    const settlement = buildHourlyPayablePrice({
        agreement,

        agreedPriceKopecks: 380000,

        workStartedAt,
        workEndedAt,
    });

    Object.assign(act.metadata.snapshot, {
        originalPriceKopecks: 300000,

        agreedPriceKopecks: 380000,

        finalPriceKopecks: 500000,

        workStartedAt,

        workEndedAt,

        hourlySettlement: {
            ...settlement,
        },

        addenda: [
            {
                changeId: "501",
                contractId: "30",
                documentHash: addendumHash,

                additionalWork:
                    "Дополнительные погрузочные работы",

                beforePriceKopecks: 300000,
                afterPriceKopecks: 380000,
            },
        ],
    });

    return {
        contract: act,
        assignment,
        addenda: [addendum],
    };
}

test("Корректная почасовая цепочка документов", () => {
    const chain = makeHourlyChain();

    assert.deepEqual(
        verifyDocumentChain(chain),
        []
    );
});

test("Обнаруживает подмену итоговой почасовой цены", () => {
    const chain = makeHourlyChain();

    chain.contract.metadata.snapshot.finalPriceKopecks =
        500001;

    assert.ok(
        verifyDocumentChain(chain).length > 0
    );
});

test("Обнаруживает подмену оплачиваемого времени", () => {
    const chain = makeHourlyChain();

    chain.contract.metadata.snapshot
        .hourlySettlement.billedHours = 10;

    assert.ok(
        verifyDocumentChain(chain).length > 0
    );
});

test("Обнаруживает подмену времени окончания", () => {
    const chain = makeHourlyChain();

    chain.contract.metadata.snapshot.workEndedAt =
        "2026-11-29T14:00:00.000Z";

    assert.ok(
        verifyDocumentChain(chain).length > 0
    );
});

test("Обнаруживает удаление почасового расчёта", () => {
    const chain = makeHourlyChain();

    delete chain.contract.metadata.snapshot.hourlySettlement;

    assert.ok(
        verifyDocumentChain(chain).length > 0
    );
});

test("Обнаруживает несогласованный почасовой расчёт", () => {
    const chain = makeHourlyChain();

    delete chain.assignment.metadata.snapshot
        .terms.hourlyAgreement;

    assert.ok(
        verifyDocumentChain(chain).length > 0
    );
});

test("Обнаруживает неподписанное дополнительное соглашение", () => {
    const chain = makeHourlyChain();

    chain.addenda[0].status = "draft";

    assert.ok(
        verifyDocumentChain(chain).length > 0
    );
});

test("Обнаруживает подмену базовой стоимости", () => {
    const chain = makeHourlyChain();

    chain.contract.metadata.snapshot.agreedPriceKopecks =
        400000;

    assert.ok(
        verifyDocumentChain(chain).length > 0
    );
});

test("Обнаруживает изменение подписанного тарифа", () => {
    const chain = makeHourlyChain();

    const terms =
        chain.assignment.metadata.snapshot.terms;

    terms.hourlyAgreement = {
        ...terms.hourlyAgreement,
        nextHourPriceKopecks: 150000,
    };

    assert.ok(
        verifyDocumentChain(chain).length > 0
    );
});

test("Обнаруживает изменение доплаты за время", () => {
    const chain = makeHourlyChain();

    chain.contract.metadata.snapshot
        .hourlySettlement.excessPriceKopecks = 100000;

    assert.ok(
        verifyDocumentChain(chain).length > 0
    );
});


test("Почасовой акт сверяет цену со снимком допсоглашения", () => {
    const chain = makeHourlyChain();

    chain.addenda[0].metadata.snapshot
        .proposedPriceKopecks = 400000;

    assert.ok(
        verifyDocumentChain(chain).length > 0
    );
});

test("Почасовой акт сверяет первоначальную цену допсоглашения", () => {
    const chain = makeHourlyChain();

    chain.addenda[0].metadata.snapshot
        .basePriceKopecks = 200000;

    assert.ok(
        verifyDocumentChain(chain).length > 0
    );
});

test("Почасовой акт обнаруживает подмену описания работ", () => {
    const chain = makeHourlyChain();

    chain.contract.metadata.snapshot.addenda[0]
        .additionalWork = "Другие работы";

    assert.ok(
        verifyDocumentChain(chain).length > 0
    );
});

test("Почасовой акт требует снимок дополнительного соглашения", () => {
    const chain = makeHourlyChain();

    delete chain.addenda[0].metadata;

    assert.ok(
        verifyDocumentChain(chain).length > 0
    );
});

test("Почасовой акт проверяет связь допсоглашения с договором", () => {
    const chain = makeHourlyChain();

    chain.addenda[0].metadata.snapshot
        .parentHash = "f".repeat(64);

    assert.ok(
        verifyDocumentChain(chain).length > 0
    );
});
