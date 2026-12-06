// backend/config/tbankClient.js

const crypto = require("crypto");

const TBANK_API_URL = "https://securepay.tinkoff.ru/v2";

const TERMINAL_KEY = process.env.TBANK_TERMINAL_KEY;
const PASSWORD = process.env.TBANK_PASSWORD;

if (!TERMINAL_KEY || !PASSWORD) {
    console.warn("⚠️ TBANK_TERMINAL_KEY или TBANK_PASSWORD не заданы в .env");
}

function normalizeTBankValue(value) {
    if (value === null || value === undefined) return null;

    if (typeof value === "boolean") {
        return value ? "true" : "false";
    }

    return String(value);
}

/**
 * Токен Т-Банка:
 * 1. Берём только простые поля верхнего уровня.
 * 2. НЕ берём Token.
 * 3. НЕ берём вложенные объекты: DATA, Data, Receipt и т.д.
 * 4. Добавляем Password.
 * 5. Сортируем ключи.
 * 6. Склеиваем значения.
 * 7. SHA-256.
 */
function makeToken(payload = {}) {
    const tokenPayload = {};

    for (const [key, value] of Object.entries(payload)) {
        if (key === "Token") continue;

        // Вложенные объекты в токене не участвуют
        if (value && typeof value === "object") continue;

        const normalized = normalizeTBankValue(value);
        if (normalized === null) continue;

        tokenPayload[key] = normalized;
    }

    tokenPayload.Password = String(PASSWORD || "");

    const concat = Object.keys(tokenPayload)
        .sort()
        .map((key) => tokenPayload[key])
        .join("");

    return crypto
        .createHash("sha256")
        .update(concat, "utf8")
        .digest("hex");
}

function safeBankErrorCode(value) {
    if (
        typeof value !== "string" &&
        typeof value !== "number"
    ) {
        return null;
    }

    const code = String(value);

    return /^[0-9]{1,10}$/.test(code)
        ? code
        : null;
}

function createTBankError({
    errorCode,
    httpStatus = null,
} = {}) {
    const bankCode = safeBankErrorCode(errorCode);

    const message = bankCode === "3001"
        ? "Оплата через СБП временно недоступна. Выберите другой способ оплаты."
        : bankCode
            ? `Ошибка Т-Банка (код ${bankCode})`
            : "Не удалось выполнить операцию Т-Банка";

    const error = new Error(message);

    error.name = "TBankApiError";
    error.code = bankCode
        ? `TBANK_${bankCode}`
        : "TBANK_REQUEST_FAILED";

    error.bankErrorCode = bankCode;

    if (
        Number.isInteger(httpStatus) &&
        httpStatus >= 100 &&
        httpStatus <= 599
    ) {
        error.bankHttpStatus = httpStatus;
    }

    return error;
}

async function requestTBank(method, payload = {}) {
    const body = {
        TerminalKey: TERMINAL_KEY,
        ...payload,
    };

    body.Token = makeToken(body);

    const response = await fetch(`${TBANK_API_URL}/${method}`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15000),
    });

    const data = await response.json().catch(() => null);

    if (!response.ok) {
        console.error("TBank HTTP error:", {
            method,
            httpStatus: response.status,
            errorCode: safeBankErrorCode(
                data?.ErrorCode
            ),
        });

        throw createTBankError({
            errorCode: data?.ErrorCode,
            httpStatus: response.status,
        });
    }

    // GetCardList возвращает массив,
    // а не объект с полем Success.
    if (
        method === "GetCardList" &&
        Array.isArray(data)
    ) {
        return data;
    }

    if (!data?.Success) {
        console.error("TBank API error:", {
            method,
            errorCode: safeBankErrorCode(
                data?.ErrorCode
            ),
        });

        throw createTBankError({
            errorCode: data?.ErrorCode,
        });
    }

    return data;
}

function verifyNotificationToken(body = {}) {
    if (
        !PASSWORD ||
        !TERMINAL_KEY ||
        !body ||
        typeof body !== "object" ||
        Array.isArray(body) ||
        typeof body.TerminalKey !== "string" ||
        body.TerminalKey !== TERMINAL_KEY ||
        typeof body.Token !== "string" ||
        !/^[a-f0-9]{64}$/i.test(body.Token)
    ) {
        return false;
    }

    const expectedToken = makeToken(body);

    const expected = Buffer.from(
        expectedToken,
        "hex"
    );

    const received = Buffer.from(
        body.Token,
        "hex"
    );

    return (
        expected.length === received.length &&
        crypto.timingSafeEqual(
            expected,
            received
        )
    );
}

module.exports = {
    requestTBank,
    makeToken,
    verifyNotificationToken,
};