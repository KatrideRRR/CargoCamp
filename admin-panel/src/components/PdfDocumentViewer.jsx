import "../styles/PdfDocumentViewer.css";
import React, {
    useEffect,
    useRef,
    useState,
} from "react";

import {
    FiChevronLeft as ChevronLeft,
    FiChevronRight as ChevronRight,
    FiMinus as Minus,
    FiPlus as Plus,
} from "react-icons/fi";

import {
    createPdfLoadingTask,
} from "../utils/pdfViewerEngine";


export default function PdfDocumentViewer({
    blob,
    onReady,
    onError,
}) {
    const canvasRef = useRef(null);
    const containerRef = useRef(null);

    const [pdf, setPdf] = useState(null);
    const [page, setPage] = useState(1);
    const [zoom, setZoom] = useState(1);
    const [width, setWidth] = useState(0);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");

    useEffect(() => {
        const element = containerRef.current;

        if (!element) return undefined;

        const update = () => {
            setWidth(element.clientWidth);
        };

        update();

        const observer =
            typeof ResizeObserver !== "undefined"
                ? new ResizeObserver(update)
                : null;

        observer?.observe(element);

        window.addEventListener(
            "resize",
            update
        );

        return () => {
            observer?.disconnect();

            window.removeEventListener(
                "resize",
                update
            );
        };
    }, []);

    useEffect(() => {
        let cancelled = false;
        let task = null;

        setPdf(null);
        setPage(1);
        setZoom(1);
        setLoading(true);
        setError("");

        async function load() {
            try {
                task = await createPdfLoadingTask(
                    blob
                );

                if (cancelled) {
                    await task.destroy();
                    return;
                }

                const document = await task.promise;

                if (!cancelled) {
                    setPdf(document);
                }
            } catch {
                if (!cancelled) {
                    setError(
                        "Не удалось открыть PDF-документ."
                    );

                    setLoading(false);
                    onError?.();
                }
            }
        }

        load();

        return () => {
            cancelled = true;

            if (task) {
                Promise.resolve(
                    task.destroy()
                ).catch(() => {});
            }
        };
    }, [blob, onError]);

    useEffect(() => {
        if (!pdf || !width) return undefined;

        let cancelled = false;
        let renderTask = null;

        const canvas = canvasRef.current;

        if (!canvas) return undefined;

        setLoading(true);
        setError("");

        async function renderPage() {
            try {
                const pdfPage = await pdf.getPage(page);

                if (cancelled) return;

                const original = pdfPage.getViewport({
                    scale: 1,
                });

                const scale =
                    (width / original.width) * zoom;

                const viewport = pdfPage.getViewport({
                    scale,
                });

                const ratio = Math.min(
                    window.devicePixelRatio || 1,
                    2,
                    Math.sqrt(
                        12000000 /
                        (viewport.width * viewport.height)
                    )
                );

                canvas.width = Math.ceil(
                    viewport.width * ratio
                );

                canvas.height = Math.ceil(
                    viewport.height * ratio
                );

                canvas.style.width =
                    `${viewport.width}px`;

                canvas.style.height =
                    `${viewport.height}px`;

                const context =
                    canvas.getContext("2d");

                if (!context) {
                    throw new Error(
                        "Canvas is unavailable"
                    );
                }

                renderTask = pdfPage.render({
                    canvasContext: context,
                    viewport,
                    transform: [
                        ratio, 0,
                        0, ratio,
                        0, 0,
                    ],
                    background: "#ffffff",
                });

                await renderTask.promise;

                if (!cancelled) {
                    setLoading(false);
                    onReady?.();
                }
            } catch {
                if (!cancelled) {
                    setError(
                        "Не удалось отобразить страницу PDF."
                    );

                    setLoading(false);
                    onError?.();
                }
            }
        }

        renderPage();

        return () => {
            cancelled = true;
            renderTask?.cancel();
        };
    }, [
        pdf,
        page,
        width,
        zoom,
        onReady,
        onError,
    ]);

    return (
        <div className="cc-pdf-viewer">
            <div
                ref={containerRef}
                className="cc-pdf-viewer__viewport"
                aria-busy={loading}
            >
                <canvas
                    ref={canvasRef}
                    aria-label={`Страница ${page} PDF`}
                    style={{
                        visibility:
                            loading || error
                                ? "hidden"
                                : "visible",
                    }}
                />

                {loading && (
                    <div
                        className="cc-pdf-viewer__message"
                        role="status"
                    >
                        Открываем документ…
                    </div>
                )}

                {error && (
                    <div
                        className="cc-pdf-viewer__message"
                        role="alert"
                    >
                        {error}
                    </div>
                )}
            </div>

            {pdf && (
                <div className="cc-pdf-viewer__toolbar">
                    <button
                        type="button"
                        aria-label="Предыдущая страница"
                        disabled={loading || page <= 1}
                        onClick={() =>
                            setPage(value => value - 1)
                        }
                    >
                        <ChevronLeft size={20} />
                    </button>

                    <span>
                        {page} / {pdf.numPages}
                    </span>

                    <button
                        type="button"
                        aria-label="Следующая страница"
                        disabled={
                            loading ||
                            page >= pdf.numPages
                        }
                        onClick={() =>
                            setPage(value => value + 1)
                        }
                    >
                        <ChevronRight size={20} />
                    </button>

                    <button
                        type="button"
                        aria-label="Уменьшить PDF"
                        disabled={loading || zoom <= 1}
                        onClick={() =>
                            setZoom(value =>
                                Math.max(1, value - 0.25)
                            )
                        }
                    >
                        <Minus size={18} />
                    </button>

                    <button
                        type="button"
                        aria-label="Увеличить PDF"
                        disabled={loading || zoom >= 2.5}
                        onClick={() =>
                            setZoom(value =>
                                Math.min(2.5, value + 0.25)
                            )
                        }
                    >
                        <Plus size={18} />
                    </button>
                </div>
            )}
        </div>
    );
}
