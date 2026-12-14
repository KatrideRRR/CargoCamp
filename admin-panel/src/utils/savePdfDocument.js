import { Capacitor } from "@capacitor/core";
import {
    Filesystem,
    Directory,
} from "@capacitor/filesystem";
import { Share } from "@capacitor/share";

import {
    validatePdfBlob,
} from "./pdfDocuments";

function normalizeFilename(filename) {
    const safeName = String(
        filename || "document.pdf"
    )
        .replace(/[^a-zA-Z0-9._-]/g, "_")
        .replace(/^\.+/, "")
        .slice(0, 100);

    const normalized =
        safeName || "document.pdf";

    return normalized.toLowerCase().endsWith(".pdf")
        ? normalized
        : `${normalized}.pdf`;
}

function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();

        reader.onload = () => {
            const result = String(
                reader.result || ""
            );

            const separator = result.indexOf(",");

            if (
                separator < 0 ||
                !result.slice(0, separator).includes(";base64")
            ) {
                reject(
                    new Error(
                        "Не удалось преобразовать PDF"
                    )
                );

                return;
            }

            resolve(
                result.slice(separator + 1)
            );
        };

        reader.onerror = () => {
            reject(
                new Error(
                    "Не удалось прочитать PDF"
                )
            );
        };

        reader.readAsDataURL(blob);
    });
}

async function clearExpiredDocuments() {
    try {
        const result = await Filesystem.readdir({
            path: "cargocamp-pdf",
            directory: Directory.Cache,
        });

        const cutoff =
            Date.now() - 24 * 60 * 60 * 1000;

        for (const file of result.files || []) {
            if (
                file.type !== "directory" ||
                !/^\d+-[a-z0-9]+$/.test(file.name)
            ) {
                continue;
            }

            const timestamp = Number(
                file.name.split("-")[0]
            );

            if (timestamp < cutoff) {
                try {
                    await Filesystem.rmdir({
                        path: `cargocamp-pdf/${file.name}`,
                        directory: Directory.Cache,
                        recursive: true,
                    });
                } catch {
                    // Очистка не блокирует скачивание.
                }
            }
        }
    } catch {
        // При первом скачивании папки ещё нет.
    }
}

async function shareNativePdf(blob, filename) {
    const availability = await Share.canShare();

    if (!availability?.value) {
        throw new Error(
            "Системное сохранение файлов недоступно"
        );
    }

    await clearExpiredDocuments();

    const data = await blobToBase64(blob);

    const folder =
        `${Date.now()}-` +
        Math.random().toString(36).slice(2, 12);

    const path =
        `cargocamp-pdf/${folder}/${filename}`;

    const file = await Filesystem.writeFile({
        path,
        data,
        directory: Directory.Cache,
        recursive: true,
    });

    if (!file?.uri) {
        throw new Error(
            "Не удалось сохранить PDF на устройстве"
        );
    }

    await Share.share({
        title: "Документ CargoCamp",
        files: [file.uri],
        dialogTitle: "Сохранить или открыть PDF",
    });

    return true;
}

function downloadWebPdf(blob, filename) {
    const objectUrl = URL.createObjectURL(blob);

    const link = document.createElement("a");

    try {
        link.href = objectUrl;
        link.download = filename;

        document.body.appendChild(link);
        link.click();

        return true;
    } finally {
        link.remove();

        window.setTimeout(() => {
            URL.revokeObjectURL(objectUrl);
        }, 60000);
    }
}

export async function savePdfDocument(
    blob,
    filename
) {
    const pdf = await validatePdfBlob(blob);

    const safeFilename =
        normalizeFilename(filename);

    if (Capacitor.isNativePlatform()) {
        return shareNativePdf(
            pdf,
            safeFilename
        );
    }

    return downloadWebPdf(
        pdf,
        safeFilename
    );
}
