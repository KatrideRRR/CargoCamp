import {
    isNativeAdmin,
    loginNativeAdmin,
} from "../utils/nativeAdminSession";

import React, { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import axios from "axios";
import { IMaskInput } from "react-imask";
import "../styles/LoginPage.css";

const apiUrl = process.env.REACT_APP_API_URL;

const normalizePhoneClient = (raw) => String(raw || "").replace(/\D/g, "");

function LoginPage() {
    const [phone, setPhone] = useState("");
    const [password, setPassword] = useState("");
    const [error, setError] = useState("");
    const navigate = useNavigate();

    const [searchParams] = useSearchParams();

    const sessionExpired =
        searchParams.get("reason") === "expired";

    const accessRevoked =
        searchParams.get("reason") === "access_revoked";

    const phoneDigits = useMemo(() => normalizePhoneClient(phone), [phone]);

    const handleLogin = async (e) => {
        e.preventDefault();
        setError("");

        if (phoneDigits.length < 11) {
            setError("Введите корректный номер телефона");
            return;
        }

        try {
            if (isNativeAdmin) {
                await loginNativeAdmin(
                    phoneDigits,
                    password
                );

                navigate("/dashboard", { replace: true });
                return;
            }

            const response = await axios.post(
                `${apiUrl}/api/admin/login`,
                {
                    phone: phoneDigits,
                    password,
                },
                {
                    withCredentials: true,
                }
            );

            const { token, user } = response.data;

            localStorage.setItem("authToken", token);
            localStorage.setItem("userRole", user.role);

            navigate("/dashboard", { replace: true });
        } catch (err) {
            setError(err.response?.data?.message || "Неверный логин или пароль.");
        }
    };

    return (
        <div className="login-container">
            <div className="login-box">
                <h2>Вход для администратора</h2>

                {sessionExpired && (
                    <p className="error-message">
                        Срок действия сессии истёк.
                        Пожалуйста, войдите повторно.
                    </p>
                )}

                {accessRevoked && (
                    <p className="error-message">
                        Доступ администратора был отозван.
                        Обратитесь к владельцу системы.
                    </p>
                )}

                {error && <p className="error-message">{error}</p>}

                <form onSubmit={handleLogin}>
                    <IMaskInput
                        mask="+{7} (000) 000-00-00"
                        value={phone}
                        onAccept={(value) => setPhone(value)}
                        placeholder="+7 (___) ___-__-__"
                        type="tel"
                        required
                        className="input"
                    />

                    <input
                        type="password"
                        placeholder="Пароль"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        required
                        className="input"
                    />

                    <button type="submit">Войти</button>
                </form>
            </div>
        </div>
    );
}

export default LoginPage;