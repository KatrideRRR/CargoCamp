function asObject(value) {
    if (
        value &&
        typeof value === "object" &&
        !Array.isArray(value)
    ) {
        return value;
    }

    if (typeof value === "string") {
        try {
            const parsed = JSON.parse(value);

            return parsed &&
                typeof parsed === "object" &&
                !Array.isArray(parsed)
                ? parsed
                : {};
        } catch {
            return {};
        }
    }

    return {};
}

function positiveNumber(value) {
    if (
        !["number", "string"].includes(typeof value) ||
        !String(value).trim()
    ) {
        return null;
    }

    const number = Number(value);

    return Number.isFinite(number) && number > 0
        ? number
        : null;
}

function kopecksToRubles(value) {
    const number = positiveNumber(value);

    return number !== null &&
        Number.isSafeInteger(number)
        ? number / 100
        : null;
}

export function getOrderHourlyDisplay(order) {
    if (!order || order.express) {
        return null;
    }

    if (order.hourlyAgreement != null) {
        const agreement =
            asObject(order.hourlyAgreement);

        const firstHour = kopecksToRubles(
            agreement.firstHourPriceKopecks
        );

        const nextHour = kopecksToRubles(
            agreement.nextHourPriceKopecks
        );

        const minimumHours = positiveNumber(
            agreement.minimumHours
        );

        if (
            agreement.mode !== "hourly" ||
            firstHour === null ||
            nextHour === null ||
            minimumHours === null ||
            minimumHours < 1
        ) {
            return null;
        }

        return {
            source: "agreed",
            firstHour,
            nextHour,
            minimumHours,
        };
    }

    const details =
        asObject(order.serviceDetails);

    const firstHour = positiveNumber(
        details.pricingFirstHourPrice
    );

    const nextHour = positiveNumber(
        details.pricingNextHourPrice
    );

    const minimumHours = positiveNumber(
        details.pricingMinimumHours
    );

    if (
        firstHour === null ||
        nextHour === null ||
        minimumHours === null ||
        minimumHours < 1
    ) {
        return null;
    }

    return {
        source: "recommended",
        firstHour,
        nextHour,
        minimumHours,
    };
}
