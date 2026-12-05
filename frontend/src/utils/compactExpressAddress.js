export function compactExpressAddress(address) {
    const original = String(address || "").trim();

    const compact = original
        .split(",")
        .map(part => part.trim())
        .filter(part =>
            part &&
            !/^(Россия|Российская Федерация|Russia|Крым|Республика\s+.+|.+\s+Республика|\d{6})$/i.test(part)
        )
        .join(", ");

    return compact || original;
}
