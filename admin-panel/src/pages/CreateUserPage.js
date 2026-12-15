import { getAdminAccessToken } from "../utils/adminSession";
import React, { useRef, useState } from "react";
import axios from "axios";
import { useNavigate } from "react-router-dom";
import {
    FiArrowLeft, FiUserPlus, FiUser,
    FiPhone, FiLock, FiEye, FiEyeOff,
} from "react-icons/fi";
import "../styles/CreateUserPage.css";

const apiUrl = process.env.REACT_APP_API_URL;

function CreateUserPage() {
    const [username, setUsername] = useState("");
    const [phone, setPhone] = useState("");
    const [password, setPassword] = useState("");
    const [showPassword, setShowPassword] = useState(false);
    const [error, setError] = useState("");
    const [submitting, setSubmitting] = useState(false);
    const submittingRef = useRef(false);

    const navigate = useNavigate();
    const token = getAdminAccessToken();

    const handleSubmit = async (e) => {
        e.preventDefault();

        if (submittingRef.current) {
            return;
        }

        if (!username || !phone || !password) {
            setError("Пожалуйста, заполните все поля.");
            return;
        }

        submittingRef.current = true;
        setSubmitting(true);
        setError("");

        try {
            const response = await axios.post(
                `${apiUrl}/api/admin/create-user`,
                { username, phone, password },
                {
                    headers: {
                        Authorization: `Bearer ${token}`,
                    },
                }
            );

            alert(response.data.message);
            navigate("/users");
        } catch (err) {
            console.error(
                "Ошибка при создании пользователя:",
                err
            );

            setError(
                err.response?.data?.message ||
                "Ошибка при создании пользователя"
            );
        } finally {
            submittingRef.current = false;
            setSubmitting(false);
        }
    };

    return (
        <main className="create-user-page">

            <div className="cu-container">
                <button
                    className="cu-back"
                    type="button"
                    disabled={submitting}
                    onClick={() => navigate("/users")}
                >
                    <FiArrowLeft />
                    К пользователям
                </button>

                <h1 className="cu-title">
                    Новый пользователь
                </h1>

                <section className="create-user-card">
                    <div className="cu-intro">
                        <span className="cu-icon">
                            <FiUserPlus aria-hidden="true" />
                        </span>

                        <h2>Создание аккаунта</h2>
                    </div>

                    {error && (
                        <p role="alert" className="error-message">
                            {error}
                        </p>
                    )}

                    <form
                        onSubmit={handleSubmit}
                        className="create-user-form"
                    >
                        <div className="form-group">
                            <label htmlFor="username">Имя</label>

                            <div className="cu-field">
                                <FiUser aria-hidden="true" />

                                <input
                                    type="text"
                                    id="username"
                                    autoComplete="off"
                                    value={username}
                                    disabled={submitting}
                                    onChange={e =>
                                        setUsername(e.target.value)
                                    }
                                    placeholder="Введите имя"
                                    required
                                />
                            </div>
                        </div>

                        <div className="form-group">
                            <label htmlFor="phone">
                                Номер телефона
                            </label>

                            <div className="cu-field">
                                <FiPhone aria-hidden="true" />

                                <input
                                    type="tel"
                                    id="phone"
                                    inputMode="tel"
                                    autoComplete="off"
                                    value={phone}
                                    disabled={submitting}
                                    onChange={e =>
                                        setPhone(e.target.value)
                                    }
                                    placeholder="+7XXXXXXXXXX"
                                    required
                                />
                            </div>
                        </div>

                        <div className="form-group">
                            <label htmlFor="password">
                                Пароль
                            </label>

                            <div className="cu-field">
                                <FiLock aria-hidden="true" />

                                <input
                                    type={showPassword
                                        ? "text"
                                        : "password"}
                                    id="password"
                                    autoComplete="new-password"
                                    value={password}
                                    disabled={submitting}
                                    onChange={e =>
                                        setPassword(e.target.value)
                                    }
                                    placeholder="Введите пароль"
                                    required
                                />

                                <button
                                    type="button"
                                    className="cu-password-toggle"
                                    aria-label={showPassword
                                        ? "Скрыть пароль"
                                        : "Показать пароль"}
                                    onClick={() =>
                                        setShowPassword(value => !value)
                                    }
                                >
                                    {showPassword
                                        ? <FiEyeOff />
                                        : <FiEye />}
                                </button>
                            </div>
                        </div>

                        <button
                            type="submit"
                            className="submit-button"
                            disabled={submitting}
                        >
                            {submitting
                                ? "Создаём..."
                                : "Создать пользователя"}
                        </button>

                        <button
                            type="button"
                            className="cu-cancel"
                            disabled={submitting}
                            onClick={() => navigate("/users")}
                        >
                            Отмена
                        </button>
                    </form>
                </section>
            </div>
        </main>
    );
}

export default CreateUserPage;