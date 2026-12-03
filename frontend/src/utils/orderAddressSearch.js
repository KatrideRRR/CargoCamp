
export function getAddressSearchCenter(...candidates) {
    for (const candidate of candidates) {
        if (!candidate) continue;

        const lat = Array.isArray(candidate)
            ? candidate[0]
            : candidate.lat;

        const lng = Array.isArray(candidate)
            ? candidate[1]
            : candidate.lng;

        if (
            lat == null ||
            lng == null ||
            String(lat).trim() === "" ||
            String(lng).trim() === ""
        ) {
            continue;
        }

        const latitude = Number(lat);
        const longitude = Number(lng);

        if (
            Number.isFinite(latitude) &&
            Number.isFinite(longitude) &&
            Math.abs(latitude) <= 90 &&
            Math.abs(longitude) <= 180 &&
            !(latitude === 0 && longitude === 0)
        ) {
            return {
                lat: latitude,
                lng: longitude,
            };
        }
    }

    return null;
}

export function addressSearchRegion(center, query) {
    const point = getAddressSearchCenter(center);

    // Запрос с явно указанным населённым пунктом
    // не ограничиваем локальной областью.
    if (!point || String(query || "").includes(",")) {
        return "";
    }

    return (
        "&ll=" +
        encodeURIComponent(`${point.lng},${point.lat}`) +
        "&spn=0.8,0.5&rspn=0"
    );
}

function distanceScore(item, center) {
    const point = getAddressSearchCenter({
        lat: item.lat,
        lng: item.lng ?? item.lon,
    });

    if (!point) return Infinity;

    const radians = Math.PI / 180;

    const dLat = (point.lat - center.lat) * radians;
    const dLng = (point.lng - center.lng) * radians;

    return (
        Math.sin(dLat / 2) ** 2 +
        Math.cos(center.lat * radians) *
        Math.cos(point.lat * radians) *
        Math.sin(dLng / 2) ** 2
    );
}

export function sortNearbyAddresses(items, center, query) {
    const point = getAddressSearchCenter(center);

    if (
        !point ||
        !Array.isArray(items) ||
        String(query || "").includes(",")
    ) {
        return items;
    }

    return [...items].sort(
        (first, second) =>
            distanceScore(first, point) -
            distanceScore(second, point)
    );
}
