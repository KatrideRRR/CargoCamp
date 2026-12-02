import axios from "axios";

import {
    validatePdfBlob,
    fetchPdfDocument,
    MAX_PDF_SIZE,
} from "../../src/utils/pdfDocuments";

jest.mock("axios");

jest.mock(
    "../../src/utils/axiosInstance",
    () => ({})
);

beforeEach(() => {
    jest.clearAllMocks();
});

test("Принимает корректный заголовок PDF", async () => {
    const blob = new Blob(
        ["%PDF-1.7\nTest document"],
        { type: "application/pdf" }
    );

    const result = await validatePdfBlob(blob);

    expect(result).toBe(blob);
});

test("Восстанавливает MIME-тип PDF", async () => {
    const blob = new Blob(
        ["%PDF-1.7\nTest document"],
        { type: "application/octet-stream" }
    );

    const result = await validatePdfBlob(blob);

    expect(result.type).toBe("application/pdf");
    expect(result.size).toBe(blob.size);
});

test("Отклоняет HTML вместо PDF", async () => {
    const blob = new Blob(
        ["<html>Error</html>"],
        { type: "application/pdf" }
    );

    await expect(
        validatePdfBlob(blob)
    ).rejects.toThrow("не PDF-документ");
});

test("Отклоняет JSON вместо PDF", async () => {
    const blob = new Blob(
        ['{"success":false}'],
        { type: "application/json" }
    );

    await expect(
        validatePdfBlob(blob)
    ).rejects.toThrow();
});

test("Отклоняет пустой документ", async () => {
    await expect(
        validatePdfBlob(new Blob([]))
    ).rejects.toThrow();
});

test("Отклоняет данные, не являющиеся Blob", async () => {
    await expect(
        validatePdfBlob({
            success: true,
        })
    ).rejects.toThrow();
});

test("Отклоняет PDF больше допустимого размера", async () => {
    const blob = new Blob([
        "%PDF-",
        new Uint8Array(MAX_PDF_SIZE),
    ]);

    await expect(
        validatePdfBlob(blob)
    ).rejects.toThrow();
});

test("Получает PDF через XHR", async () => {
    const blob = new Blob(
        ["%PDF-1.7\nTest document"],
        { type: "application/pdf" }
    );

    axios.get.mockResolvedValue({
        data: blob,
    });

    const result = await fetchPdfDocument(
        "/api/contracts/15/file"
    );

    expect(result).toBe(blob);

    expect(axios.get).toHaveBeenCalledWith(
        expect.stringContaining(
            "/api/contracts/15/file"
        ),
        expect.objectContaining({
            adapter: "xhr",
            responseType: "blob",
            timeout: 60000,
            headers: {
                Accept: "application/pdf",
            },
        })
    );
});

test("Не скрывает ошибку сервера", async () => {
    const error = new Error(
        "Access denied"
    );

    axios.get.mockRejectedValue(error);

    await expect(
        fetchPdfDocument(
            "/api/contracts/15/file"
        )
    ).rejects.toBe(error);
});

test("Отклоняет внешний адрес документа", async () => {
    await expect(
        fetchPdfDocument(
            "https://example.com/document.pdf"
        )
    ).rejects.toThrow();

    expect(axios.get).not.toHaveBeenCalled();
});
