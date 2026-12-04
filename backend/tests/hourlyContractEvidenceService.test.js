const test = require("node:test");
const assert = require("node:assert/strict");

const {
    buildHourlyAgreement,
} = require("../services/hourlyAgreementService");

const {
    assertHourlyContractAgreement,
} = require("../services/hourlyContractEvidenceService");

function fixture() {
    const agreement = buildHourlyAgreement({
        agreedPriceKopecks: 300000,

        serviceDetails: {
            pricingCalculator: "cargo_hourly",
            pricingMinimumHours: 2,
            pricingFirstHourPrice: 1500,
            pricingNextHourPrice: 1000,
        },
    });

    const order = {
        id: 101,
        creatorId: 10,
        executorId: 20,
        paymentType: "cash",
        hourlyAgreement: agreement,
    };

    const assignment = {
        id: 501,
        orderId: 101,
        type: "verified_assignment",
        status: "fully_signed",
        fullySignedAt: new Date(),
        documentHash: "a".repeat(64),
        supersededAt: null,

        metadata: {
            snapshot: {
                customer: { userId: 10 },
                executor: { userId: 20 },

                terms: {
                    orderId: 101,
                    priceKopecks: 300000,
                    paymentType: "cash",

                    hourlyAgreement:
                        JSON.parse(
                            JSON.stringify(agreement)
                        ),
                },
            },
        },
    };

    return { order, assignment };
}

test("старый договор сохраняет фиксированную стоимость", () => {
    assert.equal(
        assertHourlyContractAgreement({}, {}),
        null
    );
});

test("принимает действующее тарифное соглашение", () => {
    const { order, assignment } = fixture();

    assert.deepEqual(
        assertHourlyContractAgreement(order, assignment),
        order.hourlyAgreement
    );
});

test("сохраняет согласованный тариф без электронного договора", () => {
    const { order } = fixture();

    assert.deepEqual(
        assertHourlyContractAgreement(order, null),
        order.hourlyAgreement
    );
});

test("сохраняет согласованный тариф неподписанного договора", () => {
    const { order, assignment } = fixture();

    assignment.status = "draft";
    assignment.fullySignedAt = null;

    assert.deepEqual(
        assertHourlyContractAgreement(order, assignment),
        order.hourlyAgreement
    );
});

test("отклоняет отменённую версию договора", () => {
    const { order, assignment } = fixture();

    assignment.supersededAt = new Date();

    assert.throws(() =>
        assertHourlyContractAgreement(order, assignment)
    );
});

test("отклоняет договор другого заказа", () => {
    const { order, assignment } = fixture();

    assignment.orderId = 102;

    assert.throws(() =>
        assertHourlyContractAgreement(order, assignment)
    );
});

test("отклоняет подмену исполнителя", () => {
    const { order, assignment } = fixture();

    order.executorId = 30;

    assert.throws(() =>
        assertHourlyContractAgreement(order, assignment)
    );
});

test("отклоняет подмену заказчика", () => {
    const { order, assignment } = fixture();

    order.creatorId = 30;

    assert.throws(() =>
        assertHourlyContractAgreement(order, assignment)
    );
});

test("отклоняет изменение почасового тарифа", () => {
    const { order, assignment } = fixture();

    order.hourlyAgreement = {
        ...order.hourlyAgreement,
        nextHourPriceKopecks: 150000,
    };

    assert.throws(() =>
        assertHourlyContractAgreement(order, assignment)
    );
});

test("отклоняет изменение минимальной стоимости", () => {
    const { order, assignment } = fixture();

    assignment.metadata.snapshot.terms.priceKopecks =
        350000;

    assert.throws(() =>
        assertHourlyContractAgreement(order, assignment)
    );
});

test("не допускает почасовой расчёт гарантийной сделки", () => {
    const { order, assignment } = fixture();

    order.paymentType = "guarantee";

    assert.throws(() =>
        assertHourlyContractAgreement(order, assignment)
    );
});

test("не допускает удаление согласованного тарифа", () => {
    const { order, assignment } = fixture();

    order.hourlyAgreement = null;

    assert.throws(() =>
        assertHourlyContractAgreement(order, assignment)
    );
});
