import {
    isHourlyRequestCandidate,
    isValidHourlyRequestQuote,
    getHourlyRequestConsentPayload,
    formatHourlyMoney,
} from "../../src/utils/hourlyRequestQuote";

function makeOrder(overrides = {}) {
    return {
        id: 101,

        paymentType: "cash",

        serviceDetails: {
            pricingCalculator: "cargo_hourly",
        },

        ...overrides,
    };
}

function makeQuote(overrides = {}) {
    return {
        schemaVersion: 1,

        purpose: "hourly_request_quote",

        orderId: 101,
        executorId: 20,
        creatorId: 10,

        paymentType: "cash",

        proposedSum: 3000,

        quoteHash: "a".repeat(64),

        agreement: {
            schemaVersion: 1,

            mode: "hourly",

            calculator: "cargo_hourly",

            roundingMinutes: 30,

            minimumHalfHourBlocks: 4,

            minimumHours: 2,

            agreedMinimumPriceKopecks: 300000,

            firstHourPriceKopecks: 180000,

            nextHourPriceKopecks: 120000,

            recommendedFirstHourPriceKopecks:
                150000,

            recommendedNextHourPriceKopecks:
                100000,

            priceConfigVersion: 1,
        },

        ...overrides,
    };
}

const context = {
    orderId: 101,
    proposedSum: 3000,
};

describe("Определение почасового заказа", () => {
    test("поддерживает почасовые грузоперевозки", () => {
        expect(
            isHourlyRequestCandidate(makeOrder())
        ).toBe(true);
    });

    test("поддерживает грузчиков", () => {
        expect(
            isHourlyRequestCandidate(
                makeOrder({
                    serviceDetails: {
                        pricingCalculator: "loaders",
                    },
                })
            )
        ).toBe(true);
    });

    test("поддерживает serviceDetails в JSON", () => {
        expect(
            isHourlyRequestCandidate(
                makeOrder({
                    serviceDetails: JSON.stringify({
                        pricingCalculator: "loaders",
                    }),
                })
            )
        ).toBe(true);
    });

    test("исключает фиксированную стоимость", () => {
        expect(
            isHourlyRequestCandidate(
                makeOrder({
                    serviceDetails: {
                        pricingCalculator: "cargo_distance",
                    },
                })
            )
        ).toBe(false);
    });

    test("исключает экспресс-заказы", () => {
        expect(
            isHourlyRequestCandidate(
                makeOrder({
                    express: true,
                })
            )
        ).toBe(false);
    });

    test("исключает гарантийную оплату", () => {
        expect(
            isHourlyRequestCandidate(
                makeOrder({
                    paymentType: "guarantee",
                })
            )
        ).toBe(false);
    });

    test("обрабатывает повреждённые данные", () => {
        expect(
            isHourlyRequestCandidate(
                makeOrder({
                    serviceDetails: "{",
                })
            )
        ).toBe(false);
    });
});

describe("Проверка предварительного тарифа", () => {
    test("принимает корректные серверные условия", () => {
        expect(
            isValidHourlyRequestQuote(
                makeQuote(),
                context
            )
        ).toBe(true);
    });

    test("отклоняет условия другого заказа", () => {
        expect(
            isValidHourlyRequestQuote(
                makeQuote({ orderId: 102 }),
                context
            )
        ).toBe(false);
    });

    test("отклоняет тариф после изменения суммы", () => {
        expect(
            isValidHourlyRequestQuote(
                makeQuote(),
                {
                    ...context,
                    proposedSum: 3500,
                }
            )
        ).toBe(false);
    });

    test("отклоняет некорректный хеш", () => {
        expect(
            isValidHourlyRequestQuote(
                makeQuote({ quoteHash: "invalid" }),
                context
            )
        ).toBe(false);
    });

    test("отклоняет отсутствующее соглашение", () => {
        expect(
            isValidHourlyRequestQuote(
                makeQuote({ agreement: null }),
                context
            )
        ).toBe(false);
    });

    test("отклоняет неверный минимальный период", () => {
        const quote = makeQuote();

        quote.agreement.minimumHours = 3;

        expect(
            isValidHourlyRequestQuote(quote, context)
        ).toBe(false);
    });

    test("отклоняет нулевой тариф дополнительного часа", () => {
        const quote = makeQuote();

        quote.agreement.nextHourPriceKopecks = 0;

        expect(
            isValidHourlyRequestQuote(quote, context)
        ).toBe(false);
    });

    test("отклоняет подмену минимальной стоимости", () => {
        const quote = makeQuote();

        quote.agreement.agreedMinimumPriceKopecks =
            350000;

        expect(
            isValidHourlyRequestQuote(quote, context)
        ).toBe(false);
    });
});

describe("Подтверждение условий исполнителем", () => {
    test("не позволяет отправить отклик без согласия", () => {
        expect(() =>
            getHourlyRequestConsentPayload({
                quote: makeQuote(),
                accepted: false,
                ...context,
            })
        ).toThrow();
    });

    test("формирует точные параметры API", () => {
        expect(
            getHourlyRequestConsentPayload({
                quote: makeQuote(),
                accepted: true,
                ...context,
            })
        ).toEqual({
            acceptHourlyTerms: true,
            acceptedQuoteHash: "a".repeat(64),
        });
    });

    test("после изменения суммы требуется новый тариф", () => {
        expect(() =>
            getHourlyRequestConsentPayload({
                quote: makeQuote(),
                accepted: true,
                orderId: 101,
                proposedSum: 4000,
            })
        ).toThrow();
    });
});

describe("Отображение стоимости", () => {
    test("переводит копейки в рубли", () => {
        expect(
            formatHourlyMoney(120000)
        ).toMatch(/1\s*200\s*₽/);
    });

    test("сохраняет точность до копейки", () => {
        expect(
            formatHourlyMoney(125050)
        ).toMatch(/1\s*250,5\s*₽/);
    });

    test("не отображает повреждённую сумму", () => {
        expect(formatHourlyMoney(undefined)).toBe("—");
        expect(formatHourlyMoney(-100)).toBe("—");
    });
});
