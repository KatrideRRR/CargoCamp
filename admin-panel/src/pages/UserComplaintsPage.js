import React, { useEffect, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import {
    FiArrowLeft, FiStar, FiChevronRight,
} from "react-icons/fi";
import api from "../utils/axiosInstance";
import "../styles/AdminUserActivity.css";

export default function UserComplaintsPage() {
    const { userId } = useParams();
    const navigate = useNavigate();

    const [user, setUser] = useState(null);
    const [reviews, setReviews] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");

    useEffect(() => {
        let active = true;

        setLoading(true);
        setError("");
        setUser(null);
        setReviews([]);

        api.get(`/admin/users/${userId}/reviews`)
            .then(({ data }) => {
                if (!active) return;

                if (!Array.isArray(data.reviews)) {
                    throw new Error("Invalid reviews response");
                }

                setUser(data.user);
                setReviews(data.reviews);
            })
            .catch(() => {
                if (active) {
                    setError("Не удалось загрузить отзывы");
                }
            })
            .finally(() => {
                if (active) setLoading(false);
            });

        return () => {
            active = false;
        };
    }, [userId]);

    return (
        <main className="aua-page">
            <button
                className="aua-back"
                onClick={() => navigate(`/users?id=${userId}`)}
            >
                <FiArrowLeft />
                К пользователю
            </button>

            <h1>Отзывы</h1>

            {loading && <p role="status">Загрузка...</p>}

            {error && <p role="alert">{error}</p>}

            {!loading && !error && (
                <>
                    <section className="aua-card">
                        <h2>{user?.username || "Пользователь"}</h2>

                        <p className="aua-muted">ID: {userId}</p>

                        <div className="aua-rating">
                            <FiStar />
                            <strong>
                                {user?.rating != null
                                    ? Number(user.rating).toFixed(1)
                                    : "—"}
                            </strong>
                        </div>

                        <p className="aua-muted">
                            Всего отзывов: {reviews.length}
                        </p>
                    </section>

                    {!reviews.length && (
                        <section className="aua-card aua-empty">
                            Пока нет отзывов
                        </section>
                    )}

                    {reviews.map(review => (
                        <article
                            key={review.id}
                            className="aua-card"
                        >
                            <div className="aua-review-header">
                                <strong>
                                    {review.orderType === "express"
                                        ? "Экспресс-заказ"
                                        : "Заказ"}
                                    {" №"}{review.orderId}
                                </strong>

                                <span className="aua-stars"
                                    aria-label={`Оценка ${review.rating} из 5`}
                                >
                                    {"★".repeat(Math.max(
                                        0,
                                        Math.min(
                                            5,
                                            Math.round(
                                                Number(review.rating) || 0
                                            )
                                        )
                                    ))}
                                    {" "}{review.rating}/5
                                </span>
                            </div>

                            <p className="aua-muted">
                                {review.createdAt
                                    ? new Date(review.createdAt)
                                        .toLocaleString("ru-RU")
                                    : "—"}
                            </p>

                            <p className="aua-review-text">
                                {review.text || "Без комментария"}
                            </p>

                            <button
                                className="aua-link"
                                onClick={() => navigate(
                                    `/users?id=${review.fromUserId}`
                                )}
                            >
                                Автор отзыва · ID {review.fromUserId}
                                <FiChevronRight />
                            </button>

                            <button
                                className="aua-link"
                                onClick={() => navigate(
                                    review.orderType === "express"
                                        ? `/express-orders/${review.orderId}`
                                        : `/orders/${review.orderId}`
                                )}
                            >
                                Открыть заказ
                                <FiChevronRight />
                            </button>
                        </article>
                    ))}
                </>
            )}
        </main>
    );
}
