import React, { useMemo } from "react";

import OrderHourlyTariff
    from "./OrderHourlyTariff";

import {
    getOrderHourlyDisplay,
} from "../utils/orderHourlyDisplay";
import {
    getOrderServiceDetails,
} from "../utils/orderServiceDetails";

function formatMoney(value) {
    const number = Number(value);

    if (!Number.isFinite(number)) {
        return "—";
    }

    return (
        number.toLocaleString("ru-RU", {
            maximumFractionDigits: 0,
        }) + " ₽"
    );
}

function OrderServiceDetails({
                                 order,
                                 compact = false,
                             }) {
    const parsed = useMemo(
        () => getOrderServiceDetails(order),
        [order]
    );

    const {
        rows,
        recommendedPrice,
        recommendedPriceMin,
        recommendedPriceMax,
        hasRecommendedRange,
    } = parsed;

    const visibleRows = compact
        ? rows.slice(0, 4)
        : rows;

    const hiddenRowsCount =
        Math.max(
            0,
            rows.length -
            visibleRows.length
        );

    const hasAnything =
        getOrderHourlyDisplay(order) !== null ||
        rows.length > 0 ||
        recommendedPrice !== null ||
        hasRecommendedRange;

    if (
        order?.express ||
        !hasAnything
    ) {
        return null;
    }

    return (
        <div
            className={[
                "order-service-details",
                compact
                    ? "order-service-details--compact"
                    : "order-service-details--full",
            ].join(" ")}
        >
            <div className="order-service-details__head">
                <div>
                    <div className="order-service-details__title">
                        Детали услуги
                    </div>

                    {!compact && (
                        <div className="order-service-details__subtitle">
                            Параметры, указанные заказчиком
                        </div>
                    )}
                </div>

                {hasRecommendedRange && (
                    <div className="order-service-details__range">
                        <span>
                            Рекомендованный бюджет
                        </span>

                        <strong>
                            {formatMoney(
                                recommendedPriceMin
                            )}
                            {" – "}
                            {formatMoney(
                                recommendedPriceMax
                            )}
                        </strong>
                    </div>
                )}
            </div>

            <OrderHourlyTariff order={order} />

            {visibleRows.length > 0 && (
                <div className="order-service-details__grid">
                    {visibleRows.map((row) => (
                        <div
                            key={row.key}
                            className="order-service-detail"
                        >
                            <span className="order-service-detail__label">
                                {row.label}
                            </span>

                            <span className="order-service-detail__value">
                                {row.value}
                            </span>
                        </div>
                    ))}
                </div>
            )}

            {compact && hiddenRowsCount > 0 && (
                <div className="order-service-details__more">
                    Ещё параметров:{" "}
                    <b>{hiddenRowsCount}</b>
                </div>
            )}


        </div>
    );
}

export default OrderServiceDetails;