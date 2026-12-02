import React from "react";

import {
    getOrderHourlyDisplay,
} from "../utils/orderHourlyDisplay";

import "../styles/OrderCardSummary.css";

function money(value) {
    return value.toLocaleString("ru-RU", {
        maximumFractionDigits: 2,
    }) + " ₽";
}

export default function OrderHourlyTariff({
    order,
}) {
    const tariff = getOrderHourlyDisplay(order);

    if (!tariff) {
        return null;
    }

    return (
        <div className="cc-order-hourly-tariff">

            <div className="cc-order-hourly-tariff__heading">
                <span>
                    {tariff.source === "agreed"
                        ? "Согласованный тариф"
                        : "Рекомендованный тариф"}
                </span>

                <small>
                    Минимум {tariff.minimumHours} ч
                </small>
            </div>

            <div className="cc-order-hourly-tariff__grid">

                <div>
                    <span>Первый час</span>

                    <strong>
                        {money(tariff.firstHour)}
                    </strong>
                </div>

                <div>
                    <span>Каждый следующий час</span>

                    <strong>
                        {money(tariff.nextHour)}/ч
                    </strong>
                </div>

            </div>

        </div>
    );
}
