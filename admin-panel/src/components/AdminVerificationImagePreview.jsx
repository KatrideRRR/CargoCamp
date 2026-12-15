import React, {
    useEffect,
    useRef,
    useState,
} from "react";

import { createPortal } from "react-dom";

export default function AdminVerificationImagePreview({
    document,
    onClose,
}) {
    const [url, setUrl] = useState(null);
    const [error, setError] = useState(false);

    const closeRef = useRef(null);

    useEffect(() => {
        const objectUrl = URL.createObjectURL(
            document.blob
        );

        setUrl(objectUrl);
        setError(false);

        return () => URL.revokeObjectURL(objectUrl);
    }, [document.blob]);

    useEffect(() => {
        const body = window.document.body;
        const overflow = body.style.overflow;
        const previousFocus =
            window.document.activeElement;

        body.style.overflow = "hidden";

        closeRef.current?.focus();

        function handleKey(event) {
            if (event.key === "Escape") {
                onClose();
            }
        }

        window.addEventListener("keydown", handleKey);

        return () => {
            body.style.overflow = overflow;

            window.removeEventListener(
                "keydown",
                handleKey
            );

            if (previousFocus?.isConnected) {
                previousFocus.focus();
            }
        };
    }, [onClose]);

    return createPortal(
        <div
            className="verification-image-preview"
            role="dialog"
            aria-modal="true"
            aria-label={document.title}
        >
            <header>
                <button
                    ref={closeRef}
                    type="button"
                    onClick={onClose}
                >
                    Закрыть документ
                </button>

                <strong>{document.title}</strong>
            </header>

            <div className="verification-image-body">
                {error ? (
                    <p role="alert">
                        Не удалось открыть изображение
                    </p>
                ) : url ? (
                    <img
                        src={url}
                        alt="Документ пользователя"
                        onError={() => setError(true)}
                    />
                ) : (
                    <p role="status">Загрузка...</p>
                )}
            </div>
        </div>,
        window.document.body
    );
}
