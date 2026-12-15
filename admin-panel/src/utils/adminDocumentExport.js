import JSZip from "jszip";

import { Capacitor } from "@capacitor/core";
import {
    Filesystem,
    Directory,
} from "@capacitor/filesystem";
import { Share } from "@capacitor/share";

import axiosInstance from "./axiosInstance";

import {
    isAdminTokenValid,
    refreshAdminSession,
} from "./adminSession";

import {
    fetchPdfDocument,
} from "./pdfDocuments";

const MAX_ARCHIVE_BYTES = 100 * 1024 * 1024;

function validId(value) {
    return /^[1-9]\d*$/.test(String(value));
}

function safeFilename(value) {
    return String(value)
        .replace(/[^a-zA-Z0-9._-]/g, "_")
        .replace(/^\.+/, "")
        .slice(0, 150);
}

function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();

        reader.onload = () => {
            const result = String(reader.result || "");
            const separator = result.indexOf(",");

            if (
                separator < 0 ||
                !result.slice(0, separator).includes(";base64")
            ) {
                reject(new Error("Не удалось прочитать файл"));
                return;
            }

            resolve(result.slice(separator + 1));
        };

        reader.onerror = () => {
            reject(new Error("Не удалось прочитать файл"));
        };

        reader.readAsDataURL(blob);
    });
}

async function clearExpiredExports() {
    try {
        const result = await Filesystem.readdir({
            path: "cargocamp-admin-exports",
            directory: Directory.Cache,
        });

        const cutoff = Date.now() - 86400000;

        for (const file of result.files || []) {
            if (
                file.type !== "directory" ||
                !/^\d+-[a-z0-9]+$/.test(file.name)
            ) {
                continue;
            }

            if (Number(file.name.split("-")[0]) < cutoff) {
                try {
                    await Filesystem.rmdir({
                        path: `cargocamp-admin-exports/${file.name}`,
                        directory: Directory.Cache,
                        recursive: true,
                    });
                } catch {
                    // Cleanup must not block export.
                }
            }
        }
    } catch {
        // Directory may not exist yet.
    }
}

async function saveExport(blob, filename) {
    const name = safeFilename(filename);

    if (Capacitor.isNativePlatform()) {
        const availability = await Share.canShare();

        if (!availability?.value) {
            throw new Error(
                "Системное сохранение файлов недоступно"
            );
        }

        await clearExpiredExports();

        const folder =
            `${Date.now()}-` +
            Math.random().toString(36).slice(2, 12);

        const file = await Filesystem.writeFile({
            path: `cargocamp-admin-exports/${folder}/${name}`,
            data: await blobToBase64(blob),
            directory: Directory.Cache,
            recursive: true,
        });

        if (!file?.uri) {
            throw new Error("Не удалось сохранить файл");
        }

        await Share.share({
            title: "Документы CargoCamp",
            files: [file.uri],
            dialogTitle: "Сохранить документы",
        });

        return;
    }

    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");

    try {
        link.href = url;
        link.download = name;

        document.body.appendChild(link);
        link.click();
    } finally {
        link.remove();

        setTimeout(() => {
            URL.revokeObjectURL(url);
        }, 60000);
    }
}

export async function exportContractEvidence(doc) {
    if (
        !doc.evidenceAvailable ||
        !validId(doc.id)
    ) {
        throw new Error(
            "Отчёт по документу недоступен"
        );
    }

    if (!isAdminTokenValid(60000)) {
        await refreshAdminSession();
    }

    const response = await axiosInstance.get(
        `/admin/identity/contracts/${doc.id}/evidence`,
        {
            responseType: "blob",
            adapter: "xhr",
            timeout: 60000,
        }
    );

    const blob = response.data;

    if (!(blob instanceof Blob)) {
        throw new Error("Некорректный отчёт");
    }

    // Validate JSON without modifying original bytes.
    JSON.parse(await blob.text());

    await saveExport(
        new Blob([blob], {
            type: "application/json",
        }),
        `cargocamp-evidence-${doc.id}.json`
    );
}

export async function exportOrderDocuments({
    orderId,
    documents,
    onProgress,
}) {
    if (!validId(orderId)) {
        throw new Error("Некорректный номер заказа");
    }

    const available = documents.filter(
        doc => doc.pdfAvailable
    );

    if (!available.length) {
        throw new Error("Нет доступных PDF");
    }

    const zip = new JSZip();
    let totalBytes = 0;
    const manifest = [];

    for (let index = 0; index < available.length; index++) {
        const doc = available[index];

        if (
            String(doc.orderId) !== String(orderId) ||
            !(doc.id === "legacy" || validId(doc.id))
        ) {
            throw new Error("Некорректный документ");
        }

        onProgress?.(
            index + 1,
            available.length
        );

        const blob = await fetchPdfDocument(
            `/api/admin/identity/orders/${orderId}` +
            `/documents/${doc.id}/file`
        );

        totalBytes += blob.size;

        if (totalBytes > MAX_ARCHIVE_BYTES) {
            throw new Error(
                "Документы превышают 100 МБ. " +
                "Скачайте их по отдельности."
            );
        }

        const name = safeFilename(
            `${doc.type}-${orderId}-${doc.id}` +
            `${doc.version != null ? `-v${doc.version}` : ""}.pdf`
        );

        zip.file(
            name,
            await blob.arrayBuffer()
        );

        manifest.push({
            filename: name,
            documentId: doc.id,
            type: doc.type,
            version: doc.version,
            documentHash: doc.documentHash,
            status: doc.status,
        });
    }

    zip.file(
        "manifest.json",
        JSON.stringify({
            orderId,
            exportedAt: new Date().toISOString(),
            documents: manifest,
            unavailableDocuments: documents
                .filter(doc => !doc.pdfAvailable)
                .map(doc => ({
                    id: doc.id,
                    type: doc.type,
                    version: doc.version,
                })),
        }, null, 2)
    );

    const blob = await zip.generateAsync({
        type: "blob",
        compression: "STORE",
    });

    await saveExport(
        blob,
        `cargocamp-order-${orderId}-documents.zip`
    );
}
