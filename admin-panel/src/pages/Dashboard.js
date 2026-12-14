import React, { useEffect, useState } from "react";
import api from "../utils/axiosInstance";
import { Link } from "react-router-dom";
import "../styles/Dashboard.css";
import {
    FiUsers, FiClipboard, FiMessageCircle,
    FiUserCheck, FiShield, FiUserX,
    FiChevronRight, FiBriefcase, FiAlertCircle,
} from "react-icons/fi";

function Dashboard() {
    const [deletionCount, setDeletionCount] = useState(null);

    useEffect(() => {
        let active = true;

        function refreshCount() {
            api.get("/admin/account-deletion", {
                params: { limit: 1 },
            }).then(({ data }) => {
                if (active) {
                    setDeletionCount(
                        Number(data.summary?.requested) || 0
                    );
                }
            }).catch(() => {
                if (active) setDeletionCount(null);
            });
        }

        refreshCount();

        const timer = setInterval(refreshCount, 60000);

        return () => {
            active = false;
            clearInterval(timer);
        };
    }, []);

    return (
        <div className="dashboard-page">
            <div className="dashboard-container">
                <h1 className="dashboard-title">
                    Панель администратора
                </h1>

                <section className="dashboard-workspace">
                    <div className="dashboard-workspace-title">
                        <FiBriefcase aria-hidden="true" />
                        <h2>Мои задачи</h2>
                    </div>
                    <p>
                        Рабочее пространство будет доступно
                        после подключения системы задач.
                    </p>
                </section>

                <nav className="dashboard-nav">
                    <h2 className="dashboard-section-title">
                        Требуют внимания
                    </h2>

                    <ul className="dashboard-attention">
                        <li>
                            <Link to="/orders">
                                <span className="dashboard-icon red">
                                    <FiAlertCircle />
                                </span>
                                <span className="dashboard-label">
                                    Споры
                                    <small>В разделе заказов</small>
                                </span>
                                <FiChevronRight />
                            </Link>
                        </li>

                        <li>
                            <Link to="/support">
                                <span className="dashboard-icon cyan">
                                    <FiMessageCircle />
                                </span>
                                <span className="dashboard-label">
                                    Поддержка
                                </span>
                                <FiChevronRight />
                            </Link>
                        </li>

                        <li>
                            <Link to="/identity">
                                <span className="dashboard-icon blue">
                                    <FiUserCheck />
                                </span>
                                <span className="dashboard-label">
                                    Проверка личности
                                </span>
                                <FiChevronRight />
                            </Link>
                        </li>

                        <li>
                            <Link to="/benefits">
                                <span className="dashboard-icon green">
                                    <FiShield />
                                </span>
                                <span className="dashboard-label">
                                    Проверка льгот
                                </span>
                                <FiChevronRight />
                            </Link>
                        </li>

                        <li>
                            <Link
                                to="/account-deletion"
                                aria-label={
                                    "Удаление аккаунтов" +
                                    (deletionCount > 0
                                        ? ` (${deletionCount})`
                                        : "")
                                }
                            >
                                <span className="dashboard-icon purple">
                                    <FiUserX />
                                </span>
                                <span className="dashboard-label">
                                    Удаление аккаунтов
                                </span>
                                {deletionCount !== null && (
                                    <strong className={
                                        "dashboard-task-count" +
                                        (deletionCount > 0 ? " pending" : "")
                                    }>
                                        {deletionCount}
                                    </strong>
                                )}
                                <FiChevronRight />
                            </Link>
                        </li>
                    </ul>

                    <h2 className="dashboard-section-title">
                        Управление
                    </h2>

                    <ul className="dashboard-grid">
                        <li>
                            <Link to="/users">
                                <span className="dashboard-icon blue">
                                    <FiUsers />
                                </span>
                                Пользователи
                            </Link>
                        </li>

                        <li>
                            <Link to="/orders">
                                <span className="dashboard-icon purple">
                                    <FiClipboard />
                                </span>
                                Заказы
                            </Link>
                        </li>
                    </ul>
                </nav>
            </div>
        </div>
    );
}

export default Dashboard;