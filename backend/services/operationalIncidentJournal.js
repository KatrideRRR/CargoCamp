"use strict";

const fs = require("node:fs");
const path = require("node:path");

function createIncidentJournal({
    directory,
    maxBytes = 10 * 1024 * 1024,
    archives = 5,
} = {}) {
    if (!directory) {
        throw new TypeError("Journal directory is required");
    }

    if (
        !Number.isSafeInteger(maxBytes) ||
        maxBytes <= 0 ||
        !Number.isSafeInteger(archives) ||
        archives < 1 ||
        archives > 20
    ) {
        throw new TypeError("Invalid journal limits");
    }

    const root = path.resolve(directory);

    fs.mkdirSync(root, {
        recursive: true,
        mode: 0o700,
    });

    const rootStat = fs.lstatSync(root);

    if (
        !rootStat.isDirectory() ||
        rootStat.isSymbolicLink()
    ) {
        throw new Error("Unsafe journal directory");
    }

    fs.chmodSync(root, 0o700);

    const filename = path.join(
        root,
        "incidents.jsonl"
    );

    function safeFileStat(file) {
        try {
            const stat = fs.lstatSync(file);

            if (
                !stat.isFile() ||
                stat.isSymbolicLink() ||
                stat.nlink !== 1
            ) {
                throw new Error("Unsafe journal file");
            }

            return stat;
        } catch (error) {
            if (error.code === "ENOENT") return null;
            throw error;
        }
    }

    function rotate() {
        for (let i = archives; i >= 1; i--) {
            const destination = `${filename}.${i}`;

            const source = i === 1
                ? filename
                : `${filename}.${i - 1}`;

            safeFileStat(destination);

            if (safeFileStat(source)) {
                fs.renameSync(source, destination);
            }
        }
    }

    function safeTag(value) {
        return typeof value === "string" &&
            /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(value)
            ? value
            : null;
    }

    function append(event) {
        // Только явно разрешенные поля.
        // Не сериализуем исходный объект ошибки.
        const entry = {
            event: "operational_error",

            timestamp:
                typeof event.timestamp === "string" &&
                /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
                    .test(event.timestamp)
                    ? event.timestamp
                    : new Date().toISOString(),

            incidentId:
                typeof event.incidentId === "string" &&
                /^CC-[a-f0-9]{8}$/.test(event.incidentId)
                    ? event.incidentId
                    : null,

            severity: safeTag(event.severity),
            module: safeTag(event.module),
            phase: safeTag(event.phase),
            errorType: safeTag(event.errorType),
            errorCode: safeTag(event.errorCode),
            method: safeTag(event.method),

            httpStatus:
                Number.isInteger(event.httpStatus) &&
                event.httpStatus >= 100 &&
                event.httpStatus <= 599
                    ? event.httpStatus
                    : null,

            occurrence:
                Number.isSafeInteger(event.occurrence) &&
                event.occurrence > 0
                    ? event.occurrence
                    : null,
        };

        const line = JSON.stringify(entry) + "\n";
        const size = Buffer.byteLength(line);

        if (size > maxBytes) {
            throw new Error("Journal entry exceeds limit");
        }

        const stat = safeFileStat(filename);

        if (stat && stat.size + size > maxBytes) {
            rotate();
        }

        const fd = fs.openSync(
            filename,
            fs.constants.O_WRONLY |
            fs.constants.O_CREAT |
            fs.constants.O_APPEND |
            fs.constants.O_NOFOLLOW,
            0o600
        );

        try {
            const openedStat = fs.fstatSync(fd);

            if (
                !openedStat.isFile() ||
                openedStat.nlink !== 1
            ) {
                throw new Error("Unsafe journal descriptor");
            }

            fs.fchmodSync(fd, 0o600);
            fs.writeFileSync(fd, line, "utf8");
        } finally {
            fs.closeSync(fd);
        }
    }

    const stateFile = path.join(
        root,
        "monitor-state.json"
    );

    const maxStateBytes = 2 * 1024 * 1024;

    function loadState() {
        const stat = safeFileStat(stateFile);

        if (!stat) return [];

        if (stat.size > maxStateBytes) {
            throw new Error("Monitor state exceeds limit");
        }

        const fd = fs.openSync(
            stateFile,
            fs.constants.O_RDONLY |
            fs.constants.O_NOFOLLOW
        );

        try {
            const opened = fs.fstatSync(fd);

            if (
                !opened.isFile() ||
                opened.nlink !== 1 ||
                opened.size > maxStateBytes
            ) {
                throw new Error("Unsafe monitor state");
            }

            const parsed = JSON.parse(
                fs.readFileSync(fd, "utf8")
            );

            if (
                parsed.version !== 1 ||
                !Array.isArray(parsed.groups)
            ) {
                throw new Error("Invalid monitor state");
            }

            return parsed.groups;
        } finally {
            fs.closeSync(fd);
        }
    }

    function saveState(groups) {
        const payload = JSON.stringify({
            version: 1,
            groups,
        });

        if (
            Buffer.byteLength(payload) >
            maxStateBytes
        ) {
            throw new Error("Monitor state exceeds limit");
        }

        safeFileStat(stateFile);

        const temporaryDirectory = fs.mkdtempSync(
            path.join(root, ".state-")
        );

        const temporaryFile = path.join(
            temporaryDirectory,
            "state.json"
        );

        try {
            const fd = fs.openSync(
                temporaryFile,
                fs.constants.O_WRONLY |
                fs.constants.O_CREAT |
                fs.constants.O_EXCL |
                fs.constants.O_NOFOLLOW,
                0o600
            );

            try {
                fs.writeFileSync(fd, payload, "utf8");
                fs.fsyncSync(fd);
            } finally {
                fs.closeSync(fd);
            }

            fs.renameSync(temporaryFile, stateFile);

            const directoryFd = fs.openSync(
                root,
                fs.constants.O_RDONLY
            );

            try {
                fs.fsyncSync(directoryFd);
            } finally {
                fs.closeSync(directoryFd);
            }
        } finally {
            fs.rmSync(temporaryDirectory, {
                recursive: true,
                force: true,
            });
        }
    }

    return {
        append,
        loadState,
        saveState,
    };
}

module.exports = {
    createIncidentJournal,
};
