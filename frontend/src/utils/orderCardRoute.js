import {
    getOrderServiceDetails,
} from "./orderServiceDetails";

export const ROUTE_DETAIL_KEYS = [
    "destinationAddress",
    "destination",
    "deliveryAddress",
    "endAddress",
    "dropoffAddress",
    "floorFrom",
    "floorTo",
    "elevatorFrom",
    "elevatorTo",
];

function addressText(value) {
    return typeof value === "string"
        ? value.trim()
        : "";
}

function floorText(value) {
    if (
        !["number", "string"].includes(typeof value) ||
        !String(value).trim()
    ) {
        return null;
    }

    const number = Number(value);

    if (!Number.isSafeInteger(number)) {
        return null;
    }

    return `${number}-й этаж`;
}

function elevatorText(value) {
    if (
        value === true ||
        value === 1 ||
        value === "1" ||
        value === "true"
    ) {
        return "Есть лифт";
    }

    if (
        value === false ||
        value === 0 ||
        value === "0" ||
        value === "false"
    ) {
        return "Без лифта";
    }

    return null;
}

function locationDetails(floor, elevator) {
    return [
        floorText(floor),
        elevatorText(elevator),
    ].filter(Boolean).join(" · ");
}

export function getOrderCardRoute(order) {
    if (!order || order.express) {
        return null;
    }

    const { details } =
        getOrderServiceDetails(order);

    const destination = [
        details.destinationAddress,
        details.destination,
        details.deliveryAddress,
        details.endAddress,
        details.dropoffAddress,
    ].map(addressText).find(Boolean) || "";

    const pickup = addressText(
        order.address
    );

    const pickupDetails =
        locationDetails(
            details.floorFrom,
            details.elevatorFrom
        );

    const destinationDetails =
        locationDetails(
            details.floorTo,
            details.elevatorTo
        );

    if (
        !destination &&
        !pickupDetails &&
        !destinationDetails
    ) {
        return null;
    }

    return {
        pickup,
        destination,
        pickupDetails,
        destinationDetails,
    };
}
