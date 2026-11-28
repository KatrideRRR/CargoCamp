import React, {
    useEffect,
    useRef,
    useState,
} from "react";

import { Star } from "lucide-react";

import BottomSheet from "./ui/BottomSheet";
import Button from "./ui/Button";

import "../styles/reviewSheet.css";

export default function ReviewModal({
                                        isOpen,
                                        onClose,
                                        onSubmit,

                                        title = "Оставить отзыв",

                                        subtitle =
                                        "Оцените участника и при желании добавьте комментарий",

                                        loading = false,
                                    }) {
    const [rating, setRating] =
        useState(0);

    const [text, setText] =
        useState("");

    const submittingRef =
        useRef(false);

    const [submitting, setSubmitting] =
        useState(false);

    const busy =
        loading || submitting;

    const canSubmit =
        rating >= 1 &&
        rating <= 5 &&
        !busy;

    const ratingLabels = {
        1: "Очень плохо",
        2: "Плохо",
        3: "Удовлетворительно",
        4: "Хорошо",
        5: "Отлично",
    };

    useEffect(() => {
        if (!isOpen) {
            setRating(0);
            setText("");
        }
    }, [isOpen]);

    const handleClose = () => {
        if (
            busy ||
            submittingRef.current
        ) {
            return;
        }

        setRating(0);
        setText("");

        onClose?.();
    };

    const handleSubmit = async () => {
        if (
            !canSubmit ||
            submittingRef.current
        ) {
            return;
        }

        submittingRef.current = true;

        setSubmitting(true);

        try {
            const success =
                await onSubmit?.({
                    rating,

                    text: text.trim(),
                });

            if (success) {
                setRating(0);
                setText("");
            }

        } finally {
            submittingRef.current = false;

            setSubmitting(false);
        }
    };

    return (
        <BottomSheet
            open={Boolean(isOpen)}
            onClose={handleClose}
            title={title}
            description={subtitle}
            busy={busy}
            className="cc-review-sheet"
            footer={
                <div className="cc-review-sheet__actions">

                    <Button
                        fullWidth
                        onClick={handleSubmit}
                        disabled={!canSubmit}
                        loading={busy}
                    >
                        Отправить
                    </Button>

                    <Button
                        fullWidth
                        variant="ghost"
                        onClick={handleClose}
                        disabled={busy}
                    >
                        Позже
                    </Button>

                </div>
            }
        >
            <div className="cc-review-sheet__content">

                <div
                    className="reviewStars cc-review-sheet__stars"
                    role="group"
                    aria-label="Оценка участника"
                >
                    {[1, 2, 3, 4, 5].map((star) => (
                        <button
                            key={star}
                            type="button"

                            className={
                                "reviewStar cc-review-sheet__star" +
                                (
                                    star <= rating
                                        ? " active"
                                        : ""
                                )
                            }

                            onClick={() =>
                                setRating(star)
                            }

                            aria-label={
                                `Поставить ${star}`
                            }

                            aria-pressed={
                                rating === star
                            }

                            disabled={busy}
                        >
                            <Star
                                size={34}

                                fill={
                                    star <= rating
                                        ? "currentColor"
                                        : "none"
                                }

                                strokeWidth={1.7}

                                aria-hidden="true"
                            />
                        </button>
                    ))}
                </div>

                <div
                    className="cc-review-sheet__rating-label"
                    aria-live="polite"
                >
                    {rating
                        ? ratingLabels[rating]
                        : "Выберите оценку"}
                </div>

                <div className="cc-review-sheet__comment">

                    <textarea
                        className="reviewTextarea cc-review-sheet__textarea"
                        placeholder="Комментарий (необязательно)"
                        aria-label="Комментарий"
                        value={text}
                        onChange={(event) =>
                            setText(event.target.value)
                        }
                        disabled={busy}
                        rows={4}
                        maxLength={800}
                    />

                    <span className="cc-review-sheet__counter">
                        {text.length}/800
                    </span>

                </div>

                <p className="reviewHint cc-review-sheet__hint">
                    Отзыв можно оставить
                    только один раз
                    для этого заказа.
                </p>

            </div>
        </BottomSheet>
    );
}