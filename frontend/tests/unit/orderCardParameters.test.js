import {
    getOrderServiceDetails,
} from "../../src/utils/orderServiceDetails";

describe("Параметры карточки заказа", () => {
    test("показывает количество грузчиков, этаж и лифт", () => {
        const result = getOrderServiceDetails({
            serviceDetails: {
                helpers: 2,
                floor: 3,
                elevator: false,
            },
            formConfig: {
                fields: [
                    {
                        key: "helpers",
                        label: "Количество грузчиков",
                        type: "number",
                    },
                    {
                        key: "floor",
                        label: "Этаж",
                        type: "number",
                    },
                    {
                        key: "elevator",
                        label: "Лифт",
                        type: "boolean",
                    },
                ],
            },
        });

        expect(result.rows).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    label: "Количество грузчиков",
                    value: "2",
                }),
                expect.objectContaining({
                    label: "Этаж",
                    value: "3",
                }),
                expect.objectContaining({
                    label: "Лифт",
                    value: "Нет",
                }),
            ])
        );
    });

    test("сохраняет нулевое количество грузчиков", () => {
        const result = getOrderServiceDetails({
            serviceDetails: {
                helpers: 0,
            },
            formConfig: {
                fields: [{
                    key: "helpers",
                    label: "Количество грузчиков",
                    type: "number",
                }],
            },
        });

        expect(result.rows[0].value).toBe("0");
    });

    test("адрес назначения доступен без конфигурации", () => {
        const result = getOrderServiceDetails({
            serviceDetails: {
                destinationAddress: "Адрес Б",
            },
        });

        expect(result.rows).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    value: "Адрес Б",
                    type: "address",
                }),
            ])
        );
    });

    test("не показывает служебные объекты", () => {
        const result = getOrderServiceDetails({
            serviceDetails: {
                coordinates: {
                    lat: 44,
                    lng: 34,
                },
            },
            formConfig: {
                fields: [{
                    key: "coordinates",
                    label: "Координаты",
                    type: "text",
                }],
            },
        });

        expect(result.rows).toHaveLength(0);
    });

    test("отсутствующая рекомендация не превращается в ноль", () => {
        const result = getOrderServiceDetails({
            serviceDetails: {
                recommendedPrice: null,
                recommendedPriceMin: null,
                recommendedPriceMax: null,
            },
        });

        expect(result.recommendedPrice).toBeNull();
        expect(result.hasRecommendedRange).toBe(false);
    });
});
