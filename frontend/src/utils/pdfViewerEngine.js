let enginePromise = null;

export function loadPdfViewerEngine() {
    if (!enginePromise) {
        const base = new URL(
            "/pdfjs/",
            window.location.origin
        );

        const moduleUrl = new URL(
            "pdf.mjs",
            base
        ).href;

        enginePromise = import(
            /* webpackIgnore: true */
            moduleUrl
        ).then(engine => {
            engine.GlobalWorkerOptions.workerSrc =
                new URL(
                    "pdf.worker.mjs",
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

    const data = new Uint8Array(
        await blob.arrayBuffer()
    );

    return engine.getDocument({
        data,
        isEvalSupported: false,
        cMapUrl: new URL("cmaps/", base).href,
        cMapPacked: true,
        standardFontDataUrl: new URL(
            "standard_fonts/",
            base
        ).href,
    });
}
