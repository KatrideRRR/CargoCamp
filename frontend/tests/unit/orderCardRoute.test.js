import {
    getOrderCardRoute,
} from "../../src/utils/orderCardRoute";

import {
    getOrderServiceDetails,
} from "../../src/utils/orderServiceDetails";

const order = {
    address: "Адрес А",

    serviceDetails: {
        destinationAddress: "Адрес Б",
        helpersRequired: true,
        helpersCount: 2,
        floorFrom: 3,
        elevatorFrom: false,
        floorTo: 5,
        elevatorTo: true,
    },
};

describe("Маршрут карточки заказа", () => {
    test("группирует погрузку и разгрузку", () => {
        expect(
            getOrderCardRoute(order)
        ).toEqual({
            pickup: "Адрес А",
            destination: "Адрес Б",
            pickupDetails:
                "3-й этаж · Без лифта",
            destinationDetails:
                "5-й этаж · Есть лифт",
        });
    });

    test("работает с JSON-строкой параметров", () => {
        expect(
            getOrderCardRoute({
                ...order,
                serviceDetails:
                    JSON.stringify(order.serviceDetails),
            })
        ).toEqual(
            getOrderCardRoute(order)
        );
    });

    test("не подставляет отсутствующий этаж", () => {
        const route = getOrderCardRoute({
            address: "Адрес А",
            serviceDetails: {
                destinationAddress: "Адрес Б",
                floorFrom: null,
                elevatorFrom: null,
            },
        });

        expect(route.pickupDetails).toBe("");
        expect(route.destinationDetails).toBe("");
    });

    test("корректно отображает нулевой этаж", () => {
        const route = getOrderCardRoute({
            address: "Адрес А",
            serviceDetails: {
                floorFrom: 0,
                elevatorFrom: false,
            },
        });

        expect(route.pickupDetails)
            .toBe("0-й этаж · Без лифта");
    });

    test("поддерживает строковые значения лифта", () => {
        const route = getOrderCardRoute({
            ...order,
            serviceDetails: {
                ...order.serviceDetails,
                elevatorFrom: "false",
                elevatorTo: "1",
            },
        });

        expect(route.pickupDetails)
            .toContain("Без лифта");

        expect(route.destinationDetails)
            .toContain("Есть лифт");
    });

    test("не создаёт маршрут обычной услуги без параметров", () => {
        expect(
            getOrderCardRoute({
                address: "Адрес А",
            })
        ).toBeNull();
    });

    test("не изменяет карточки экспресс-заказов", () => {
        expect(
            getOrderCardRoute({
                ...order,
                express: true,
            })
        ).toBeNull();
    });

    test("не падает при повреждённых параметрах", () => {
        expect(
            getOrderCardRoute({
                address: "Адрес А",
                serviceDetails: "{invalid",
            })
        ).toBeNull();
    });

    test("параметры грузчиков доступны без formConfig", () => {
        const result =
            getOrderServiceDetails(order);

        expect(result.rows).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    key: "helpersCount",
                    value: "2",
                }),
                expect.objectContaining({
                    key: "floorFrom",
                    value: "3",
                }),
                expect.objectContaining({
                    key: "floorTo",
                    value: "5",
                }),
                expect.objectContaining({
                    key: "elevatorFrom",
                    value: "Нет",
                }),
                expect.objectContaining({
                    key: "elevatorTo",
                    value: "Да",
                }),
            ])
        );
    });

    test("не теряет нулевое количество грузчиков", () => {
        const result =
            getOrderServiceDetails({
                serviceDetails: {
                    helpersCount: 0,
                },
            });

        expect(result.rows).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    key: "helpersCount",
                    value: "0",
                }),
            ])
        );
    });
});
