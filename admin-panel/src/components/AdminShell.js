import React, { useEffect, useRef, useState } from "react";
import { NavLink, useLocation } from "react-router-dom";
import {
    FiMenu, FiX, FiHome, FiUsers,
    FiClipboard, FiMessageCircle,
    FiUserCheck, FiShield, FiUserX,
    FiLogOut,
} from "react-icons/fi";
import AdminNotificationBell from "./AdminNotificationBell";
import { logoutAdminSession } from "../utils/adminSession";
import "../styles/AdminShell.css";

const sections = [
    { title: "Главная", path: "/dashboard", Icon: FiHome },
    {
        title: "Мои задачи",
        path: "/tasks",
        Icon: FiClipboard,
    },
    { title: "Пользователи", path: "/users", Icon: FiUsers },
    { title: "Заказы", path: "/orders", Icon: FiClipboard },
    { title: "Поддержка", path: "/support", Icon: FiMessageCircle },
    { title: "Проверка личности", path: "/identity", Icon: FiUserCheck },
    { title: "Проверка льгот", path: "/benefits", Icon: FiShield },
    { title: "Удаление аккаунтов", path: "/account-deletion", Icon: FiUserX },
];

export default function AdminShell({ children }) {
    const location = useLocation();
    const [menuOpen, setMenuOpen] = useState(false);
    const [loggingOut, setLoggingOut] = useState(false);
    const menuButton = useRef(null);

    useEffect(() => {
        setMenuOpen(false);
    }, [location.pathname]);

    useEffect(() => {
        if (!menuOpen) return;

        function onKeyDown(event) {
            if (event.key === "Escape") {
                setMenuOpen(false);
                menuButton.current?.focus();
            }
        }

        document.addEventListener("keydown", onKeyDown);

        return () => {
            document.removeEventListener("keydown", onKeyDown);
        };
    }, [menuOpen]);

    async function handleLogout() {
        if (loggingOut) return;
        if (!window.confirm("Выйти из аккаунта?")) return;

        setLoggingOut(true);

        try {
            await logoutAdminSession();
        } catch {
            window.alert("Не удалось завершить сессию");
        } finally {
            setLoggingOut(false);
        }
    }

    return (
        <div className={`cc-admin-shell ${menuOpen ? "menu-open" : ""}`}>
            {menuOpen && (
                <button
                    className="cc-admin-overlay"
                    aria-label="Закрыть меню"
                    onClick={() => setMenuOpen(false)}
                />
            )}

            <aside className="cc-admin-sidebar" id="cc-admin-sidebar">
                <div className="cc-admin-sidebar-brand">
                    <div>
                        <strong>CargoCamp</strong>
                        <span>Администратор</span>
                    </div>

                    <button
                        className="cc-admin-close"
                        aria-label="Свернуть меню"
                        onClick={() => setMenuOpen(false)}
                    >
                        <FiX />
                    </button>
                </div>

                <nav aria-label="Основное меню" className="cc-admin-menu">
                    {sections.map(({ title, path, Icon }) => (
                        <NavLink
                            key={path}
                            to={path}
                            end={path === "/dashboard"}
                            onClick={() => setMenuOpen(false)}
                        >
                            <Icon aria-hidden="true" />
                            <span>{title}</span>
                        </NavLink>
                    ))}
                </nav>

                <div className="cc-admin-sidebar-footer">
                    <button
                        onClick={handleLogout}
                        disabled={loggingOut}
                        className="cc-admin-logout"
                    >
                        <FiLogOut aria-hidden="true" />
                        {loggingOut ? "Выходим..." : "Выйти из аккаунта"}
                    </button>
                </div>
            </aside>

            <div className="cc-admin-main">
                <header className="cc-admin-header">
                    <button
                        ref={menuButton}
                        className="cc-admin-menu-button"
                        aria-label="Открыть меню"
                        aria-controls="cc-admin-sidebar"
                        aria-expanded={menuOpen}
                        onClick={() => setMenuOpen(value => !value)}
                    >
                        <FiMenu />
                    </button>

                    <div className="cc-admin-header-brand">
                        <strong>CargoCamp</strong>
                        <span>Центр управления</span>
                    </div>

                    <AdminNotificationBell />
                </header>

                <div className="cc-admin-content">
                    {children}
                </div>
            </div>
        </div>
    );
}
