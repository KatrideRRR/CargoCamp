export function readPdfBytes(blob) {
    return new Promise((resolve, reject) => {
        if (!(blob instanceof Blob) || !blob.size) {
            reject(
                new Error("Некорректный PDF")
            );
            return;
        }

        const reader = new FileReader();

        reader.onload = () => {
            if (!(reader.result instanceof ArrayBuffer)) {
                reject(
                    new Error("Не удалось прочитать PDF")
                );
                return;
            }

            resolve(
                new Uint8Array(reader.result)
            );
        };

        reader.onerror = () => {
            reject(
                new Error("Ошибка чтения PDF")
            );
        };

        reader.onabort = () => {
            reject(
                new Error("Чтение PDF прервано")
            );
        };

        reader.readAsArrayBuffer(blob);
    });
}
