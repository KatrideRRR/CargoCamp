import {
    readPdfBytes,
} from "../../src/utils/readPdfBytes";

test("Читает PDF как массив байтов", async () => {
    const blob = new Blob(
        ["%PDF-1.7"],
        { type: "application/pdf" }
    );

    const result = await readPdfBytes(blob);

    expect(result).toBeInstanceOf(Uint8Array);

    expect(
        Array.from(result)
    ).toEqual([
        37, 80, 68, 70, 45, 49, 46, 55,
    ]);
});

test("Сохраняет исходные бинарные данные", async () => {
    const bytes = new Uint8Array([
        0, 1, 128, 254, 255,
    ]);

    const result = await readPdfBytes(
        new Blob([bytes])
    );

    expect(
        Array.from(result)
    ).toEqual(
        Array.from(bytes)
    );
});

test("Отклоняет пустой документ", async () => {
    await expect(
        readPdfBytes(new Blob([]))
    ).rejects.toThrow();
});

test("Отклоняет объект вместо Blob", async () => {
    await expect(
        readPdfBytes({
            success: true,
        })
    ).rejects.toThrow();
});
