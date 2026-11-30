import {
    hasHourlyRequest,
    isValidHourlyCustomerRequest,
    buildHourlyCustomerConsent,
} from "../../src/utils/hourlyCustomerConsent";

const order = {
    id: 101,
    kind: "regular",
    paymentType: "cash",
};

function makeExecutor(overrides = {}) {
    return {
        id: 20,
        proposedSum: 3000,

        hourlyTermsHash:
            "a".repeat(64),

        hourlyAgreement: {
            schemaVersion: 1,

            mode: "hourly",

            calculator: "cargo_hourly",

            roundingMinutes: 30,

            minimumHalfHourBlocks: 4,

            minimumHours: 2,

            agreedMinimumPriceKopecks:
                300000,

            firstHourPriceKopecks:
                180000,

            nextHourPriceKopecks:
                120000,
        },

        ...overrides,
    };
}

test("определяет почасовой отклик", () => {
    expect(
        hasHourlyRequest(makeExecutor())
    ).toBe(true);
});

test("обычный отклик не требует согласования тарифа", () => {
    const executor = {
        id: 20,
        proposedSum: 3000,
    };

    expect(
        hasHourlyRequest(executor)
    ).toBe(false);

    expect(
        buildHourlyCustomerConsent({
            order,
            executor,
            accepted: false,
        })
    ).toEqual({});
});

test("принимает корректные почасовые условия", () => {
    expect(
        isValidHourlyCustomerRequest(
            order,
            makeExecutor()
        )
    ).toBe(true);
});

test("не позволяет назначить без согласия", () => {
    expect(() =>
        buildHourlyCustomerConsent({
            order,
            executor: makeExecutor(),
            accepted: false,
        })
    ).toThrow();
});

test("формирует точный хеш подтверждения", () => {
    expect(
        buildHourlyCustomerConsent({
            order,
            executor: makeExecutor(),
            accepted: true,
        })
    ).toEqual({
        acceptedHourlyTermsHash:
            "a".repeat(64),
    });
});

test("отклоняет отсутствие хеша", () => {
    const executor = makeExecutor({
        hourlyTermsHash: null,
    });

    expect(
        hasHourlyRequest(executor)
    ).toBe(true);

    expect(
        isValidHourlyCustomerRequest(
            order,
            executor
        )
    ).toBe(false);
});

test("отклоняет хеш без соглашения", () => {
    const executor = makeExecutor({
        hourlyAgreement: null,
    });

    expect(
        hasHourlyRequest(executor)
    ).toBe(true);

    expect(
        isValidHourlyCustomerRequest(
            order,
            executor
        )
    ).toBe(false);
});

test("отклоняет повреждённый хеш", () => {
    expect(
        isValidHourlyCustomerRequest(
            order,
            makeExecutor({
                hourlyTermsHash: "invalid",
            })
        )
    ).toBe(false);
});

test("отклоняет несовпадающую стоимость", () => {
    expect(
        isValidHourlyCustomerRequest(
            order,
            makeExecutor({
                proposedSum: 3500,
            })
        )
    ).toBe(false);
});

test("отклоняет гарантийную оплату", () => {
    expect(
        isValidHourlyCustomerRequest(
            {
                ...order,
                paymentType: "guarantee",
            },
            makeExecutor()
        )
    ).toBe(false);
});

test("отклоняет экспресс-заказ", () => {
    expect(
        isValidHourlyCustomerRequest(
            {
                ...order,
                kind: "express",
            },
            makeExecutor()
        )
    ).toBe(false);
});

test("отклоняет неверный минимальный период", () => {
    const executor = makeExecutor();

    executor.hourlyAgreement.minimumHours = 3;

    expect(
        isValidHourlyCustomerRequest(
            order,
            executor
        )
    ).toBe(false);
});

test("отклоняет отрицательный почасовой тариф", () => {
    const executor = makeExecutor();

    executor.hourlyAgreement.nextHourPriceKopecks =
        -1000;

    expect(
        isValidHourlyCustomerRequest(
            order,
            executor
        )
    ).toBe(false);
});

test("не позволяет подтвердить повреждённые условия", () => {
    expect(() =>
        buildHourlyCustomerConsent({
            order,

            executor: makeExecutor({
                hourlyTermsHash: null,
            }),

            accepted: true,
        })
    ).toThrow();
});
