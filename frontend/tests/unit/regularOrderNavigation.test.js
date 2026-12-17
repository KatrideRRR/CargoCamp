import {
    getOrderCoordinates,
} from "../../src/utils/orderNavigation";

const pickup = {
    latitude: 44.9521,
    longitude: 34.1024,
};

const destination = {
    latitude: 44.97,
    longitude: 34.13,
};

const order = {
    id: 100,
    address: "Адрес отправления",
    coordinates: "44.9521,34.1024",
    serviceDetails: {
        destinationAddress: "Адрес назначения",
        destinationCoordinates: {
            lat: 44.97,
            lng: 34.13,
        },
    },
};

function regularTarget(value, target) {
    return getOrderCoordinates(value, {
        orderType: "regular",
        target,
    });
}

describe("Regular order navigation", () => {
    test("point A uses pickup coordinates", () => {
        expect(regularTarget(order, "A"))
            .toEqual(pickup);
    });

    test("point B uses destination coordinates", () => {
        expect(regularTarget(order, "B"))
            .toEqual(destination);
    });

    test("automatic navigation retains pickup", () => {
        expect(regularTarget(order, "auto"))
            .toEqual(pickup);
    });

    test("supports JSON service details", () => {
        expect(regularTarget({
            ...order,
            serviceDetails: JSON.stringify(
                order.serviceDetails
            ),
        }, "B")).toEqual(destination);
    });

    test("supports legacy destination coordinate key", () => {
        expect(regularTarget({
            ...order,
            serviceDetails: {
                destinationAddressCoordinates: {
                    lat: 44.97,
                    lng: 34.13,
                },
            },
        }, "B")).toEqual(destination);
    });

    test("supports top-level destination coordinates", () => {
        expect(regularTarget({
            ...order,
            serviceDetails: {},
            destinationCoordinates: "44.97,34.13",
        }, "B")).toEqual(destination);
    });

    test("missing destination never falls back to pickup", () => {
        expect(regularTarget({
            ...order,
            serviceDetails: {},
        }, "B")).toBeNull();
    });

    test("missing pickup never falls back to destination", () => {
        expect(regularTarget({
            ...order,
            coordinates: null,
        }, "A")).toBeNull();
    });

    test("invalid coordinates are rejected", () => {
        for (const coordinates of [
            { lat: null, lng: null },
            { lat: 0, lng: 0 },
            { lat: 100, lng: 34 },
            { lat: 44, lng: 200 },
            "invalid",
        ]) {
            expect(regularTarget({
                ...order,
                serviceDetails: {
                    destinationCoordinates: coordinates,
                },
            }, "B")).toBeNull();
        }
    });

    test("malformed service details do not crash navigation", () => {
        expect(regularTarget({
            ...order,
            serviceDetails: "{invalid",
        }, "A")).toEqual(pickup);

        expect(regularTarget({
            ...order,
            serviceDetails: "{invalid",
        }, "B")).toBeNull();
    });

    test("single-address orders retain existing navigation", () => {
        expect(regularTarget({
            coordinates: order.coordinates,
        }, "auto")).toEqual(pickup);
    });

    test("express pickup navigation remains unchanged", () => {
        expect(getOrderCoordinates({
            fromLat: 44.9521,
            fromLng: 34.1024,
            toLat: 44.97,
            toLng: 34.13,
            status: "accepted",
        }, {
            orderType: "express",
            target: "auto",
        })).toEqual(pickup);
    });

    test("express destination navigation remains unchanged", () => {
        expect(getOrderCoordinates({
            fromLat: 44.9521,
            fromLng: 34.1024,
            toLat: 44.97,
            toLng: 34.13,
            status: "in_progress",
        }, {
            orderType: "express",
            target: "auto",
        })).toEqual(destination);
    });
});
