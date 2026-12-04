import React from "react";

import {
    getOrderCardRoute,
} from "../utils/orderCardRoute";

import OrderHourlyTariff
    from "./OrderHourlyTariff";

import OrderCardParameters
    from "./OrderCardParameters";

import {
    formatOrderDisplayPrice,
} from "../utils/orderDisplayPrice";

import {
    getOrderHourlyDisplay,
} from "../utils/orderHourlyDisplay";

import {
    MapPin,
    Clock3,
    Zap,
    ChevronRight,
    Camera,
    Star,
    Banknote,
    ShieldCheck,
    CreditCard,
} from "lucide-react";

import {
    orderHasSocialDiscount,
    getSocialCommissionPreview,
} from "../utils/socialCommissionPreview";

const formatMoney = (value) => {
    const number = Number(value);

    if (!Number.isFinite(number)) {
        return "—";
    }

    return `${number.toLocaleString("ru-RU")} ₽`;
};

export default function AvailableOrderCard({
                                               order,
                                               creator = {},
                                               userId,
                                               serviceName,
                                               timing,
                                               onOpen,
                                           }) {
    const isExpress = Boolean(order.express);

    const expressType = String(
        order.expressType || ""
    ).trim().toLowerCase();

    const isTaxi = isExpress && expressType === "taxi";
    const isCourier = isExpress && expressType === "courier";

    const cardRoute = getOrderCardRoute(order);

    const hourlyTariff =
        getOrderHourlyDisplay(order);

    const isCreator =
        Number(order.creatorId) === Number(userId);

    const displayId = isExpress
        ? order.expressId
        : order.id;

    const commission =
        getSocialCommissionPreview(order);

    const hasSocialDiscount =
        commission !== null &&
        orderHasSocialDiscount(order, creator);

    const commissionAmount = commission
        ? hasSocialDiscount
            ? commission.discountedRubles
            : commission.baseRubles
        : null;

    const originalCommissionAmount =
        commission === null
            ? null
            : isExpress
                ? commission.baseRubles
                : 200;

    const hasCommissionDiscount =
        commissionAmount !== null &&
        originalCommissionAmount !== null &&
        commissionAmount < originalCommissionAmount;

    const payment = {
        cash: {
            title: "Наличными",
            Icon: Banknote,
        },
        guarantee: {
            title: "Гарантийная оплата",
            Icon: ShieldCheck,
        },
        installments: {
            title: "Рассрочка",
            Icon: CreditCard,
        },
    }[order.paymentType];

    const PaymentIcon = payment?.Icon;

    const hasImages =
        Array.isArray(order.images) &&
        order.images.length > 0;

    const description =
        typeof order.description === "string"
            ? order.description.trim()
            : "";

    const classes = [
        "order-card",
        "cc-available-order",
        order.is_recommended && "recommended",
        order.is_highlighted && "highlighted",
        isCreator && "my-order",
        isExpress && "express-order-card",
        isTaxi && "cc-order-taxi",
        isCourier && "cc-order-courier",
        hasSocialDiscount && "cc-order-social",
    ].filter(Boolean).join(" ");

    return (
        <li className={classes}>

            <button
                type="button"
                className="cc-available-order__button"
                aria-label={
                    `Открыть ${
                        isExpress ? "экспресс" : "заказ"
                    } №${displayId}`
                }
                onClick={() => onOpen(order)}
            >

                <div className="cc-available-order__top">

                    <span className="order-number">
                        {`Заказ №${displayId}`}
                    </span>

                    {isTaxi && (
                        <span className="cc-order-type cc-order-type--taxi">
                            Такси
                        </span>
                    )}

                    {isCourier && (
                        <span className="cc-order-type cc-order-type--courier">
                            Курьер
                        </span>
                    )}

                    {order.is_highlighted && !order.is_recommended && (
                        <span className="cc-order-type cc-order-type--highlighted">
                            Выделенный
                        </span>
                    )}

                    {order.is_recommended && (
                        <span className="cc-available-order__priority">
                            <Star size={14} />
                            В приоритете
                        </span>
                    )}

                    {isCreator && (
                        <span className="badge badge-my-order">
                            Мой заказ
                        </span>
                    )}

                </div>

                <div className="cc-available-order__service">
                    {serviceName}
                </div>

                <div className="cc-available-order__money">

                    <strong className="pay-price">
                        {isExpress
                            ? formatMoney(order.proposedSum)
                            : formatOrderDisplayPrice(order)}
                    </strong>

                    {!isCreator &&
                        commissionAmount !== null && (
                            <span className="cc-available-order__commission">

                                Комиссия{" "}
                                {hasCommissionDiscount && (
                                    <del className="cc-order-commission-original">
                                        {formatMoney(originalCommissionAmount)}
                                    </del>
                                )}
                                <strong className={
                                    hasCommissionDiscount
                                        ? "cc-order-commission-discounted"
                                        : "cc-order-commission-current"
                                }>
                                    {formatMoney(commissionAmount)}
                                </strong>

                            </span>
                        )}

                </div>

                {hourlyTariff && (
                    <small className="cc-order-card-price-caption">
                        {hourlyTariff.source === "agreed"
                            ? "Стоимость согласована"
                            : "Предложенная сумма заказчика"}
                    </small>
                )}

                <OrderHourlyTariff order={order} />

                {hasSocialDiscount && (
                    <span
                        className="badge badge-pensioner-order"
                        title={
                            `Комиссия исполнителя ` +
                            `${commission.discountedRubles} ₽ ` +
                            `вместо ${commission.baseRubles} ₽`
                        }
                    >
                        Льготная комиссия · −50%
                    </span>
                )}

                {description && (
                    <p className="cc-available-order__description">
                        {description}
                    </p>
                )}

                {!cardRoute && (
<div className="cc-available-order__address">

                    <MapPin
                        size={16}
                        aria-hidden="true"
                    />

                    <span>
                        {order.address || "Адрес не указан"}
                    </span>

                </div>
                )}

                <OrderCardParameters order={order} />

                <div className="cc-available-order__metadata">

                    {Number.isFinite(order._distance) && (
                        <span className="badge-distance">
                            {order._distance.toFixed(1)} км
                        </span>
                    )}

                    <span>

                        {isExpress ||
                        timing?.type === "asap" ? (
                            <Zap size={14} />
                        ) : (
                            <Clock3 size={14} />
                        )}

                        {isExpress
                            ? "Экспресс"
                            : timing?.value ||
                            "Время не указано"}

                    </span>

                    {hasImages && (
                        <span>

                            <Camera size={15} />

                            {order.images.length}

                        </span>
                    )}

                </div>

                {creator?.identityVerified === true && (
                    <span className="cc-order-verified-user">
                        <ShieldCheck
                            size={15}
                            aria-hidden="true"
                        />
                        Личность заказчика подтверждена
                    </span>
                )}

                <div className="cc-available-order__bottom">

                    <span className="cc-available-order__payment">

                        {PaymentIcon && (
                            <PaymentIcon
                                size={16}
                                aria-hidden="true"
                            />
                        )}

                        {payment?.title ||
                            "Способ оплаты не указан"}

                    </span>

                    <ChevronRight
                        size={20}
                        aria-hidden="true"
                    />

                </div>

            </button>

        </li>
    );
}