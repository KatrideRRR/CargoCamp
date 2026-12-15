import React, {
    useCallback,
    useEffect,
    useRef,
    useState,
} from "react";

import { Link } from "react-router-dom";

import axiosInstance from "../utils/axiosInstance";

import {
    getCurrentAdminId,
    notifyTaskChange,
} from "../utils/adminTaskUi";

export default function AdminSupportTaskControls({
    userId,
    sending,
}) {
    const [data, setData] = useState(null);
    const [error, setError] = useState("");
    const [busy, setBusy] = useState(false);
    const [resolution, setResolution] = useState("");
    const [showResolution, setShowResolution] =
        useState(false);

    const mounted = useRef(false);
    const epoch = useRef(0);
    const actionRunning = useRef(false);

    const refresh = useCallback(async () => {
        if (!mounted.current) return;

        const request = ++epoch.current;

        try {
            const response = await axiosInstance.get(
                `/admin/tasks/support/${userId}`
            );

            if (
                !mounted.current ||
                request !== epoch.current
            ) return;

            if (!response.data?.success) {
                throw new Error("Invalid task response");
            }

            setData(response.data);

        } catch {
            if (
                mounted.current &&
                request === epoch.current
            ) {
                setData(null);
                setError(
                    "Не удалось получить состояние обращения"
                );
            }
        }
    }, [userId]);

    useEffect(() => {
        mounted.current = true;

        void refresh();

        function update() {
            if (
                !document.hidden &&
                !actionRunning.current
            ) {
                void refresh();
            }
        }

        window.addEventListener(
            "admin-notification-received",
            update
        );

        window.addEventListener("focus", update);

        document.addEventListener(
            "visibilitychange",
            update
        );

        const timer = setInterval(update, 15000);

        return () => {
            mounted.current = false;
            clearInterval(timer);

            window.removeEventListener(
                "admin-notification-received",
                update
            );

            window.removeEventListener("focus", update);

            document.removeEventListener(
                "visibilitychange",
                update
            );
        };
    }, [refresh]);

    const task = data?.task;

    const currentAdminId = getCurrentAdminId();

    const isOwner =
        currentAdminId !== null &&
        String(task?.owner_admin_id) === currentAdminId;

    async function perform(action) {
        if (
            !task ||
            actionRunning.current ||
            sending
        ) return;

        if (
            action === "complete" &&
            (!isOwner || !resolution.trim())
        ) return;

        actionRunning.current = true;

        setBusy(true);
        setError("");

        try {
            const response = await axiosInstance.post(
                `/admin/tasks/${task.id}/action`,
                {
                    action,
                    expectedVersion: String(task.version),
                    ...(action === "complete" ? {
                        resolution: resolution.trim(),
                    } : {}),
                }
            );

            if (!response.data?.success) {
                throw new Error("Invalid task response");
            }

            if (mounted.current) {
                setResolution("");
                setShowResolution(false);

                await refresh();
            }

            notifyTaskChange();

        } catch (failure) {
            if (mounted.current) {
                setError(
                    failure.response?.data?.message ||
                    "Не удалось изменить обращение"
                );

                await refresh();
            }

        } finally {
            actionRunning.current = false;

            if (mounted.current) {
                setBusy(false);
            }
        }
    }

    return (
        <section
            className="support-task-controls"
            aria-label="Управление обращением"
        >
            {error && (
                <p className="support-task-error" role="alert">
                    {error}
                </p>
            )}

            {!data && (
                <button
                    type="button"
                    className="support-task-link"
                    onClick={() => {
                        setError("");
                        void refresh();
                    }}
                >
                    Обновить состояние обращения
                </button>
            )}

            {data && !task && (
                <span className="support-task-caption">
                    Нет активной задачи
                </span>
            )}

            {task?.status === "open" && (
                <div className="support-task-row">
                    <span>Ожидает администратора</span>

                    <button
                        type="button"
                        className="support-task-primary"
                        disabled={busy || sending}
                        onClick={() => perform("claim")}
                    >
                        Взять в работу
                    </button>
                </div>
            )}

            {task?.status === "in_progress" && (
                <>
                    <div className="support-task-row">
                        <div>
                            <strong>
                                {isOwner
                                    ? "Обращение у вас в работе"
                                    : "Обращение в работе"}
                            </strong>

                            <small>
                                Ответственный:{" "}
                                {isOwner
                                    ? "вы"
                                    : task.owner_name ||
                                        `ID ${task.owner_admin_id}`}
                            </small>
                        </div>

                        <Link
                            className="support-task-link"
                            to={`/tasks?id=${task.id}`}
                        >
                            Задача №{task.id}
                        </Link>
                    </div>

                    {isOwner && !showResolution && (
                        <button
                            type="button"
                            className="support-task-finish"
                            disabled={busy || sending}
                            onClick={() => setShowResolution(true)}
                        >
                            Завершить обращение
                        </button>
                    )}

                    {isOwner && showResolution && (
                        <div className="support-task-resolution">
                            <label>
                                Результат обращения

                                <textarea
                                    value={resolution}
                                    onChange={event =>
                                        setResolution(
                                            event.target.value
                                        )
                                    }
                                    rows={2}
                                    maxLength={1000}
                                    placeholder="Кратко опишите результат"
                                    disabled={busy}
                                />
                            </label>

                            <div className="support-task-row">
                                <button
                                    type="button"
                                    className="support-task-link"
                                    disabled={busy}
                                    onClick={() =>
                                        setShowResolution(false)
                                    }
                                >
                                    Отмена
                                </button>

                                <button
                                    type="button"
                                    className="support-task-primary"
                                    disabled={
                                        busy ||
                                        sending ||
                                        !resolution.trim()
                                    }
                                    onClick={() =>
                                        perform("complete")
                                    }
                                >
                                    Подтвердить завершение
                                </button>
                            </div>
                        </div>
                    )}
                </>
            )}
        </section>
    );
}
