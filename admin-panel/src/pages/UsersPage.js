import { getAdminAccessToken } from "../utils/adminSession";
import React, { useEffect, useState } from "react";
import axios from "axios";
import "../styles/UsersPage.css";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
    FiSearch, FiUserPlus, FiChevronRight, FiArrowLeft,
    FiClipboard, FiStar, FiFolder, FiTruck,
    FiShield, FiUser,
} from "react-icons/fi";

const apiUrl = process.env.REACT_APP_API_URL;


function getVehicleReviewSnapshot(user) {
    return {
        vehicleBrand: user.vehicleBrand ?? null,
        vehicleModel: user.vehicleModel ?? null,
        vehicleColor: user.vehicleColor ?? null,
        vehiclePlate: user.vehiclePlate ?? null,
        vehicleYear: user.vehicleYear ?? null,
        vehiclePhoto: user.vehiclePhoto ?? null,
        vehicleVerificationStatus:
            user.vehicleVerificationStatus ?? null,
    };
}

function UsersPage() {
    const [users, setUsers] = useState([]);
    const [pepRecords, setPepRecords] = useState({});
    const [searchQuery, setSearchQuery] = useState("");
    const [filter, setFilter] = useState("all");
    const [activeTab, setActiveTab] = useState("profile");
    const [searchParams, setSearchParams] = useSearchParams();
    const [usersLoading, setUsersLoading] = useState(true);
    const [usersError, setUsersError] = useState("");

    const selectedId = searchParams.get("id");

    const selectedUser = users.find(
        user => String(user.id) === selectedId
    );
    const [profileSummary, setProfileSummary] = useState({});
    const [actionLoading, setActionLoading] = useState({});

    const [
        vehicleRejectUser,
        setVehicleRejectUser,
    ] = useState(null);

    const [
        vehicleRejectReason,
        setVehicleRejectReason,
    ] = useState("");

    const [
        vehicleActionLoading,
        setVehicleActionLoading,
    ] = useState({});

    const token = getAdminAccessToken();
    const navigate = useNavigate();

    const approveVehicle = async (user) => {
        if (!user?.id) return;

        const vehicleName = [
            user.vehicleBrand,
            user.vehicleModel,
        ]
            .filter(Boolean)
            .join(" ");

        const ok = window.confirm(
            `Подтвердить автомобиль ${vehicleName || ""} ${
                user.vehiclePlate || ""
            }?`
        );

        if (!ok) {
            return;
        }

        try {
            setVehicleActionLoading((prev) => ({
                ...prev,
                [user.id]: true,
            }));

            const res = await axios.put(
                `${apiUrl}/api/admin/users/${user.id}/vehicle-verification`,
                {
                    status: "verified",
                    expectedVehicle:
                        getVehicleReviewSnapshot(user),
                },
                {
                    headers: {
                        Authorization:
                            `Bearer ${token}`,
                    },
                }
            );

            const updated =
                res.data?.user || {};

            updateUserLocally(
                user.id,
                {
                    vehicleVerificationStatus:
                        updated.vehicleVerificationStatus ||
                        "verified",

                    vehicleVerificationNote:
                        updated.vehicleVerificationNote ??
                        null,
                }
            );
        } catch (error) {
            console.error(
                "Ошибка подтверждения автомобиля:",
                error
            );

            alert(
                error.response?.data?.message ||
                "Не удалось подтвердить автомобиль"
            );
        } finally {
            setVehicleActionLoading((prev) => ({
                ...prev,
                [user.id]: false,
            }));
        }
    };

    const openVehicleReject = (user) => {
        setVehicleRejectUser(user);
        setVehicleRejectReason("");
    };

    const closeVehicleReject = () => {
        setVehicleRejectUser(null);
        setVehicleRejectReason("");
    };

    const rejectVehicle = async () => {
        const user =
            vehicleRejectUser;

        if (!user?.id) {
            return;
        }

        const reason =
            vehicleRejectReason.trim();

        if (reason.length < 3) {
            alert(
                "Укажите причину отклонения"
            );
            return;
        }

        try {
            setVehicleActionLoading((prev) => ({
                ...prev,
                [user.id]: true,
            }));

            const res = await axios.put(
                `${apiUrl}/api/admin/users/${user.id}/vehicle-verification`,
                {
                    status: "rejected",
                    note: reason,
                    expectedVehicle:
                        getVehicleReviewSnapshot(user),
                },
                {
                    headers: {
                        Authorization:
                            `Bearer ${token}`,
                    },
                }
            );

            const updated =
                res.data?.user || {};

            updateUserLocally(
                user.id,
                {
                    vehicleVerificationStatus:
                        updated.vehicleVerificationStatus ||
                        "rejected",

                    vehicleVerificationNote:
                        updated.vehicleVerificationNote ||
                        reason,
                }
            );

            closeVehicleReject();
        } catch (error) {
            console.error(
                "Ошибка отклонения автомобиля:",
                error
            );

            alert(
                error.response?.data?.message ||
                "Не удалось отклонить автомобиль"
            );
        } finally {
            setVehicleActionLoading((prev) => ({
                ...prev,
                [user.id]: false,
            }));
        }
    };

    const removeVehicle = async (user) => {
        if (!user?.id) {
            return;
        }

        const vehicleName = [
            user.vehicleBrand,
            user.vehicleModel,
        ]
            .filter(Boolean)
            .join(" ");

        const ok = window.confirm(
            `Удалить автомобиль ${
                vehicleName || ""
            } ${
                user.vehiclePlate || ""
            } у пользователя ${
                user.username || user.phone || user.id
            }?`
        );

        if (!ok) {
            return;
        }

        try {
            setVehicleActionLoading((prev) => ({
                ...prev,
                [user.id]: true,
            }));

            await axios.delete(
                `${apiUrl}/api/admin/users/${user.id}/vehicle`,
                {
                    headers: {
                        Authorization:
                            `Bearer ${token}`,
                    },
                }
            );

            updateUserLocally(
                user.id,
                {
                    vehicleBrand: null,
                    vehicleModel: null,
                    vehicleColor: null,
                    vehiclePlate: null,
                    vehicleYear: null,
                    vehiclePhoto: null,

                    vehicleVerificationStatus:
                        "none",

                    vehicleVerificationNote:
                        null,
                }
            );
        } catch (error) {
            console.error(
                "Ошибка удаления автомобиля:",
                error
            );

            alert(
                error.response?.data?.message ||
                "Не удалось удалить автомобиль"
            );
        } finally {
            setVehicleActionLoading((prev) => ({
                ...prev,
                [user.id]: false,
            }));
        }
    };

    useEffect(() => {
        axios
            .get(`${apiUrl}/api/admin/users`, {
                headers: {
                    Authorization: `Bearer ${token}`,
                },
            })
            .then((response) => {
                setUsers(response.data);
                setUsersError("");
            })
            .catch((error) => {
                console.error(
                    "Ошибка загрузки пользователей",
                    error
                );
                setUsersError("Не удалось загрузить пользователей");
            })
            .finally(() => setUsersLoading(false));
    }, [token]);


    useEffect(() => {
        if (!token) return;

        axios.get(
            `${apiUrl}/api/admin/pep/enrollments`,
            {
                headers: {
                    Authorization: `Bearer ${token}`,
                },
            }
        ).then((response) => {
            const map = {};

            for (const record of response.data?.enrollments || []) {
                map[String(record.userId)] = record;
            }

            setPepRecords(map);
        }).catch((error) => {
            console.error("Не удалось загрузить ПЭП:", error);
        });
    }, [token]);


    useEffect(() => {
        if (!selectedId || !token) return;
        if (!/^[1-9][0-9]*$/.test(selectedId)) return;

        let active = true;

        const id = selectedId;

        setProfileSummary(previous => ({
            ...previous,
            [id]: null,
        }));

        axios.get(
            `${apiUrl}/api/admin/users/${id}/profile-summary`,
            {
                headers: {
                    Authorization: `Bearer ${token}`,
                },
            }
        ).then(({ data }) => {
            if (!active) return;

            if (
                !data.success ||
                !Number.isSafeInteger(data.completedOrders) ||
                !Number.isSafeInteger(data.totalOrders) ||
                !Number.isSafeInteger(data.reviewsCount)
            ) {
                throw new Error("Invalid profile summary");
            }

            setProfileSummary(previous => ({
                ...previous,
                [id]: data,
            }));
        }).catch(error => {
            if (!active) return;

            console.warn("[UserProfile] Summary unavailable", {
                status: error.response?.status,
                code: error.code,
            });

            setProfileSummary(previous => ({
                ...previous,
                [id]: { unavailable: true },
            }));
        });

        return () => {
            active = false;
        };
    }, [selectedId, token]);

    const updateUserLocally = (id, changes) => {
        setUsers((prev) =>
            prev.map((user) =>
                user.id === id
                    ? {
                        ...user,
                        ...changes,
                    }
                    : user
            )
        );

    };

    const setLoading = (id, action, value) => {
        const key = `${id}_${action}`;

        setActionLoading((prev) => ({
            ...prev,
            [key]: value,
        }));
    };

    const blockUser = async (id) => {
        try {
            await axios.put(
                `${apiUrl}/api/admin/users/${id}/block`,
                {},
                {
                    headers: {
                        Authorization: `Bearer ${token}`,
                    },
                }
            );

            updateUserLocally(id, {
                role: "banned",
            });
        } catch (error) {
            console.error("Ошибка блокировки", error);
            alert(
                error.response?.data?.message ||
                "Не удалось заблокировать пользователя"
            );
        }
    };

    const unblockUser = async (id) => {
        try {
            await axios.put(
                `${apiUrl}/api/admin/users/${id}/unblock`,
                {},
                {
                    headers: {
                        Authorization: `Bearer ${token}`,
                    },
                }
            );

            updateUserLocally(id, {
                role: "user",
            });
        } catch (error) {
            console.error("Ошибка разблокировки", error);
            alert(
                error.response?.data?.message ||
                "Не удалось разблокировать пользователя"
            );
        }
    };

    const toggleAdmin = async (user) => {
        if (user.role === "banned") {
            alert(
                "Сначала разблокируйте пользователя."
            );
            return;
        }

        const nextRole =
            user.role === "admin"
                ? "user"
                : "admin";

        const message =
            nextRole === "admin"
                ? `Дать пользователю ${user.username || user.phone} права администратора?`
                : `Забрать права администратора у ${user.username || user.phone}?`;

        if (!window.confirm(message)) {
            return;
        }

        setLoading(user.id, "role", true);

        try {
            const response = await axios.put(
                `${apiUrl}/api/admin/users/${user.id}/role`,
                {
                    role: nextRole,
                },
                {
                    headers: {
                        Authorization: `Bearer ${token}`,
                    },
                }
            );

            updateUserLocally(user.id, {
                role:
                    response.data.user?.role ||
                    nextRole,
            });
        } catch (error) {
            console.error(
                "Ошибка изменения роли",
                error
            );

            alert(
                error.response?.data?.message ||
                "Не удалось изменить роль пользователя"
            );
        } finally {
            setLoading(user.id, "role", false);
        }
    };

    const givePremium = async (user, days) => {
        const message =
            days === 7
                ? `Выдать пользователю ${user.username || user.phone} премиум на 7 дней?`
                : `Выдать пользователю ${user.username || user.phone} премиум на 30 дней?`;

        if (!window.confirm(message)) {
            return;
        }

        setLoading(user.id, "premium", true);

        try {
            const response = await axios.put(
                `${apiUrl}/api/admin/users/${user.id}/premium`,
                {
                    days,
                },
                {
                    headers: {
                        Authorization: `Bearer ${token}`,
                    },
                }
            );

            updateUserLocally(user.id, {
                subscription_type:
                    response.data.user
                        ?.subscription_type ||
                    "premium",

                subscription_expires_at:
                response.data.user
                    ?.subscription_expires_at,
            });
        } catch (error) {
            console.error(
                "Ошибка выдачи премиума",
                error
            );

            alert(
                error.response?.data?.message ||
                "Не удалось выдать премиум"
            );
        } finally {
            setLoading(
                user.id,
                "premium",
                false
            );
        }
    };

    const removePremium = async (user) => {
        if (
            !window.confirm(
                `Снять премиум у пользователя ${user.username || user.phone}?`
            )
        ) {
            return;
        }

        setLoading(user.id, "premium", true);

        try {
            await axios.delete(
                `${apiUrl}/api/admin/users/${user.id}/premium`,
                {
                    headers: {
                        Authorization: `Bearer ${token}`,
                    },
                }
            );

            updateUserLocally(user.id, {
                subscription_type: "standard",
                subscription_expires_at: null,
            });
        } catch (error) {
            console.error(
                "Ошибка снятия премиума",
                error
            );

            alert(
                error.response?.data?.message ||
                "Не удалось снять премиум"
            );
        } finally {
            setLoading(
                user.id,
                "premium",
                false
            );
        }
    };

    const isPremiumActive = (user) => {
        if (
            user.subscription_type !==
            "premium"
        ) {
            return false;
        }

        if (
            !user.subscription_expires_at
        ) {
            return true;
        }

        return (
            new Date(
                user.subscription_expires_at
            ).getTime() > Date.now()
        );
    };

    const formatPremiumDate = (value) => {
        if (!value) {
            return "без срока";
        }

        const date = new Date(value);

        if (
            Number.isNaN(date.getTime())
        ) {
            return "—";
        }

        return date.toLocaleDateString(
            "ru-RU"
        );
    };

    const handleComplaints = (id) =>
        navigate(
            `/users/${id}/complaints`
        );

    const handleOrders = (id) =>
        navigate(
            `/users/${id}/orders`
        );

    const handlePhotos = () =>
        navigate("/identity");

    const handleCreateUser = () =>
        navigate("/create-user");

    const filteredUsers = users.filter(user => {
        const query = searchQuery.trim().toLowerCase();

        const matches = [
            user.id,
            user.username,
            user.phone,
        ].some(value =>
            String(value ?? "").toLowerCase().includes(query)
        );

        if (!matches) return false;

        if (filter === "premium") return isPremiumActive(user);
        if (filter === "banned") return user.role === "banned";
        if (filter === "admins") return user.role === "admin";
        if (filter === "verified") return user.userStatus === "verified";
        if (filter === "pensioner") return user.userStatus === "pensioner";

        return true;
    });

    function selectUser(id) {
        setActiveTab("profile");
        setSearchParams({ id: String(id) });
    }

    function closeUser() {
        setSearchParams({});
        setActiveTab("profile");
    }

    function statusText(user) {
        if (user.role === "banned") return "Заблокирован";
        if (user.userStatus === "verified") return "Проверен";
        if (user.userStatus === "pensioner") return "Пенсионер";
        if (user.userStatus === "unverified") return "Не проверен";

        return null;
    }

    function userInitial(user) {
        return String(
            user.username || "?"
        ).trim().charAt(0).toUpperCase() || "?";
    }

    function displayCount(value) {
        return value === undefined || value === null
            ? "—"
            : value;
    }

    function renderUserDetails(user) {
        const premiumActive = isPremiumActive(user);

        const roleLoading = Boolean(
            actionLoading[`${user.id}_role`]
        );

        const premiumLoading = Boolean(
            actionLoading[`${user.id}_premium`]
        );

        return (
            <>
                <button className="up-back" onClick={closeUser}>
                    <FiArrowLeft />
                    К пользователям
                </button>

                <section className="up-profile">
                    <div className="up-avatar large">
                        {userInitial(user)}
                    </div>

                    <h2>{user.username || "Без имени"}</h2>

                    <p className="up-phone">
                        {user.phone || "Телефон не указан"}
                    </p>

                    <p className="up-muted">
                        ID: {user.id}
                    </p>

                    <div className="up-statuses">
                        {statusText(user) && (
                            <span>{statusText(user)}</span>
                        )}

                        {premiumActive && (
                            <span className="up-premium">Premium</span>
                        )}
                    </div>

                    <div className="up-stats">
                        <div>
                            <strong>
                                {user.rating != null
                                    ? Number(user.rating).toFixed(1)
                                    : "—"}
                            </strong>
                            <small>Рейтинг</small>
                        </div>

                        <div>
                            <strong>
                                {displayCount(profileSummary[user.id]?.completedOrders)}
                            </strong>
                            <small>Завершено</small>
                        </div>

                        <div>
                            <strong>
                                {displayCount(profileSummary[user.id]?.reviewsCount)}
                            </strong>
                            <small>Отзывы</small>
                        </div>
                    </div>
                </section>

                {profileSummary[user.id]?.unavailable && (
                    <p className="up-muted" role="status">
                        Статистика временно недоступна
                    </p>
                )}

                <nav className="up-tabs" aria-label="Разделы профиля">
                    {[
                        ["profile", "Профиль"],
                        ["data", "Данные"],
                        ["manage", "Управление"],
                    ].map(([key, title]) => (
                        <button
                            key={key}
                            aria-pressed={activeTab === key}
                            onClick={() => setActiveTab(key)}
                        >
                            {title}
                        </button>
                    ))}
                </nav>

                {activeTab === "profile" && (
                    <section className="up-card up-links">
                        <button onClick={() => handleOrders(user.id)}>
                            <FiClipboard />
                            <span>Все заказы</span>
                            <small>{displayCount(profileSummary[user.id]?.totalOrders)}</small>
                            <FiChevronRight />
                        </button>

                        <button onClick={() => handleComplaints(user.id)}>
                            <FiStar />
                            <span>Отзывы</span>
                            <small>{displayCount(profileSummary[user.id]?.reviewsCount)}</small>
                            <FiChevronRight />
                        </button>

                        <button onClick={() => handlePhotos(user.id)}>
                            <FiFolder />
                            <span>Проверка личности</span>

                            <FiChevronRight />
                        </button>

                        <button onClick={() => setActiveTab("data")}>
                            <FiTruck />
                            <span>Автомобиль</span>
                            <FiChevronRight />
                        </button>

                        <button onClick={() => setActiveTab("manage")}>
                            <FiShield />
                            <span>Электронная подпись</span>
                            <FiChevronRight />
                        </button>
                    </section>
                )}

                {activeTab === "data" && (
                    <>
                        <section className="up-card">
                            <h3>Основная информация</h3>

                            <dl className="up-data">
                                <dt>ID пользователя</dt>
                                <dd>{user.id}</dd>

                                <dt>Имя</dt>
                                <dd>{user.username || "—"}</dd>

                                <dt>Телефон</dt>
                                <dd>{user.phone || "—"}</dd>

                                <dt>Дата регистрации</dt>
                                <dd>
                                    {user.createdAt
                                        ? new Date(user.createdAt)
                                            .toLocaleDateString("ru-RU")
                                        : "—"}
                                </dd>

                                <dt>Статус</dt>
                                <dd>{statusText(user) || "—"}</dd>

                                <dt>Подписка</dt>
                                <dd>
                                    {premiumActive
                                        ? "Premium"
                                        : "Стандартная"}
                                </dd>
                            </dl>
                        </section>

                        <section className="up-card">
                            <h3>Автомобиль</h3>
                            <div className="admin-vehicle-cell">
                                            {user.vehicleBrand ||
                                            user.vehicleModel ||
                                            user.vehiclePlate ? (
                                                <>
                                                    <div className="admin-vehicle-name">
                                                        {[
                                                            user.vehicleBrand,
                                                            user.vehicleModel,
                                                        ]
                                                            .filter(Boolean)
                                                            .join(" ")}
                                                    </div>

                                                    <div className="admin-vehicle-meta">
                                                        {user.vehicleColor && (
                                                            <span>
                            {user.vehicleColor}
                        </span>
                                                        )}

                                                        {user.vehicleYear && (
                                                            <span>
                            {user.vehicleYear} г.
                        </span>
                                                        )}
                                                    </div>

                                                    {user.vehiclePlate && (
                                                        <div className="admin-vehicle-plate">
                                                            {user.vehiclePlate}
                                                        </div>
                                                    )}

                                                    <div
                                                        className={`admin-vehicle-status admin-vehicle-status-${
                                                            user.vehicleVerificationStatus ||
                                                            "none"
                                                        }`}
                                                    >
                                                        {user.vehicleVerificationStatus ===
                                                        "verified"
                                                            ? "Подтверждён"
                                                            : user.vehicleVerificationStatus ===
                                                            "pending"
                                                                ? "Ожидает проверки"
                                                                : user.vehicleVerificationStatus ===
                                                                "rejected"
                                                                    ? "Отклонён"
                                                                    : "Не проверен"}
                                                    </div>

                                                    {user.vehicleVerificationStatus ===
                                                        "rejected" &&
                                                        user.vehicleVerificationNote && (
                                                            <div className="admin-vehicle-reject-note">
                                                                {user.vehicleVerificationNote}
                                                            </div>
                                                        )}

                                                    {user.vehiclePhoto && (
                                                        <a
                                                            className="admin-vehicle-photo-link"
                                                            href={
                                                                user.vehiclePhoto.startsWith(
                                                                    "http"
                                                                )
                                                                    ? user.vehiclePhoto
                                                                    : `${apiUrl}${user.vehiclePhoto}`
                                                            }
                                                            target="_blank"
                                                            rel="noopener noreferrer"
                                                        >
                                                            Фото автомобиля
                                                        </a>
                                                    )}

                                                    <div className="admin-vehicle-actions">
                                                        {user.vehicleVerificationStatus ===
                                                            "pending" && (
                                                                <>
                                                                    <button
                                                                        type="button"
                                                                        className="admin-vehicle-approve"
                                                                        disabled={
                                                                            Boolean(
                                                                                vehicleActionLoading[
                                                                                    user.id
                                                                                    ]
                                                                            )
                                                                        }
                                                                        onClick={() =>
                                                                            approveVehicle(user)
                                                                        }
                                                                    >
                                                                        Одобрить
                                                                    </button>

                                                                    <button
                                                                        type="button"
                                                                        className="admin-vehicle-reject"
                                                                        disabled={
                                                                            Boolean(
                                                                                vehicleActionLoading[
                                                                                    user.id
                                                                                    ]
                                                                            )
                                                                        }
                                                                        onClick={() =>
                                                                            openVehicleReject(user)
                                                                        }
                                                                    >
                                                                        Отклонить
                                                                    </button>
                                                                </>
                                                            )}

                                                        {user.vehicleVerificationStatus ===
                                                            "rejected" && (
                                                                <button
                                                                    type="button"
                                                                    className="admin-vehicle-approve"
                                                                    disabled={
                                                                        Boolean(
                                                                            vehicleActionLoading[
                                                                                user.id
                                                                                ]
                                                                        )
                                                                    }
                                                                    onClick={() =>
                                                                        approveVehicle(user)
                                                                    }
                                                                >
                                                                    Одобрить
                                                                </button>
                                                            )}

                                                        <button
                                                            type="button"
                                                            className="admin-vehicle-remove"
                                                            disabled={
                                                                Boolean(
                                                                    vehicleActionLoading[
                                                                        user.id
                                                                        ]
                                                                )
                                                            }
                                                            onClick={() =>
                                                                removeVehicle(user)
                                                            }
                                                        >
                                                            Удалить автомобиль
                                                        </button>
                                                    </div>
                                                </>
                                            ) : (
                                                <span className="admin-vehicle-empty">
                Не указан
            </span>
                                            )}
                                        </div>
                        </section>
                    </>
                )}

                {activeTab === "manage" && (
                    <>
                        <section className="up-card">
                            <h3>Подписка Premium</h3>

                            <p>
                                {premiumActive
                                    ? `Активна до ${formatPremiumDate(
                                        user.subscription_expires_at
                                    )}`
                                    : "Не активна"}
                            </p>

                            <div className="up-action-grid">
                                <button
                                    disabled={premiumLoading}
                                    onClick={() => givePremium(user, 7)}
                                >
                                    +7 дней
                                </button>

                                <button
                                    disabled={premiumLoading}
                                    onClick={() => givePremium(user, 30)}
                                >
                                    +30 дней
                                </button>
                            </div>

                            {premiumActive && (
                                <button
                                    className="up-danger"
                                    disabled={premiumLoading}
                                    onClick={() => removePremium(user)}
                                >
                                    Снять Premium
                                </button>
                            )}
                        </section>

                        <section className="up-card">
                            <h3>Права доступа</h3>

                            <p>
                                Текущая роль: {
                                    user.role === "admin"
                                        ? "Администратор"
                                        : user.role === "banned"
                                            ? "Заблокирован"
                                            : "Пользователь"
                                }
                            </p>

                            {user.role !== "banned" && (
                                <button
                                    disabled={roleLoading}
                                    onClick={() => toggleAdmin(user)}
                                >
                                    {user.role === "admin"
                                        ? "Отозвать права администратора"
                                        : "Назначить администратором"}
                                </button>
                            )}
                        </section>

                        <section className="up-card">
                            <h3>Электронная подпись</h3>
                            {(() => {
                                            const pep = pepRecords[String(user.id)];

                                            if (!pep) {
                                                return "Не подключена";
                                            }

                                            if (pep.revokedAt) {
                                                return "Отозвана";
                                            }

                                            if (
                                                new Date(pep.expiresAt).getTime() <= Date.now()
                                            ) {
                                                return "Требует SMS";
                                            }

                                            return (
                                                <div>
                                                    <strong>SMS подтверждена</strong>

                                                    <div style={{ fontSize: 12, marginTop: 4 }}>
                                                        До{" "}
                                                        {new Date(pep.expiresAt)
                                                            .toLocaleDateString("ru-RU")}
                                                    </div>

                                                    <button
                                                        type="button"
                                                        onClick={async () => {
                                                            const reason = window.prompt(
                                                                "Причина повторной проверки ПЭП:"
                                                            );

                                                            if (reason === null) return;

                                                            const cleanReason = reason.trim();

                                                            if (
                                                                cleanReason.length < 10 ||
                                                                cleanReason.length > 255
                                                            ) {
                                                                window.alert(
                                                                    "Причина отзыва ПЭП должна содержать от 10 до 255 символов"
                                                                );
                                                                return;
                                                            }

                                                            try {
                                                                await axios.post(
                                                                    `${apiUrl}/api/admin/pep/${user.id}/revoke`,
                                                                    { reason: cleanReason },
                                                                    {
                                                                        headers: {
                                                                            Authorization: `Bearer ${token}`,
                                                                        },
                                                                    }
                                                                );

                                                                setPepRecords((previous) => ({
                                                                    ...previous,
                                                                    [String(user.id)]: {
                                                                        ...pep,
                                                                        revokedAt:
                                                                            new Date().toISOString(),
                                                                        revokeReason: reason,
                                                                    },
                                                                }));
                                                            } catch (error) {
                                                                alert(
                                                                    error.response?.data?.message ||
                                                                    "Ошибка отзыва ПЭП"
                                                                );
                                                            }
                                                        }}
                                                    >
                                                        Назначить повторную проверку
                                                    </button>
                                                </div>
                                            );
                                        })()}
                        </section>

                        <section className="up-card">
                            <h3>Безопасность</h3>

                            <button
                                className="up-danger"
                                onClick={() => {
                                    if (!window.confirm(
                                        user.role === "banned"
                                            ? "Разблокировать пользователя?"
                                            : "Заблокировать пользователя?"
                                    )) return;

                                    if (user.role === "banned") {
                                        void unblockUser(user.id);
                                    } else {
                                        void blockUser(user.id);
                                    }
                                }}
                            >
                                {user.role === "banned"
                                    ? "Разблокировать пользователя"
                                    : "Заблокировать пользователя"}
                            </button>
                        </section>
                    </>
                )}
            </>
        );
    }

    return (
        <div className="users-container up-page">
            <h1 className="up-title">Пользователи</h1>

            <div className={
                `up-layout ${selectedId ? "has-selection" : ""}`
            }>
                <section className="up-list-panel">
                    <div className="up-toolbar">
                        <label className="up-search">
                            <FiSearch />
                            <input
                                type="search"
                                placeholder="Поиск по ID, имени или телефону"
                                aria-label="Поиск пользователей"
                                value={searchQuery}
                                onChange={event =>
                                    setSearchQuery(event.target.value)
                                }
                            />
                        </label>

                        <button
                            className="up-create"
                            aria-label="Создать пользователя"
                            title="Создать пользователя"
                            onClick={handleCreateUser}
                        >
                            <FiUserPlus />
                        </button>
                    </div>

                    <div className="up-filter-row">
                        <span>
                            Найдено: {filteredUsers.length}
                        </span>

                        <select
                            aria-label="Фильтр пользователей"
                            value={filter}
                            onChange={event =>
                                setFilter(event.target.value)
                            }
                        >
                            <option value="all">Все пользователи</option>
                            <option value="verified">Проверенные</option>
                            <option value="pensioner">Пенсионеры</option>
                            <option value="premium">Premium</option>
                            <option value="banned">Заблокированные</option>
                            <option value="admins">Администраторы</option>
                        </select>
                    </div>

                    {usersLoading && <p role="status">Загрузка…</p>}

                    {usersError && (
                        <p role="alert">{usersError}</p>
                    )}

                    {!usersLoading && !usersError &&
                        !filteredUsers.length && (
                        <div className="up-empty">
                            Пользователи не найдены
                        </div>
                    )}

                    <div className="up-user-list">
                        {filteredUsers.map(user => (
                            <button
                                key={user.id}
                                className={
                                    `up-user-row ${
                                        String(user.id) === selectedId
                                            ? "selected"
                                            : ""
                                    }`
                                }
                                onClick={() => selectUser(user.id)}
                            >
                                <span className="up-avatar">
                                    {userInitial(user)}
                                </span>

                                <span className="up-user-info">
                                    <strong>
                                        {user.username || "Без имени"}
                                    </strong>

                                    <span className="up-muted">
                                        {user.phone || "Телефон не указан"}
                                    </span>

                                    <span className="up-row-status">
                                        {statusText(user)}

                                        {isPremiumActive(user) && (
                                            <span className="up-premium">
                                                Premium
                                            </span>
                                        )}
                                    </span>
                                </span>

                                <small>#{user.id}</small>

                                <FiChevronRight />
                            </button>
                        ))}
                    </div>
                </section>

                <section className="up-detail-panel">
                    {selectedUser
                        ? renderUserDetails(selectedUser)
                        : selectedId && !usersLoading
                            ? (
                                <div className="up-empty">
                                    <p>Пользователь не найден</p>
                                    <button onClick={closeUser}>
                                        К списку пользователей
                                    </button>
                                </div>
                            )
                            : (
                                <div className="up-empty">
                                    <FiUser />
                                    <p>Выберите пользователя</p>
                                </div>
                            )}
                </section>
            </div>

            {vehicleRejectUser && (
                <div
                    className="admin-vehicle-modal-overlay"
                    onClick={closeVehicleReject}
                >
                    <div
                        className="admin-vehicle-modal"
                        onClick={(e) =>
                            e.stopPropagation()
                        }
                    >
                        <h3>
                            Отклонить автомобиль
                        </h3>

                        <p>
                            {[
                                vehicleRejectUser.vehicleBrand,
                                vehicleRejectUser.vehicleModel,
                            ]
                                .filter(Boolean)
                                .join(" ")}
                            {vehicleRejectUser.vehiclePlate
                                ? ` · ${vehicleRejectUser.vehiclePlate}`
                                : ""}
                        </p>

                        <label className="admin-vehicle-reason-label">
                            Причина отказа

                            <textarea
                                value={
                                    vehicleRejectReason
                                }
                                onChange={(e) =>
                                    setVehicleRejectReason(
                                        e.target.value.slice(
                                            0,
                                            500
                                        )
                                    )
                                }
                                placeholder="Например: госномер не соответствует фотографии или фото автомобиля нечёткое"
                                rows={5}
                                maxLength={500}
                            />
                        </label>

                        <div className="admin-vehicle-reason-count">
                            {vehicleRejectReason.length} / 500
                        </div>

                        <div className="admin-vehicle-modal-actions">
                            <button
                                type="button"
                                onClick={
                                    closeVehicleReject
                                }
                                className="admin-vehicle-modal-cancel"
                            >
                                Отмена
                            </button>

                            <button
                                type="button"
                                onClick={rejectVehicle}
                                className="admin-vehicle-modal-reject"
                                disabled={
                                    vehicleRejectReason.trim()
                                        .length < 3 ||
                                    Boolean(
                                        vehicleActionLoading[
                                            vehicleRejectUser.id
                                            ]
                                    )
                                }
                            >
                                {vehicleActionLoading[
                                    vehicleRejectUser.id
                                    ]
                                    ? "Сохраняем..."
                                    : "Отклонить"}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}

export default UsersPage;
