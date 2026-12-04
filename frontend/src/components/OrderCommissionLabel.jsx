import React from "react";

import {
    getExecutorCommissionPreview,
} from "../utils/socialCommissionPreview";

const formatMoney = value =>
    `${Number(value).toLocaleString("ru-RU", {
        maximumFractionDigits: 2,
    })} ₽`;

export default function OrderCommissionLabel({
    order,
    creator,
    executorProfile,
}) {
    const commission = getExecutorCommissionPreview(
        order,
        creator,
        executorProfile
    );

    if (!commission) {
        return null;
    }

    return (
        <span className="cc-order-commission-label">
            <span>Комиссия</span>

            {commission.hasDiscount && (
                <del className="cc-order-commission-original">
                    {formatMoney(commission.originalRubles)}
                </del>
            )}

            <strong className={
                commission.hasDiscount ||
                commission.premiumActive
                    ? "cc-order-commission-discounted"
                    : "cc-order-commission-current"
            }>
                {formatMoney(commission.amountRubles)}
            </strong>

            {commission.premiumActive && (
                <small className="cc-order-commission-premium">
                    Premium
                </small>
            )}
        </span>
    );
}
