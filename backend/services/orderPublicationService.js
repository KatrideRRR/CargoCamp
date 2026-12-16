function canPublishOrder(order) {
    if (
        !order?.id ||
        order.status !== "pending" ||
        order.paymentType === "guarantee" ||
        order.creatorHidden ||
        order.adminDeleted
    ) {
        return false;
    }

    const promotionCost =
        Number(order.promotionCost || 0);

    const promotionRequested =
        order.promotionRequested || {};

    const hasPromotion =
        promotionCost > 0 ||
        promotionRequested.highlight === true ||
        promotionRequested.recommended === true ||
        promotionRequested.push === true;

    if (
        hasPromotion &&
        !order.promotionPaidAt
    ) {
        return false;
    }

    return true;
}

async function publishPaidOrder({
                                    db,
                                    io,
                                    orderId,
                                }) {
    try {
        const order = await db.Order.findByPk(
            orderId,
            {
                include: [
                    {
                        model: db.Category,
                        as: "category",
                        attributes: ["id", "name"],
                    },
                    {
                        model: db.Subcategory,
                        as: "subcategory",
                        attributes: ["id", "name"],
                    },
                ],
            }
        );

        if (
            !canPublishOrder(order) ||
            !order.promotionPaidAt
        ) {
            return false;
        }
        io?.emit("orderUpdated");

        return true;
    } catch (error) {
        console.error(
            "Ошибка публикации оплаченного заказа:",
            error
        );

        return false;
    }
}

module.exports = {
    canPublishOrder,
    publishPaidOrder,
};