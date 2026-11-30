/* CargoCamp — shared location validation */

export function parseLocationCoordinates(rawLat, rawLng) {
    const isMissing = (value) =>
        value === null ||
        value === undefined ||
        (typeof value === "string" && value.trim() === "");

    if (isMissing(rawLat) || isMissing(rawLng)) {
        return null;
    }

    if (
        !["number", "string"].includes(typeof rawLat) ||
        !["number", "string"].includes(typeof rawLng)
    ) {
        return null;
    }

    const latitude = Number(rawLat);
    const longitude = Number(rawLng);

    if (
        !Number.isFinite(latitude) ||
        !Number.isFinite(longitude) ||
        Math.abs(latitude) > 90 ||
        Math.abs(longitude) > 180 ||
        (latitude === 0 && longitude === 0)
    ) {
        return null;
    }

    return { latitude, longitude };
}
