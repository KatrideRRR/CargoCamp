import React from "react";

import {
    getOrderServiceDetails,
} from "../utils/orderServiceDetails";

import {
    getOrderCardRoute,
    ROUTE_DETAIL_KEYS,
} from "../utils/orderCardRoute";

import "../styles/OrderCardSummary.css";

export default function OrderCardParameters({
    order,
}) {
    if (!order || order.express) {
        return null;
    }

    const { rows } =
        getOrderServiceDetails(order);

    const route = getOrderCardRoute(order);

    const hasHelpersCount = rows.some(
        row => row.key === "helpersCount"
    );

    const parameters = rows.filter(row => {
        if (
            row.key === "helpersRequired" &&
            hasHelpersCount
        ) {
            return false;
        }

        if (
            route &&
            ROUTE_DETAIL_KEYS.includes(row.key)
        ) {
            return false;
        }

        return (
            row.key !== "estimated_distance" &&
            row.value !== order.address
        );
    });

    const visible = parameters.slice(0, 4);

    const remaining = Math.max(
        0,
        parameters.length - visible.length
    );

    if (!visible.length && !route) {
        return null;
    }

    return (
        <div className="cc-order-card-parameters">

            {visible.length > 0 && (
                <div className="cc-order-card-parameters__grid">

                    {visible.map(row => (
                        <div
                            key={row.key}
                            className="cc-order-card-parameters__item"
                        >
                            <span>{row.label}</span>
                            <strong>{row.value}</strong>
                        </div>
                    ))}

                </div>
            )}

            {route && (
                <div className="cc-order-card-route">

                    <div className="cc-order-card-route__row">

                        <span className="cc-order-card-route__marker">
                            А
                        </span>

                        <div className="cc-order-card-route__content">
                            <small>
                                {route.destination
                                    ? "Погрузка"
                                    : "Адрес выполнения"}
                            </small>

                            <strong>
                                {route.pickup ||
                                    "Адрес не указан"}
                            </strong>

                            {route.pickupDetails && (
                                <span>
                                    {route.pickupDetails}
                                </span>
                            )}
                        </div>

                    </div>

                    {(route.destination ||
                        route.destinationDetails) && (

                        <div className="cc-order-card-route__row">

                            <span className="cc-order-card-route__marker">
                                Б
                            </span>

                            <div className="cc-order-card-route__content">
                                <small>Разгрузка</small>

                                <strong>
                                    {route.destination ||
                                        "Адрес не указан"}
                                </strong>

                                {route.destinationDetails && (
                                    <span>
                                        {route.destinationDetails}
                                    </span>
                                )}
                            </div>

                        </div>
                    )}

                </div>
            )}

            {remaining > 0 && (
                <small className="cc-order-card-parameters__more">
                    Ещё параметров: {remaining}
                </small>
            )}

        </div>
    );
}
