import axiosInstance from "./axiosInstance";

import {
    isAdminTokenValid,
    refreshAdminSession,
} from "./adminSession";

export const MAX_PDF_SIZE =
    20 * 1024 * 1024;

function readBlobText(blob) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();

        reader.onload = () => {
            resolve(String(reader.result || ""));
        };

        reader.onerror = () => {
            reject(
                new Error("Не удалось прочитать PDF")
            );
        };

        reader.readAsText(blob);
    });
}

export async function validatePdfBlob(blob) {
    if (
        !(blob instanceof Blob) ||
        blob.size < 5 ||
        blob.size > MAX_PDF_SIZE
    ) {
        throw new Error(
            "Получен некорректный PDF-документ"
        );
    }

    const signature = await readBlobText(
        blob.slice(0, 5)
    );

    if (signature !== "%PDF-") {
        throw new Error(
            "Сервер вернул не PDF-документ"
        );
    }

    return blob.type === "application/pdf"
        ? blob
        : new Blob([blob], {
            type: "application/pdf",
        });
}


export async function fetchPdfDocument(path) {
    if (
        typeof path !== "string" ||
        !/^\/api\/admin\/identity\/orders\/[1-9]\d*\/documents\/(?:legacy|[1-9]\d*)\/file$/.test(path)
    ) {
        throw new Error(
            "Некорректный адрес документа"
        );
    }

    if (!isAdminTokenValid(60000)) {
        await refreshAdminSession();
    }

    const response = await axiosInstance.get(
        path.slice(4),
        {
            responseType: "blob",
            adapter: "xhr",
            timeout: 60000,
            headers: {
                Accept: "application/pdf",
            },
        }
    );

    return validatePdfBlob(response.data);
}
