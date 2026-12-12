"use strict";

const { randomUUID, createHash } = require("node:crypto");

const LEVELS = new Set(["critical", "high", "normal", "expected"]);
const LABELS = {
    critical: "КРИТИЧЕСКАЯ",
    high: "ВЫСОКАЯ",
    normal: "ОБЫЧНАЯ",
    expected: "ОЖИДАЕМАЯ",
};

function safeTag(value, fallback = "unknown") {
    const tag = String(value ?? "");
    return /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(tag)
        ? tag
        : fallback;
}

function safeId(value) {
    const number = Number(value);
    return Number.isSafeInteger(number) && number > 0
        ? number
        : null;
}

function requestModule(req) {
    // Используем только фиксированный первый сегмент API.
    // Ни query string, ни произвольные значения пути не отправляем.
    const path = String(req?.originalUrl || "").split("?")[0];
    const match = /^\/api\/([a-z][a-z0-9-]{0,35})(?:\/|$)/i.exec(path);
    if (match) return `api.${match[1].toLowerCase()}`;
    return path.startsWith("/uploads/") ? "uploads" : "http";
}

function classify({ severity, status, module }) {
    if (LEVELS.has(severity)) return severity;
    if (status >= 400 && status < 500) return "expected";
    if (/^(mysql|payments|payment|billing|node|migration|reconciliation)(\.|$)/.test(module)) {
        return "high";
    }
    return "normal";
}

function createErrorMonitor({
    send,
    log = () => {},
    saveState = () => {},
    retentionMs = 7 * 24 * 60 * 60_000,
    now = () => Date.now(),
    windowMs = 60 * 60_000,
    retryMs = 60_000,
    maxGroups = 500,
    maxPerMinute = 10,
} = {}) {
    if (typeof send !== "function") throw new TypeError("send is required");
    const groups = new Map();

    function prune() {
        let changed = false;

        for (const [key, group] of groups) {
            if (
                !group.inFlight &&
                group.pending === 0 &&
                now() - group.lastAt > retentionMs
            ) {
                groups.delete(key);
                changed = true;
            }
        }

        return changed;
    }

    function persist() {
        try {
            saveState(
                [...groups.entries()].map(
                    ([fingerprint, group]) => ({
                        fingerprint,
                        incidentId: group.incidentId,
                        module: group.module,
                        phase: group.phase,
                        level: group.level,
                        errorType: group.errorType,
                        errorCode: group.errorCode,
                        httpStatus: group.httpStatus,
                        method: group.method,
                        userId: group.userId,
                        orderId: group.orderId,
                        firstAt: group.firstAt,
                        lastAt: group.lastAt,
                        nextAt: group.nextAt,
                        total: group.total,
                        pending: group.pending,
                    })
                )
            );
        } catch {
            // Persistence failure must not block alerts.
        }
    }

    function restore(entries) {
        if (!Array.isArray(entries)) return 0;

        let restored = 0;

        for (const entry of entries.slice(0, maxGroups)) {
            if (!entry || typeof entry !== "object") {
                continue;
            }

            if (
                typeof entry.fingerprint !== "string" ||
                !/^[a-f0-9]{64}$/.test(entry.fingerprint) ||
                typeof entry.incidentId !== "string" ||
                !/^CC-[a-f0-9]{8}$/.test(entry.incidentId) ||
                !LEVELS.has(entry.level) ||
                entry.level === "expected"
            ) {
                continue;
            }

            const numbers = [
                entry.firstAt,
                entry.lastAt,
                entry.nextAt,
                entry.total,
                entry.pending,
            ];

            if (
                !numbers.every(value =>
                    Number.isSafeInteger(value) &&
                    value >= 0
                ) ||
                entry.total < 1 ||
                entry.pending > entry.total ||
                entry.firstAt > entry.lastAt ||
                entry.lastAt > now() ||
                (
                    entry.pending === 0 &&
                    now() - entry.lastAt > retentionMs
                )
            ) {
                continue;
            }

            const group = {
                incidentId: entry.incidentId,
                module: safeTag(entry.module),
                phase: safeTag(entry.phase),
                level: entry.level,
                errorType: safeTag(entry.errorType, "Error"),
                errorCode: safeTag(
                    entry.errorCode,
                    "UNSPECIFIED"
                ),
                httpStatus:
                    Number.isInteger(entry.httpStatus) &&
                    entry.httpStatus >= 100 &&
                    entry.httpStatus <= 599
                        ? entry.httpStatus
                        : null,
                method: safeTag(entry.method, ""),
                userId: safeId(entry.userId),
                orderId: safeId(entry.orderId),
                firstAt: entry.firstAt,
                lastAt: entry.lastAt,
                nextAt: Math.min(
                    entry.nextAt,
                    now() + Math.max(windowMs, retryMs)
                ),
                total: entry.total,
                pending: entry.pending,
                inFlight: false,
            };

            const expectedFingerprint = createHash("sha256")
                .update(JSON.stringify([
                    group.module,
                    group.phase,
                    group.level,
                    group.errorType,
                    group.errorCode,
                    group.httpStatus,
                    group.method,
                ]))
                .digest("hex");

            if (
                expectedFingerprint !== entry.fingerprint ||
                groups.has(expectedFingerprint) ||
                groups.size >= maxGroups
            ) {
                continue;
            }

            groups.set(expectedFingerprint, group);
            restored += 1;
        }

        return restored;
    }
    let bucketTime = now();
    let bucketUsed = 0;
    let overflowCriticalNextAt = 0;

    function findEvictionCandidate() {
        let candidate = null;

        for (const [key, group] of groups) {
            if (
                group.inFlight ||
                group.pending > 0 ||
                group.level === "critical"
            ) {
                continue;
            }

            if (
                !candidate ||
                group.lastAt < candidate.lastAt
            ) {
                candidate = {
                    key,
                    lastAt: group.lastAt,
                };
            }
        }

        return candidate?.key ?? null;
    }

    function takeRateSlot() {
        const time = now();
        if (time - bucketTime >= 60_000) {
            bucketTime = time;
            bucketUsed = 0;
        }
        if (bucketUsed >= maxPerMinute) return false;
        bucketUsed += 1;
        return true;
    }

    async function deliver(group) {
        if (group.inFlight || group.pending === 0 || now() < group.nextAt) {
            return { skipped: true };
        }
        if (group.level !== "critical" && !takeRateSlot()) {
            group.nextAt = now() + 60_000;
            persist();
            return { skipped: true, rateLimited: true };
        }

        group.inFlight = true;
        group.nextAt = now() + windowMs;
        const batchSize = group.pending;
        const body = [
            `Инцидент: ${group.incidentId}`,
            `Уровень: ${LABELS[group.level]}`,
            `Модуль: ${group.module}`,
            `Операция: ${group.phase}`,
            `Время UTC: ${new Date(now()).toISOString()}`,
            `Первое событие UTC: ${new Date(group.firstAt).toISOString()}`,
            `Тип: ${group.errorType}`,
            `Код: ${group.errorCode}`,
            group.httpStatus ? `HTTP: ${group.httpStatus}` : null,
            group.method ? `Метод: ${group.method}` : null,
            group.userId ? `User ID (первое событие): ${group.userId}` : null,
            group.orderId ? `Order ID (первое событие): ${group.orderId}` : null,
            `Событий за окно: ${batchSize}`,
            `Всего в группе: ${group.total}`,
            "Описание: операция завершилась технической ошибкой; детали доступны в защищённых логах сервера.",
        ].filter(Boolean).join("\n");

        try {
            const response = await send({
                topic: "system",
                severity:
                    group.level === "critical"
                        ? "critical"
                        : group.level === "high"
                            ? "warning"
                            : "info",
                title: `CargoCamp: ${LABELS[group.level]} ошибка`,
                message: body,
            });
            if (response?.success !== true) {
                group.nextAt = now() + retryMs;
                return { success: false };
            }
            group.pending = Math.max(0, group.pending - batchSize);
            return { success: true, incidentId: group.incidentId };
        } catch {
            group.nextAt = now() + retryMs;
            return { success: false };
        } finally {
            group.inFlight = false;
            persist();
        }
    }

    async function record({
        error = null,
        req = null,
        module = null,
        phase = "operation",
        severity = null,
        userId = null,
        orderId = null,
    } = {}) {
        const moduleKey = safeTag(module || requestModule(req));
        const errorType = safeTag(error?.name, "Error");
        const errorCode = safeTag(
            error?.code ??
            error?.original?.code ??
            error?.parent?.code ??
            error?.cause?.code,
            "UNSPECIFIED"
        );
        const numericStatus = Number(
            error?.httpStatus ?? error?.status ?? error?.statusCode ?? 0
        );
        const httpStatus = Number.isInteger(numericStatus) &&
            numericStatus >= 100 && numericStatus <= 599
            ? numericStatus
            : null;
        const level = classify({
            severity,
            status: httpStatus,
            module: moduleKey,
        });
        if (level === "expected") return { skipped: true, reason: "expected" };

        const operation = safeTag(phase);
        const method = safeTag(req?.method, "");
        const fingerprint = createHash("sha256")
            .update(JSON.stringify([moduleKey, operation, level, errorType, errorCode, httpStatus, method]))
            .digest("hex");

        prune();

        let group = groups.get(fingerprint);
        if (!group) {
            if (groups.size >= maxGroups) {
                const candidate = findEvictionCandidate();

                if (candidate !== null) {
                    groups.delete(candidate);
                } else {
                    const incidentId =
                        `CC-${randomUUID().slice(0, 8)}`;

                    try {
                        log({
                            event: "operational_error",
                            timestamp:
                                new Date(now()).toISOString(),
                            incidentId,
                            severity: level,
                            module: moduleKey,
                            phase: operation,
                            errorType,
                            errorCode,
                            httpStatus,
                            method,
                            occurrence: 1,
                        });
                    } catch {
                        // Monitoring must not block requests.
                    }

                    if (
                        level === "critical" &&
                        now() >= overflowCriticalNextAt
                    ) {
                        overflowCriticalNextAt =
                            now() + 60_000;

                        try {
                            await send({
                                topic: "system",
                                title:
                                    "CargoCamp: КРИТИЧЕСКАЯ ошибка",
                                message: [
                                    `Инцидент: ${incidentId}`,
                                    `Модуль: ${moduleKey}`,
                                    `Операция: ${operation}`,
                                    `Тип: ${errorType}`,
                                    `Код: ${errorCode}`,
                                    "Очередь мониторинга переполнена.",
                                    "Подробности: журнал инцидентов.",
                                ].join("\\n"),
                            });
                        } catch {
                            // Existing incidents remain preserved.
                        }
                    }

                    return {
                        skipped: true,
                        reason: "group_capacity",
                        incidentId,
                    };
                }
            }
            group = {
                incidentId: `CC-${randomUUID().slice(0, 8)}`,
                module: moduleKey,
                phase: operation,
                level,
                errorType,
                errorCode,
                httpStatus,
                method,
                userId: safeId(userId ?? req?.user?.id),
                orderId: safeId(orderId),
                firstAt: now(),
                lastAt: now(),
                nextAt: 0,
                total: 0,
                pending: 0,
                inFlight: false,
            };
            groups.set(fingerprint, group);
        }
        group.total += 1;
        group.pending += 1;
        group.lastAt = now();

        persist();

        try {
            log({
                event: "operational_error",
                timestamp: new Date(now()).toISOString(),
                incidentId: group.incidentId,
                severity: level,
                module: moduleKey,
                phase: operation,
                errorType,
                errorCode,
                httpStatus,
                method,
                occurrence: group.total,
            });
        } catch {
            // Ошибка журнала не должна ломать
            // основной запрос или отправку уведомлений.
        }

        return deliver(group);
    }

    async function flush() {
        if (prune()) persist();
        // Сервер вызывает flush раз в минуту: так отправляется
        // сводка повторов даже при отсутствии новых ошибок.
        return Promise.all([...groups.values()].map(deliver));
    }

    return { record, flush, restore };
}

function createHttpErrorObserver({ notifySystemError }) {
    if (typeof notifySystemError !== "function") {
        throw new TypeError("notifySystemError is required");
    }
    return (req, res, next) => {
        res.once("finish", () => {
            if (
                res.statusCode < 500 ||
                res.locals?.cargoCampErrorReported
            ) return;

            // Перехватывает даже ошибки, которые маршрут обработал
            // собственным catch и отправил res.status(500).
            try {
                void Promise.resolve(notifySystemError({
                    error: {
                        name: "HttpResponseError",
                        code: `HTTP_${res.statusCode}`,
                        status: res.statusCode,
                    },
                    req,
                    phase: "http_response",
                })).catch(() => {});
            } catch {
                // Мониторинг не влияет на пользовательский запрос.
            }
        });
        next();
    };
}

module.exports = {
    createErrorMonitor,
    createHttpErrorObserver,
};
