import React from "react";

import {
    Star,
    Bell,
    Paintbrush,
    Rocket,
    Check,
} from "lucide-react";

export const PROMOTION_PRICES = {
    highlight: 50,
    recommended: 100,
    push: 150,
};

const options = [
    {
        id: "highlight",

        label: "Выделить цветом",

        description:
            "Заказ будет заметнее в общем списке",

        icon: Paintbrush,
    },

    {
        id: "recommended",

        label: "Рекомендуемый заказ",

        description:
            "Дополнительная видимость для исполнителей",

        icon: Star,
    },

    {
        id: "push",

        label: "Push-уведомление исполнителям",

        description:
            "Подходящие исполнители получат уведомление",

        icon: Bell,
    },
];

export default function PromotionOptions({
                                             value,
                                             onChange,
                                         }) {
    const safeValue = {
        highlight: Boolean(value?.highlight),
        recommended: Boolean(value?.recommended),
        push: Boolean(value?.push),
    };

    const total = Object.entries(safeValue)
        .reduce(
            (sum, [key, enabled]) =>
                enabled
                    ? sum + PROMOTION_PRICES[key]
                    : sum,
            0
        );

    const toggle = (id) => {
        onChange((previous) => ({
            highlight:
                Boolean(previous?.highlight),

            recommended:
                Boolean(previous?.recommended),

            push:
                Boolean(previous?.push),

            [id]:
                !previous?.[id],
        }));
    };

    return (
        <div className="promoOptions cc-task-promotion">

            <div className="cc-task-promotion__header">

                <Rocket
                    size={25}
                    strokeWidth={1.8}
                    aria-hidden="true"
                />

                <div>

                    <strong>
                        Хотите быстрее найти исполнителя?
                    </strong>

                    <small>
                        Привлеките больше внимания к заказу
                    </small>

                </div>

            </div>

            <div className="promoOptionsList">

                {options.map((option) => {
                    const OptionIcon =
                        option.icon;

                    const checked =
                        safeValue[option.id];

                    return (
                        <label
                            key={option.id}

                            className={
                                "promoOption cc-task-promotion__option" +
                                (checked ? " active" : "")
                            }
                        >
                            <input
                                type="checkbox"

                                checked={checked}

                                aria-label={option.label}

                                onChange={() =>
                                    toggle(option.id)
                                }
                            />

                            <OptionIcon
                                size={21}
                                strokeWidth={1.8}
                                aria-hidden="true"
                            />

                            <span className="cc-task-action-text">

                                <strong>
                                    {option.label}
                                </strong>

                                <small>
                                    {option.description}
                                </small>

                            </span>

                            <strong className="cc-task-promotion__price">
                                {PROMOTION_PRICES[option.id]} ₽
                            </strong>

                            <span
                                className="cc-task-promotion__check"
                                aria-hidden="true"
                            >
                                {checked && (
                                    <Check size={14} />
                                )}
                            </span>

                        </label>
                    );
                })}

            </div>

            <div className="cc-task-promotion__total">

                <span>
                    {total > 0
                        ? "Выбрано продвижение"
                        : "Можно опубликовать бесплатно"}
                </span>

                <strong>
                    {total} ₽
                </strong>

            </div>

        </div>
    );
}