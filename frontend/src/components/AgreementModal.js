import React, { useEffect, useState } from "react";

import "../styles/AgreementModal.css";

export const CARD_BINDING_AGREEMENT_VERSION =
    "card-binding-v2";

export function isValidPaymentNotificationEmail(value) {
    const email = String(value || "").trim();

    return email.length <= 254 &&
        /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(email);
}

export const CardBindingAgreement = ({
                                         checked,
                                         onCheckedChange,
                                         disabled = false,
                                     }) => (
    <div className="cc-card-agreement">

        <div className="cc-card-agreement__body">
            <p>
                <small>Редакция 2.0</small>
            </p>

            <p>
                <strong>1. Назначение платежа:</strong> оплата через
                интернет-эквайринг применяется только для оплаты
                услуг сервиса CargoCamp: комиссия платформы,
                продвижение, Premium и погашение задолженности.
                {" "}
                <strong>
                    Оплата работ исполнителей онлайн не принимается.
                </strong>
            </p>

            <p>
                <strong>2. Комиссия сервиса:</strong>
            </p>

            <ul>
                <li>
                    Обычный заказ — <strong>200 ₽</strong>.
                    Рекомендованный заказ — 100 ₽.
                    Комиссия начисляется при назначении исполнителя
                    или активации забронированного заказа.
                </li>

                <li>
                    Такси и курьер — 10% стоимости заказа.
                    Комиссия начисляется при завершении заказа.
                </li>

                <li>
                    Для льготных заказов применяется скидка 50%
                    на соответствующую комиссию.
                </li>

                <li>
                    При действующем Premium комиссия сервиса
                    составляет 0 ₽.
                </li>
            </ul>

            <p>
                <strong>3. Продвижение заказа:</strong>
                {" "}
                <strong>50 ₽ / 100 ₽ / 150 ₽</strong>
                {" "}
                в зависимости от выбранной услуги.
                Оплата производится по инициативе пользователя.
            </p>

            <p>
                <strong>4. Premium:</strong>
            </p>

            <ul>
                <li>
                    Premium на 7 дней — <strong>2500 ₽</strong>.
                </li>

                <li>
                    Premium на 30 дней — <strong>9000 ₽</strong>.
                </li>

                <li>
                    Автоматическое продление не предусмотрено.
                    Каждая покупка инициируется пользователем.
                </li>
            </ul>

            <p>
                <strong>5. Сохранение карты и списания.</strong>
                {" "}
                Пользователь добровольно разрешает сохранение
                платёжных идентификаторов для будущих операций.
                Полные реквизиты карты обрабатываются банком.
                В CargoCamp отображается маска карты с последними
                четырьмя цифрами.
            </p>

            <p>
                При выборе карты для автосписаний пользователь
                разрешает списание комиссии при наступлении
                событий, указанных в пункте 2, а также оплату
                подтверждённых им платных услуг и задолженности.
                Списания производятся в рублях без повторного
                ввода реквизитов. Календарной периодичности нет.
            </p>

            <p>
                При невозможности списать комиссию её сумма
                учитывается как задолженность.
                Пользователь может погасить задолженность
                отдельно. Иные неоплаченные услуги не активируются.
            </p>

            <p>
                <strong>6. Отключение автосписаний.</strong>
                {" "}
                Пользователь вправе в любое время открыть
                раздел «Привязанные карты» в профиле,
                снять отметку выбранной карты или удалить её.
                Соглашение действует до его отзыва.
                Отключение автосписаний не отменяет ранее
                возникшую задолженность.
            </p>

            <p>
                <strong>7. Уведомления.</strong>
                {" "}
                Уведомления об успешных списаниях и изменениях
                условий соглашения направляются на указанный
                пользователем email.
            </p>

            <p>
                <strong>8. Возвраты.</strong>
                {" "}
                Возвраты рассматриваются в соответствии с
                законодательством, публичной офертой и фактически
                предоставленными услугами.
                Обращения: <strong>partner@cargocamp.ru</strong>.
            </p>
        </div>

        <label className="cc-card-agreement__check">
            <input
                type="checkbox"
                checked={checked}
                disabled={disabled}
                onChange={(event) =>
                    onCheckedChange(
                        event.target.checked
                    )
                }
            />

            <span>
                Я согласен с условиями списания средств
                за услуги сервиса CargoCamp, сохранения
                платёжных данных и обработки персональных
                данных в соответствии с политикой сервиса
            </span>
        </label>

    </div>
);

const AgreementModal = ({
                            isOpen,
                            onClose,
                            onAgree,
                        }) => {
    const [checked, setChecked] =
        useState(false);

    useEffect(() => {
        if (isOpen) {
            setChecked(false);
        }
    }, [isOpen]);

    if (!isOpen) return null;

    return (
        <div
            className="agreement-overlay"
            onClick={onClose}
        >
            <div
                className="agreement-modal"
                onClick={(event) =>
                    event.stopPropagation()
                }
            >
                <div className="agreement-head">

                    <h2 className="agreement-title">
                        Соглашение о списании средств
                    </h2>

                    <button
                        type="button"
                        className="agreement-close"
                        onClick={onClose}
                        aria-label="Закрыть"
                    >
                        ×
                    </button>

                </div>

                <CardBindingAgreement
                    checked={checked}
                    onCheckedChange={setChecked}
                />

                <button
                    type="button"
                    className="agreement-button"
                    disabled={!checked}
                    onClick={() => {
                        if (checked) {
                            onAgree();
                        }
                    }}
                >
                    Подтвердить
                </button>

            </div>
        </div>
    );
};

export default AgreementModal;