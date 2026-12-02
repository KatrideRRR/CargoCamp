"use strict";

const fs = require("node:fs");
const path = require("node:path");

const packageRoot = path.dirname(
    require.resolve("pdfjs-dist/package.json")
);

const target = path.resolve(
    __dirname,
    "../public/pdfjs"
);

fs.mkdirSync(target, {
    recursive: true,
});

for (const filename of [
    "pdf.mjs",
    "pdf.worker.mjs",
]) {
    fs.copyFileSync(
        path.join(
            packageRoot,
            "legacy/build",
            filename
        ),
        path.join(target, filename)
    );
}

for (const directory of [
    "cmaps",
    "standard_fonts",
]) {
    fs.cpSync(
        path.join(packageRoot, directory),
        path.join(target, directory),
        {
            recursive: true,
        }
    );
}

console.log(
    "OK: local PDF.js resources prepared"
);
