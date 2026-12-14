import { readPdfBytes } from "./readPdfBytes";

let enginePromise = null;

export function loadPdfViewerEngine() {
    if (!enginePromise) {
        const base = new URL(
            "/pdfjs/",
            window.location.origin
        );

        const moduleUrl = new URL(
            "pdf.js",
            base
        ).href;

        enginePromise = import(
            /* webpackIgnore: true */
            moduleUrl
        ).then(engine => {
            engine.GlobalWorkerOptions.workerSrc =
                new URL(
                    "pdf.worker.js",
                    base
                ).href;

            return {
                engine,
                base,
            };
        }).catch(error => {
            enginePromise = null;
            throw error;
        });
    }

    return enginePromise;
}

export async function createPdfLoadingTask(blob) {
    const { engine, base } =
        await loadPdfViewerEngine();

    const data = await readPdfBytes(blob);

    const task = engine.getDocument({
        data,
        isEvalSupported: false,
        cMapUrl: new URL("cmaps/", base).href,
        cMapPacked: true,
        standardFontDataUrl: new URL(
            "standard_fonts/",
            base
        ).href,
    });

    // Attach a rejection handler before React can
    // cancel or destroy the loading task.
    // The original promise still rejects for callers.
    task.promise.catch(() => {});

    return task;

}
