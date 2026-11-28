import React, { useEffect, useState } from "react";
import { ShieldCheck, ShieldAlert } from "lucide-react";
import axiosInstance from "../utils/axiosInstance";
import { Button } from "./ui";

import "../styles/PepStatusPanel.css";

export default function PepStatusPanel() {
    const [data, setData] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [reload, setReload] = useState(0);

    useEffect(() => {
        let cancelled = false;

        async function load() {
            setLoading(true);
            setError("");

            try {
                const response = await axiosInstance.get(
                    "/contracts/signing/pep-status"
                );

                if (!response.data?.success) {
                    throw new Error(
                        "Не удалось получить статус подписи"
                    );
                }

                if (!cancelled) {
                    setData(response.data);
                }
            } catch (requestError) {
                if (!cancelled) {
                    setData(null);
                    setError(
                        requestError.response?.data?.message ||
                        "Не удалось проверить статус ПЭП"
                    );
                }
            } finally {
                if (!cancelled) {
                    setLoading(false);
                }
            }
        }

        load();

        return () => {
            cancelled = true;
        };
    }, [reload]);

    if (loading) {
        return (
            <div className="cc-pep-status">
                Проверяем статус электронной подписи…
            </div>
        );
    }

    if (error || !data) {
        return (
            <div className="cc-pep-status">
                <p role="alert">{error}</p>

                <Button
                    fullWidth
                    variant="secondary"
                    onClick={() => setReload(value => value + 1)}
                >
                    Повторить проверку
                </Button>
            </div>
        );
    }

    return (
        <section
            className={
                "cc-pep-status" +
                (data.active ? " is-active" : "")
            }
        >
            <div className="cc-pep-status__heading">
                <div className="cc-pep-status__icon">
                    {data.active
                        ? <ShieldCheck size={30} />
                        : <ShieldAlert size={30} />}
                </div>

                <div>
                    <strong>
                        {data.active
                            ? "ПЭП активирована"
                            : "ПЭП не активирована"}
                    </strong>

                    <small>
                        {data.active
                            ? "Можно подписывать документы"
                            : "Требуется первоначальное подтверждение"}
                    </small>
                </div>
            </div>

            <div className="cc-pep-status__row">
                <span>Проверка личности</span>

                <strong>
                    {data.identityVerified
                        ? "Подтверждена"
                        : "Не подтверждена"}
                </strong>
            </div>

            <div className="cc-pep-status__row">
                <span>Правила ПЭП</span>

                <strong>
                    {data.accepted
                        ? "Приняты"
                        : "Не приняты"}
                </strong>
            </div>

            {data.maskedPhone && (
                <div className="cc-pep-status__row">
                    <span>Телефон</span>
                    <strong>{data.maskedPhone}</strong>
                </div>
            )}

            <div className="cc-pep-status__row">
                <span>Редакция правил</span>
                <strong>{data.policyVersion}</strong>
            </div>

            {data.active && data.expiresAt && (
                <div className="cc-pep-status__row">
                    <span>Действует до</span>

                    <strong>
                        {new Date(data.expiresAt)
                            .toLocaleDateString("ru-RU")}
                    </strong>
                </div>
            )}

            {!data.active && (
                <p>
                    {!data.enabled
                        ? "Электронное подписание временно недоступно."
                        : !data.identityVerified
                            ? "Для подключения ПЭП подтвердите личность."
                            : !data.phoneAvailable
                                ? "Необходимо привязать номер телефона."
                                : !data.accepted
                                    ? "Ознакомьтесь и примите правила ПЭП."
                                    : "Для активации подпишите первый документ с подтверждением по SMS."}
                </p>
            )}

            <button
                type="button"
                className="cc-pep-status__refresh"
                onClick={() => setReload(value => value + 1)}
            >
                Обновить статус
            </button>
        </section>
    );
}
