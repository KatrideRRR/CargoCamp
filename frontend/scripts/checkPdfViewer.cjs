"use strict";

const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");

const {
    chromium,
    webkit,
} = require("playwright");

const buildRoot = path.resolve(
    __dirname,
    "../build"
);

function createTestPdf() {
    const stream =
        "BT /F1 24 Tf 30 100 Td (CargoCamp PDF test) Tj ET";

    const objects = [
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        "<< /Type /Page /Parent 2 0 R " +
        "/MediaBox [0 0 300 200] " +
        "/Resources << /Font << /F1 4 0 R >> >> " +
        "/Contents 5 0 R >>",
        "<< /Type /Font /Subtype /Type1 " +
        "/BaseFont /Helvetica >>",
        `<< /Length ${Buffer.byteLength(stream)} >>\n` +
        `stream\n${stream}\nendstream`,
    ];

    let pdf = "%PDF-1.4\n";
    const offsets = [0];

    objects.forEach((object, index) => {
        offsets.push(
            Buffer.byteLength(pdf)
        );

        pdf +=
            `${index + 1} 0 obj\n` +
            `${object}\nendobj\n`;
    });

    const xref = Buffer.byteLength(pdf);

    pdf += `xref\n0 ${offsets.length}\n`;
    pdf += "0000000000 65535 f \n";

    for (const offset of offsets.slice(1)) {
        pdf +=
            `${String(offset).padStart(10, "0")} 00000 n \n`;
    }

    pdf +=
        `trailer\n<< /Size ${offsets.length} ` +
        `/Root 1 0 R >>\n` +
        `startxref\n${xref}\n%%EOF\n`;

    return Buffer.from(pdf);
}

const pdf = createTestPdf();

const server = http.createServer(
    async (req, res) => {
        const pathname = new URL(
            req.url,
            "http://127.0.0.1"
        ).pathname;

        if (pathname === "/") {
            res.setHeader(
                "Content-Type",
                "text/html; charset=utf-8"
            );

            return res.end(
                "<!doctype html><canvas id='pdf'></canvas>"
            );
        }

        if (pathname === "/test.pdf") {
            res.setHeader(
                "Content-Type",
                "application/pdf"
            );

            return res.end(pdf);
        }

        if (!pathname.startsWith("/pdfjs/")) {
            res.statusCode = 404;
            return res.end();
        }

        const filename = path.resolve(
            buildRoot,
            `.${pathname}`
        );

        const allowedRoot = path.join(
            buildRoot,
            "pdfjs"
        ) + path.sep;

        if (!filename.startsWith(allowedRoot)) {
            res.statusCode = 403;
            return res.end();
        }

        try {
            const data = await fs.readFile(filename);

            res.setHeader(
                "Content-Type",
                filename.endsWith(".js")
                    ? "application/javascript"
                    : "application/octet-stream"
            );

            res.end(data);
        } catch {
            res.statusCode = 404;
            res.end();
        }
    }
);

async function main() {
    await new Promise(resolve => {
        server.listen(0, "127.0.0.1", resolve);
    });

    const base =
        `http://127.0.0.1:${server.address().port}`;

    for (const [name, engine] of [
        ["Chromium", chromium],
        ["WebKit", webkit],
    ]) {
        const browser = await engine.launch({
            headless: true,
        });

        try {
            const page = await browser.newPage();

            await page.route("**/*", route => {
                if (
                    route.request().url().startsWith(
                        `${base}/`
                    )
                ) {
                    return route.continue();
                }

                return route.abort();
            });

            await page.goto(base);

            const result = await page.evaluate(
                async () => {
                    const pdfjs = await import(
                        "/pdfjs/pdf.js"
                    );

                    pdfjs.GlobalWorkerOptions.workerSrc =
                        "/pdfjs/pdf.worker.js";

                    const task = pdfjs.getDocument({
                        url: "/test.pdf",
                        isEvalSupported: false,
                        standardFontDataUrl:
                            "/pdfjs/standard_fonts/",
                    });

                    try {
                        const pdf = await task.promise;

                        const firstPage =
                            await pdf.getPage(1);

                        const viewport =
                            firstPage.getViewport({
                                scale: 1,
                            });

                        const canvas =
                            document.getElementById("pdf");

                        canvas.width = viewport.width;
                        canvas.height = viewport.height;

                        const context =
                            canvas.getContext("2d");

                        await firstPage.render({
                            canvasContext: context,
                            viewport,
                        }).promise;

                        const pixels =
                            context.getImageData(
                                0,
                                0,
                                canvas.width,
                                canvas.height
                            ).data;

                        let darkPixels = 0;

                        for (
                            let i = 0;
                            i < pixels.length;
                            i += 4
                        ) {
                            if (
                                pixels[i] < 100 &&
                                pixels[i + 3] > 0
                            ) {
                                darkPixels += 1;
                            }
                        }

                        return {
                            pages: pdf.numPages,
                            darkPixels,
                        };
                    } finally {
                        await task.destroy();
                    }
                }
            );

            assert.equal(result.pages, 1);

            assert.ok(
                result.darkPixels > 20,
                "PDF rendered as a blank page"
            );

            console.log(
                `OK: ${name}: PDF rendered`,
                result
            );
        } finally {
            await browser.close();
        }
    }
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
}).finally(() => {
    server.close();
});
