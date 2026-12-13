import React, { useEffect, useState } from "react";
import api from "../utils/axiosInstance";
import { Link } from "react-router-dom";
import "../styles/Dashboard.css";
import AdminNotificationBell from "../components/AdminNotificationBell";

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
                <h1 className="dashboard-title">Панель администратора</h1>
                <AdminNotificationBell />

                <nav className="dashboard-nav">
                    <ul>
                        <li><Link to="/users">Пользователи</Link></li>
                        <li>
                            <Link to="/account-deletion">
                                Удаление аккаунтов
                                {deletionCount > 0
                                    ? ` (${deletionCount})`
                                    : ""}
                            </Link>
                        </li>
                        <li><Link to="/identity">Проверка личности</Link></li>
                        <li><Link to="/benefits">Проверка льгот</Link></li>
                        <li><Link to="/orders">Заказы</Link></li>
                        <li><Link to="/support">Поддержка</Link></li>
                    </ul>
                </nav>
            </div>
        </div>
    );
}

export default Dashboard;