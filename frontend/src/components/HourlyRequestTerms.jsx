import React from "react";

import {
    formatHourlyMoney,
} from "../utils/hourlyRequestQuote";

import "../styles/HourlyRequestTerms.css";

export default function HourlyRequestTerms({
    agreement,
    accepted = false,
    onAcceptedChange,
    disabled = false,
}) {
    if (!agreement) {
        return null;
    }

    const minimumPrice =
        agreement.agreedMinimumPriceKopecks;

    const nextHourPrice =
        agreement.nextHourPriceKopecks;

    const halfHourPrice =
        Math.ceil(nextHourPrice / 2);

    const formatHours = value =>
        Number(value).toLocaleString(
            "ru-RU",
            {
                maximumFractionDigits: 1,
            }
        );

    return (
        <section
            className="cc-hourly-terms"
            aria-label="Условия почасовой оплаты"
        >
            <div className="cc-hourly-terms__hero">
                <span>
                    Стоимость минимального периода
                </span>

                <strong>
                    {formatHourlyMoney(minimumPrice)}
                </strong>

                <small>
                    За {formatHours(
                        agreement.minimumHours
                    )} ч работы
                </small>
            </div>

            <div className="cc-hourly-terms__details">
                <div className="cc-hourly-terms__row">
                    <span>Минимальное время</span>

                    <strong>
                        {formatHours(
                            agreement.minimumHours
                        )} ч
                    </strong>
                </div>

                <div className="cc-hourly-terms__row">
                    <span>Дополнительный час</span>

                    <strong>
                        {formatHourlyMoney(nextHourPrice)}
                    </strong>
                </div>

                <div className="cc-hourly-terms__row">
                    <span>Дополнительные 30 минут</span>

                    <strong>
                        {formatHourlyMoney(halfHourPrice)}
                    </strong>
                </div>
            </div>

            <p className="cc-hourly-terms__notice">
                Минимальная стоимость оплачивается
                полностью. Время сверх минимального
                периода округляется вверх до 30 минут.
                Итоговую сумму рассчитает сервер
                при завершении работы.
            </p>

            {nextHourPrice % 2 !== 0 && (
                <small className="cc-hourly-terms__rounding">
                    Доплата за всё дополнительное время
                    округляется до копейки один раз.
                </small>
            )}

            {typeof onAcceptedChange === "function" && (
                <label className="cc-hourly-terms__consent">
                    <input
                        type="checkbox"
                        checked={accepted}
                        disabled={disabled}
                        onChange={event =>
                            onAcceptedChange(
                                event.target.checked
                            )
                        }
                    />

                    <span>
                        Согласен с условиями
                        почасовой оплаты
                    </span>
                </label>
            )}
        </section>
    );
}
