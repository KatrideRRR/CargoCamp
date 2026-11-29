function isOrderPriceLocked(order) {
    if (!order) {
        return true;
    }

    if (
        order.status === "completed" ||
        order.workEndedAt != null ||
        order.hourlySettlement != null ||
        order.settledPriceKopecks != null
    ) {
        return true;
    }

    let completedBy = order.completedBy;

    if (
        completedBy == null ||
        completedBy === ""
    ) {
        return false;
    }

    if (typeof completedBy === "string") {
        try {
            completedBy = JSON.parse(completedBy);
        } catch {
            // При повреждённых данных
            // изменение цены небезопасно.
            return true;
        }
    }

    if (!Array.isArray(completedBy)) {
        return true;
    }

    return completedBy.length > 0;
}

module.exports = {
    isOrderPriceLocked,
};
