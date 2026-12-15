import React from "react";
import {
    FiArrowLeft, FiClipboard,
    FiAlertCircle, FiImage, FiActivity, FiMessageCircle, FiFileText,
} from "react-icons/fi";
import { useNavigate } from "react-router-dom";
import "../styles/AdminOrderDetailsLayout.css";

export default function AdminOrderDetailsNav({
    activeTab,
    onChange,
    express = false,
    onOpenChat,
}) {
    const navigate = useNavigate();

    const tabs = [
        {
            id: "data",
            title: "Данные",
            Icon: FiClipboard,
        },

        ...(!express ? [
            {
                id: "documents",
                title: "Документы",
                Icon: FiFileText,
            },

            ...(onOpenChat ? [{
                id: "chat",
                title: "Чат",
                Icon: FiMessageCircle,
            }] : []),
        ] : []),

        {
            id: "disputes",
            title: "Споры",
            Icon: FiAlertCircle,
        },

        ...(!express ? [{
            id: "photos",
            title: "Фото",
            Icon: FiImage,
        }] : []),

        {
            id: "logs",
            title: "Логи",
            Icon: FiActivity,
        },
    ];

    return (
        <div className="aod-navigation">
            <button
                type="button"
                className="aod-back"
                onClick={() => navigate(
                    express ? "/orders?type=express" : "/orders"
                )}
            >
                <FiArrowLeft aria-hidden="true" />
                К заказам
            </button>

            <nav
                className={`aod-tabs ${
                    express ? "aod-tabs-express" : "aod-tabs-regular"
                }`}
                aria-label="Разделы заказа"
            >
                {tabs.map(({ id, title, Icon }) => (
                    <button
                        key={id}
                        type="button"
                        aria-pressed={
                            id === "chat"
                                ? undefined
                                : activeTab === id
                        }
                        onClick={() => {
                            if (id === "chat") {
                                onOpenChat?.();
                            } else {
                                onChange(id);
                            }
                        }}
                    >
                        <Icon aria-hidden="true" />
                        {title}
                    </button>
                ))}
            </nav>
        </div>
    );
}
