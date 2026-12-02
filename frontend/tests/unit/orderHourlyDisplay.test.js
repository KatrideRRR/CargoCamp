import {
    getOrderHourlyDisplay,
} from "../../src/utils/orderHourlyDisplay";

const recommendedDetails = {
    pricingFirstHourPrice: 3350,
    pricingNextHourPrice: 2800,
    pricingMinimumHours: 1,
};

const agreement = {
    mode: "hourly",
    firstHourPriceKopecks: 350000,
    nextHourPriceKopecks: 290000,
    minimumHours: 1,
};

describe("getOrderHourlyDisplay", () => {
    test("показывает рекомендованный тариф", () => {
        expect(
            getOrderHourlyDisplay({
                serviceDetails: recommendedDetails,
            })
        ).toEqual({
            source: "recommended",
            firstHour: 3350,
            nextHour: 2800,
            minimumHours: 1,
        });
    });

    test("показывает согласованный тариф вместо рекомендации", () => {
        expect(
            getOrderHourlyDisplay({
                serviceDetails: recommendedDetails,
                hourlyAgreement: agreement,
            })
        ).toEqual({
            source: "agreed",
            firstHour: 3500,
            nextHour: 2900,
            minimumHours: 1,
        });
    });

    test("поддерживает JSON-строку параметров", () => {
        expect(
            getOrderHourlyDisplay({
                serviceDetails:
                    JSON.stringify(recommendedDetails),
            })?.firstHour
        ).toBe(3350);
    });

    test("поддерживает JSON-строку соглашения", () => {
        expect(
            getOrderHourlyDisplay({
                hourlyAgreement:
                    JSON.stringify(agreement),
            })?.nextHour
        ).toBe(2900);
    });

    test("не показывает тариф для экспресс-заказа", () => {
        expect(
            getOrderHourlyDisplay({
                express: true,
                serviceDetails: recommendedDetails,
            })
        ).toBeNull();
    });

    test("обычный заказ без почасовых условий", () => {
        expect(
            getOrderHourlyDisplay({
                proposedSum: 2500,
            })
        ).toBeNull();
    });

    test("некорректное соглашение не заменяется рекомендацией", () => {
        expect(
            getOrderHourlyDisplay({
                hourlyAgreement: {},
                serviceDetails: recommendedDetails,
            })
        ).toBeNull();
    });

    test("не показывает отрицательные ставки", () => {
        expect(
            getOrderHourlyDisplay({
                serviceDetails: {
                    ...recommendedDetails,
                    pricingNextHourPrice: -100,
                },
            })
        ).toBeNull();
    });

    test("отсутствующий тариф не отображается как ноль", () => {
        expect(
            getOrderHourlyDisplay({
                serviceDetails: {
                    ...recommendedDetails,
                    pricingFirstHourPrice: null,
                },
            })
        ).toBeNull();
    });

    test("не падает при повреждённом JSON", () => {
        expect(
            getOrderHourlyDisplay({
                serviceDetails: "{invalid",
            })
        ).toBeNull();
    });

    test("поддерживает минимальное время полтора часа", () => {
        expect(
            getOrderHourlyDisplay({
                hourlyAgreement: {
                    ...agreement,
                    minimumHours: 1.5,
                },
            })?.minimumHours
        ).toBe(1.5);
    });
});
