import { expect } from "@playwright/test";

export const hourlyRequestsEnabled =
    process.env.REACT_APP_HOURLY_REQUESTS_ENABLED ===
    "true";

export const hourlyServiceDetails = {
    pricingCalculator:
        "cargo_hourly",

    pricingModel:
        "hourly",

    recommendedPrice:
        2500,

    pricingMinimumHours:
        2,

    pricingBilledHours:
        2,

    pricingFirstHourPrice:
        1500,

    pricingNextHourPrice:
        1000,

    pricingConfigVersion:
        1,
};

export const hourlyQuoteHash =
    "a".repeat(64);

export const hourlyAgreement = {
    schemaVersion: 1,

    mode: "hourly",

    calculator:
        "cargo_hourly",

    roundingMinutes:
        30,

    minimumHalfHourBlocks:
        4,

    minimumHours:
        2,

    agreedMinimumPriceKopecks:
        300000,

    firstHourPriceKopecks:
        180000,

    nextHourPriceKopecks:
        120000,

    recommendedFirstHourPriceKopecks:
        150000,

    recommendedNextHourPriceKopecks:
        100000,

    priceConfigVersion:
        1,
};

export async function mockHourlyRequestQuote(
    page,
    {
        orderId = 101,
        executorId = 2,
        creatorId = 1,
        reject = false,
    } = {}
) {
    const calls = [];

    await page.route(
        `**/api/orders/${orderId}/hourly-quote`,

        async (route) => {
            expect(
                route.request().method()
            ).toBe("POST");

            const body =
                route.request().postDataJSON();

            calls.push(body);

            expect(body).toEqual({
                proposedSum: 3000,
            });

            if (reject) {
                await route.fulfill({
                    status: 409,

                    json: {
                        message:
                            "Почасовой тариф недоступен",
                    },
                });

                return;
            }

            await route.fulfill({
                status: 200,

                json: {
                    success: true,

                    quote: {
                        schemaVersion: 1,

                        purpose:
                            "hourly_request_quote",

                        orderId,
                        executorId,
                        creatorId,

                        paymentType:
                            "cash",

                        proposedSum:
                            3000,

                        agreement:
                            hourlyAgreement,

                        quoteHash:
                            hourlyQuoteHash,
                    },
                },
            });
        }
    );

    return { calls };
}
