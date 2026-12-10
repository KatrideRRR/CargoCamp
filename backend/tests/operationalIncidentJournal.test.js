"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
    createIncidentJournal,
} = require("../services/operationalIncidentJournal");

const event = {
    incidentId: "CC-ab123456",
    severity: "high",
    module: "mysql",
    phase: "transaction",
    errorType: "DatabaseError",
    errorCode: "ER_LOCK_DEADLOCK",
    timestamp: "2026-12-10T12:00:00.000Z",
    occurrence: 1,
};

function fixture(t) {
    const directory = fs.mkdtempSync(
        path.join(os.tmpdir(), "cc-journal-")
    );

    t.after(() => {
        fs.rmSync(directory, {
            recursive: true,
            force: true,
        });
    });

    return directory;
}

test("journal persists after reopening", t => {
    const directory = fixture(t);

    createIncidentJournal({ directory }).append(event);

    createIncidentJournal({ directory }).append({
        ...event,
        occurrence: 2,
    });

    const file = path.join(
        directory,
        "incidents.jsonl"
    );

    const rows = fs.readFileSync(file, "utf8")
        .trim()
        .split("\n")
        .map(JSON.parse);

    assert.equal(rows.length, 2);
    assert.equal(rows[1].occurrence, 2);
    assert.equal(rows[0].incidentId, rows[1].incidentId);
});

test("journal files have private permissions", t => {
    const directory = fixture(t);

    createIncidentJournal({ directory }).append(event);

    assert.equal(
        fs.statSync(directory).mode & 0o777,
        0o700
    );

    assert.equal(
        fs.statSync(
            path.join(directory, "incidents.jsonl")
        ).mode & 0o777,
        0o600
    );
});

test("journal excludes non-allowlisted fields", t => {
    const directory = fixture(t);

    createIncidentJournal({ directory }).append({
        ...event,
        message: "private-message",
        stack: "private-stack",
        password: "private-password",
        headers: {
            authorization: "private-token",
        },
        sql: "private-sql",
    });

    const raw = fs.readFileSync(
        path.join(directory, "incidents.jsonl"),
        "utf8"
    );

    assert.equal(raw.includes("private-"), false);
    assert.match(raw, /ER_LOCK_DEADLOCK/);
});

test("journal rotates and respects size limits", t => {
    const directory = fixture(t);

    const journal = createIncidentJournal({
        directory,
        maxBytes: 1024,
        archives: 2,
    });

    for (let i = 1; i <= 50; i++) {
        journal.append({
            ...event,
            occurrence: i,
        });
    }

    const files = fs.readdirSync(directory).sort();

    assert.deepEqual(files, [
        "incidents.jsonl",
        "incidents.jsonl.1",
        "incidents.jsonl.2",
    ]);

    for (const file of files) {
        const full = path.join(directory, file);

        assert.ok(fs.statSync(full).size <= 1024);

        const rows = fs.readFileSync(full, "utf8")
            .trim()
            .split("\n")
            .map(JSON.parse);

        assert.ok(rows.length > 0);
    }

    const active = fs.readFileSync(
        path.join(directory, "incidents.jsonl"),
        "utf8"
    ).trim().split("\n").map(JSON.parse);

    assert.equal(active.at(-1).occurrence, 50);
});

test("journal rejects symbolic links", t => {
    const directory = fixture(t);

    const target = path.join(directory, "target");
    fs.writeFileSync(target, "untouched");

    fs.symlinkSync(
        target,
        path.join(directory, "incidents.jsonl")
    );

    const journal = createIncidentJournal({
        directory,
    });

    assert.throws(() => journal.append(event));

    assert.equal(
        fs.readFileSync(target, "utf8"),
        "untouched"
    );
});

test("journal rejects oversized entries", t => {
    const directory = fixture(t);

    const journal = createIncidentJournal({
        directory,
        maxBytes: 10,
    });

    assert.throws(() => journal.append(event));

    assert.equal(fs.readdirSync(directory).length, 0);
});

test("journal rejects invalid rotation configuration", t => {
    const directory = fixture(t);

    for (const options of [
        { archives: 0 },
        { archives: 21 },
        { maxBytes: -1 },
    ]) {
        assert.throws(() => createIncidentJournal({
            directory,
            ...options,
        }));
    }
});


test("monitor state survives journal reopening", t => {
    const directory = fixture(t);

    const state = [
        {
            incidentId: "CC-ab123456",
            total: 3,
            pending: 2,
        },
    ];

    const journal = createIncidentJournal({ directory });

    assert.deepEqual(journal.loadState(), []);

    journal.saveState(state);

    const reopened = createIncidentJournal({ directory });

    assert.deepEqual(reopened.loadState(), state);

    const file = path.join(
        directory,
        "monitor-state.json"
    );

    assert.equal(
        fs.statSync(file).mode & 0o777,
        0o600
    );

    assert.deepEqual(
        fs.readdirSync(directory),
        ["monitor-state.json"]
    );
});

test("corrupted monitor state is rejected", t => {
    const directory = fixture(t);
    const journal = createIncidentJournal({ directory });

    fs.writeFileSync(
        path.join(directory, "monitor-state.json"),
        "{invalid-json"
    );

    assert.throws(() => journal.loadState());

    journal.saveState([]);

    assert.deepEqual(journal.loadState(), []);
});

test("monitor state rejects symbolic links", t => {
    const directory = fixture(t);
    const journal = createIncidentJournal({ directory });

    const target = path.join(directory, "target");

    fs.writeFileSync(target, "untouched");

    fs.symlinkSync(
        target,
        path.join(directory, "monitor-state.json")
    );

    assert.throws(() => journal.loadState());
    assert.throws(() => journal.saveState([]));

    assert.equal(
        fs.readFileSync(target, "utf8"),
        "untouched"
    );
});
