import {
    hasHourlyDebtRequest,
    isValidHourlyDebtRequest,
    buildDebtPaymentRequest,
} from "../../src/utils/debtHourlyRequest";

function makeRequest(overrides = {}) {
    return {
        orderId: 101,

        proposedSum: 3000,

        comment: "Могу приехать вечером",

        availableAt: null,

        acceptHourlyTerms: true,

        acceptedQuoteHash:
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

test("оплата долга без отклика сохраняется", () => {
    expect(
        hasHourlyDebtRequest(null)
    ).toBe(false);

    expect(
        buildDebtPaymentRequest(null)
    ).toBeNull();
});

test("обычный отклик передаётся без изменений", () => {
    const request = {
        orderId: 101,
        proposedSum: 3000,
        comment: "Приеду вечером",
        availableAt: null,
    };

    expect(
        hasHourlyDebtRequest(request)
    ).toBe(false);

    expect(
        buildDebtPaymentRequest(request)
    ).toEqual(request);
});

test("распознаёт согласованный почасовой отклик", () => {
    expect(
        hasHourlyDebtRequest(makeRequest())
    ).toBe(true);

    expect(
        isValidHourlyDebtRequest(makeRequest())
    ).toBe(true);
});

test("сохраняет подтверждённые условия для платёжного API", () => {
    const result =
        buildDebtPaymentRequest(makeRequest());

    expect(result).toEqual({
        orderId: 101,

        proposedSum: 3000,

        comment: "Могу приехать вечером",

        availableAt: null,

        acceptHourlyTerms: true,

        acceptedQuoteHash:
            "a".repeat(64),
    });
});

test("передаёт время освобождения исполнителя", () => {
    const availableAt =
        "2035-04-12T18:30:00.000Z";

    expect(
        buildDebtPaymentRequest(
            makeRequest({ availableAt })
        ).availableAt
    ).toBe(availableAt);
});

test("не отправляет клиентскую копию тарифа как источник истины", () => {
    const result =
        buildDebtPaymentRequest(makeRequest());

    expect(result).not.toHaveProperty(
        "hourlyAgreement"
    );
});

test("не изменяет исходный объект отклика", () => {
    const request = makeRequest();

    const before =
        JSON.stringify(request);

    buildDebtPaymentRequest(request);

    expect(
        JSON.stringify(request)
    ).toBe(before);
});

test("не разрешает отклик без подтверждения", () => {
    expect(() =>
        buildDebtPaymentRequest(
            makeRequest({
                acceptHourlyTerms: false,
            })
        )
    ).toThrow();
});

test("не разрешает отклик без хеша", () => {
    expect(() =>
        buildDebtPaymentRequest(
            makeRequest({
                acceptedQuoteHash: null,
            })
        )
    ).toThrow();
});

test("не разрешает отклик с повреждённым хешем", () => {
    expect(() =>
        buildDebtPaymentRequest(
            makeRequest({
                acceptedQuoteHash: "invalid",
            })
        )
    ).toThrow();
});

test("не разрешает подмену суммы", () => {
    expect(() =>
        buildDebtPaymentRequest(
            makeRequest({
                proposedSum: 4000,
            })
        )
    ).toThrow();
});

test("не разрешает отсутствие тарифного соглашения", () => {
    expect(() =>
        buildDebtPaymentRequest(
            makeRequest({
                hourlyAgreement: null,
            })
        )
    ).toThrow();
});

test("не разрешает повреждённый тариф", () => {
    const request = makeRequest();

    request.hourlyAgreement
        .nextHourPriceKopecks = 0;

    expect(() =>
        buildDebtPaymentRequest(request)
    ).toThrow();
});

test("не превращает неполное согласование в обычный отклик", () => {
    const request = {
        orderId: 101,

        proposedSum: 3000,

        acceptedQuoteHash:
            "a".repeat(64),
    };

    expect(
        hasHourlyDebtRequest(request)
    ).toBe(true);

    expect(() =>
        buildDebtPaymentRequest(request)
    ).toThrow();
});
