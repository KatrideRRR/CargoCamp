const test = require("node:test");
const assert = require("node:assert/strict");

const {
    getVerifiedWorkStartBlockReason,
} = require("../services/verifiedWorkStartGuard");

const hash = "a".repeat(64);

function signedAssignment() {
    return {
        type: "verified_assignment",
        status: "fully_signed",
        fullySignedAt: new Date(),
        supersededAt: null,
        documentHash: hash,
    };
}

test("Обычный заказ без подтверждённого договора", () => {
    assert.equal(
        getVerifiedWorkStartBlockReason(null),
        null
    );
});

test("Подписанный договор разрешает работу", () => {
    assert.equal(
        getVerifiedWorkStartBlockReason(
            signedAssignment()
        ),
        null
    );
});

test("Черновик договора не блокирует начало работы", () => {
    const assignment = signedAssignment();

    assignment.status = "draft";

    assert.equal(
        getVerifiedWorkStartBlockReason(assignment),
        null
    );
});

test("Частично подписанный договор не блокирует обычную работу", () => {
    const assignment = signedAssignment();

    assignment.status = "partially_signed";
    assignment.fullySignedAt = null;

    assert.equal(
        getVerifiedWorkStartBlockReason(assignment),
        null
    );
});

test("Договор без SHA-256 блокирует начало", () => {
    const assignment = signedAssignment();

    assignment.documentHash = null;

    assert.ok(
        getVerifiedWorkStartBlockReason(assignment)
    );
});

test("Заменённый договор блокирует начало", () => {
    const assignment = signedAssignment();

    assignment.supersededAt = new Date();

    assert.ok(
        getVerifiedWorkStartBlockReason(assignment)
    );
});

function hourlyFixture() {
    const {
        buildHourlyAgreement,
    } = require("../services/hourlyAgreementService");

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
        ...signedAssignment(),

        id: 501,
        orderId: 101,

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

test("Почасовой заказ без договора разрешает начало работы", () => {
    const { order } = hourlyFixture();

    assert.equal(
        getVerifiedWorkStartBlockReason(null, order),
        null
    );
});

test("Подписанный почасовой договор разрешает работу", () => {
    const { order, assignment } = hourlyFixture();

    assert.equal(
        getVerifiedWorkStartBlockReason(
            assignment,
            order
        ),
        null
    );
});

test("Неподписанный почасовой договор не блокирует работу", () => {
    const { order, assignment } = hourlyFixture();

    assignment.status = "draft";

    assert.equal(
        getVerifiedWorkStartBlockReason(
            assignment,
            order
        ),
        null
    );
});

test("Подмена почасового тарифа блокирует начало", () => {
    const { order, assignment } = hourlyFixture();

    order.hourlyAgreement = {
        ...order.hourlyAgreement,
        nextHourPriceKopecks: 150000,
    };

    assert.ok(
        getVerifiedWorkStartBlockReason(
            assignment,
            order
        )
    );
});

test("Удаление соглашения из заказа блокирует начало", () => {
    const { order, assignment } = hourlyFixture();

    order.hourlyAgreement = null;

    assert.ok(
        getVerifiedWorkStartBlockReason(
            assignment,
            order
        )
    );
});

test("Договор другого заказа не разрешает работу", () => {
    const { order, assignment } = hourlyFixture();

    assignment.orderId = 999;

    assert.ok(
        getVerifiedWorkStartBlockReason(
            assignment,
            order
        )
    );
});

test("Некорректный SHA-256 блокирует почасовую работу", () => {
    const { order, assignment } = hourlyFixture();

    assignment.documentHash = "invalid-hash";

    assert.ok(
        getVerifiedWorkStartBlockReason(
            assignment,
            order
        )
    );
});
