import React from "react";

import {
    getOrderServiceDetails,
} from "../utils/orderServiceDetails";

import "../styles/OrderCardSummary.css";

export default function OrderCardParameters({
    order,
}) {
    if (!order || order.express) {
        return null;
    }

    const { rows } =
        getOrderServiceDetails(order);

    const addresses = rows.filter(
        row => row.type === "address"
    );

    const parameters = rows.filter(
        row =>
            row.type !== "address" &&
            row.key !== "estimated_distance"
    );

    const visible = parameters.slice(0, 4);

    const remaining = Math.max(
        0,
        parameters.length - visible.length
    );

    const destination = addresses.find(
        row => row.value !== order.address
    );

    if (!visible.length && !destination) {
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

            {destination && (
                <div className="cc-order-card-parameters__destination">
                    <span>Куда</span>

                    <strong>
                        {destination.value}
                    </strong>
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
