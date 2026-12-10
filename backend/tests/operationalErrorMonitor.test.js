"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const {
    createErrorMonitor,
    createHttpErrorObserver,
} = require("../services/operationalErrorMonitor");

test("expected 4xx never goes to Telegram", async () => {
    const sent = [];
    const monitor = createErrorMonitor({ send: async (x) => { sent.push(x); return {success:true}; } });
    for (const status of [400, 401, 403, 404, 409, 429]) {
        await monitor.record({ error: { name: "ValidationError", status }, module: "api.auth" });
    }
    assert.equal(sent.length, 0);
});

test("system message excludes raw error, stack and sensitive URL", async () => {
    const sent = [];
    const monitor = createErrorMonitor({ send: async (x) => { sent.push(x); return { success: true }; } });
    const error = new Error("password=my-pass sms_code=123456 phone=+79999999999");
    error.code = "ER_LOCK_DEADLOCK";
    error.stack = "JWT eyJabc.def.ghi secret=top-secret";
    await monitor.record({
        error,
        req: { method: "POST", originalUrl: "/api/payments/abc?token=query-secret", user: { id: 42 } },
        orderId: 77,
    });
    assert.equal(sent.length, 1);
    const message = sent[0].message;
    assert.match(message, /api.payments/);
    assert.match(message, /ER_LOCK_DEADLOCK/);
    assert.match(message, /CC-[a-f0-9]{8}/);
    assert.match(message, /User ID.*42/);
    assert.match(message, /Order ID.*77/);
    for (const forbidden of ["my-pass", "123456", "79999999999", "query-secret", "top-secret", "eyJabc", "abc?"]) {
        assert.equal(message.includes(forbidden), false, `exposed ${forbidden}`);
    }
});

test("duplicates grouped and reported after window", async () => {
    let time = 1000;
    const sent = [];
    const monitor = createErrorMonitor({
        send: async (x) => { sent.push(x); return { success: true }; },
        now: () => time,
        windowMs: 300000,
    });
    const error = { name: "DatabaseError", code: "ER_LOCK_WAIT_TIMEOUT" };
    await monitor.record({ error, module: "mysql", phase: "transaction" });
    await monitor.record({ error, module: "mysql", phase: "transaction" });
    await monitor.record({ error, module: "mysql", phase: "transaction" });
    assert.equal(sent.length, 1);
    time += 300001;
    await monitor.flush();
    assert.equal(sent.length, 2);
    assert.match(sent[1].message, /Событий за окно: 2/);
    assert.match(sent[1].message, /Всего в группе: 3/);
    assert.equal(sent[1].message.match(/CC-[a-f0-9]{8}/)[0], sent[0].message.match(/CC-[a-f0-9]{8}/)[0]);
});

test("Telegram failure does not throw and retries", async () => {
    let time = 1;
    let attempts = 0;
    const monitor = createErrorMonitor({
        send: async () => { attempts += 1; if (attempts === 1) throw new Error("network"); return {success:true}; },
        now: () => time,
        windowMs: 300000,
        retryMs: 60000,
    });
    assert.deepEqual(await monitor.record({ error: new Error("failure"), module: "socket" }), {success:false});
    time += 60001;
    await monitor.flush();
    assert.equal(attempts, 2);
});

test("handled HTTP 5xx is reported once; 4xx and already reported are ignored", () => {
    const observed = [];
    const middleware = createHttpErrorObserver({notifySystemError: (payload) => {observed.push(payload); return Promise.resolve();}});
    function finish(status, reported = false) {
        const res = new EventEmitter();
        res.statusCode = status;
        res.locals = {cargoCampErrorReported: reported};
        let nextCount = 0;
        middleware({ method: "GET", originalUrl: "/api/orders/22?password=hidden" },res,()=>nextCount++);
        res.emit("finish");
        assert.equal(nextCount, 1);
    }
    finish(500);
    finish(403);
    finish(500, true);
    assert.equal(observed.length, 1);
    assert.equal(observed[0].error.code, "HTTP_500");
});


test(
    "Telegram rate limit preserves pending incidents",
    async () => {
        let time = 10000;

        const sent = [];

        const monitor = createErrorMonitor({
            now: () => time,
            maxPerMinute: 1,
            windowMs: 300000,

            send: async (payload) => {
                sent.push(payload);

                return {
                    success: true,
                };
            },
        });

        await monitor.record({
            error: {
                name: "DatabaseError",
                code: "ER_TEST_FIRST",
            },
            module: "mysql",
            phase: "first",
        });

        const limited = await monitor.record({
            error: {
                name: "DatabaseError",
                code: "ER_TEST_SECOND",
            },
            module: "mysql",
            phase: "second",
        });

        assert.equal(sent.length, 1);
        assert.equal(limited.rateLimited, true);

        time += 60001;

        await monitor.flush();

        assert.equal(sent.length, 2);

        assert.match(
            sent[1].message,
            /ER_TEST_SECOND/
        );
    }
);


test("default incident window is one hour", async () => {
    let time = 1000;
    const sent = [];

    const monitor = createErrorMonitor({
        now: () => time,
        send: async payload => {
            sent.push(payload);
            return { success: true };
        },
    });

    const event = {
        module: "mysql",
        error: {
            name: "DatabaseError",
            code: "ER_LOCK_DEADLOCK",
        },
    };

    await monitor.record(event);
    await monitor.record(event);

    time += 5 * 60_000;
    await monitor.flush();

    assert.equal(sent.length, 1);

    time += 55 * 60_000;
    await monitor.flush();

    assert.equal(sent.length, 2);
});

test("critical incidents bypass ordinary rate limit", async () => {
    const sent = [];

    const monitor = createErrorMonitor({
        maxPerMinute: 1,
        send: async payload => {
            sent.push(payload);
            return { success: true };
        },
    });

    await monitor.record({
        module: "socket",
        phase: "normal_failure",
        severity: "normal",
    });

    const event = {
        module: "mysql",
        phase: "initial_connection",
        severity: "critical",
    };

    await monitor.record(event);
    await monitor.record(event);

    assert.equal(sent.length, 2);
    assert.match(sent[1].message, /КРИТИЧЕСКАЯ/);
});

test("incident journal keeps correlation and nested error code", async () => {
    const sent = [];
    const logged = [];

    const monitor = createErrorMonitor({
        log: event => logged.push(event),
        send: async payload => {
            sent.push(payload);
            return { success: true };
        },
    });

    const event = {
        module: "mysql",
        error: {
            name: "SequelizeDatabaseError",
            message: "private-message",
            stack: "private-stack",
            original: {
                code: "ER_LOCK_DEADLOCK",
                sql: "private-sql",
            },
        },
        req: {
            originalUrl: "/api/orders?token=private-token",
            headers: {
                authorization: "private-authorization",
            },
            body: {
                password: "private-password",
            },
        },
    };

    await monitor.record(event);
    await monitor.record(event);

    assert.equal(sent.length, 1);
    assert.equal(logged.length, 2);

    assert.equal(
        logged[0].incidentId,
        logged[1].incidentId
    );

    assert.match(
        sent[0].message,
        new RegExp(logged[0].incidentId)
    );

    assert.equal(
        logged[0].errorCode,
        "ER_LOCK_DEADLOCK"
    );

    assert.equal(logged[1].occurrence, 2);

    assert.equal(
        JSON.stringify(logged).includes("private-"),
        false
    );
});

test("journal failure does not interrupt notification", async () => {
    const sent = [];

    const monitor = createErrorMonitor({
        log: () => {
            throw new Error("journal unavailable");
        },
        send: async payload => {
            sent.push(payload);
            return { success: true };
        },
    });

    const result = await monitor.record({
        module: "mysql",
        error: new Error("test"),
    });

    assert.equal(result.success, true);
    assert.equal(sent.length, 1);
});

test("expected validation errors do not flood incident journal", async () => {
    const logged = [];
    const sent = [];

    const monitor = createErrorMonitor({
        log: event => logged.push(event),
        send: async payload => {
            sent.push(payload);
            return { success: true };
        },
    });

    for (const status of [400, 401, 403, 404, 409, 429]) {
        await monitor.record({
            module: "api.auth",
            error: { status },
        });
    }

    assert.equal(logged.length, 0);
    assert.equal(sent.length, 0);
});


test("monitor restores pending incident after restart", async () => {
    let time = 1000;
    let snapshot = [];
    const sent = [];

    function create() {
        return createErrorMonitor({
            now: () => time,
            saveState: groups => {
                snapshot = JSON.parse(JSON.stringify(groups));
            },
            send: async payload => {
                sent.push(payload);
                return { success: true };
            },
        });
    }

    const event = {
        module: "mysql",
        phase: "transaction",
        error: {
            name: "DatabaseError",
            code: "ER_LOCK_DEADLOCK",
        },
    };

    let monitor = create();

    await monitor.record(event);
    await monitor.record(event);

    assert.equal(sent.length, 1);
    assert.equal(snapshot[0].pending, 1);

    const incidentId = snapshot[0].incidentId;

    monitor = create();

    assert.equal(monitor.restore(snapshot), 1);

    await monitor.record(event);

    assert.equal(sent.length, 1);

    time += 60 * 60_000;

    await monitor.flush();

    assert.equal(sent.length, 2);
    assert.match(sent[1].message, new RegExp(incidentId));
    assert.match(sent[1].message, /Событий за окно: 2/);
    assert.equal(snapshot[0].total, 3);
    assert.equal(snapshot[0].pending, 0);
});

test("monitor ignores invalid persisted groups", async () => {
    const monitor = createErrorMonitor({
        send: async () => ({ success: true }),
    });

    assert.equal(monitor.restore(null), 0);
    assert.equal(monitor.restore({}), 0);

    assert.equal(
        monitor.restore([
            null,
            {},
            {
                fingerprint: "invalid",
                incidentId: "invalid",
            },
        ]),
        0
    );
});

test("monitor expires inactive incident groups", async () => {
    let time = 1000;
    let snapshot = [];

    const monitor = createErrorMonitor({
        now: () => time,
        retentionMs: 10000,
        saveState: groups => {
            snapshot = groups;
        },
        send: async () => ({ success: true }),
    });

    await monitor.record({
        module: "mysql",
    });

    assert.equal(snapshot.length, 1);

    time += 10001;

    await monitor.flush();

    assert.equal(snapshot.length, 0);
});

test("monitor keeps pending groups beyond retention", async () => {
    let time = 1000;
    let snapshot = [];

    const monitor = createErrorMonitor({
        now: () => time,
        retentionMs: 10000,
        saveState: groups => {
            snapshot = groups;
        },
        send: async () => ({ success: false }),
    });

    await monitor.record({
        module: "mysql",
    });

    time += 10001;

    await monitor.flush();

    assert.equal(snapshot.length, 1);
    assert.equal(snapshot[0].pending, 1);
});

test("monitor continues when state storage fails", async () => {
    const monitor = createErrorMonitor({
        saveState: () => {
            throw new Error("disk unavailable");
        },
        send: async () => ({ success: true }),
    });

    const result = await monitor.record({
        module: "mysql",
    });

    assert.equal(result.success, true);
});


test("monitor preserves pending groups at capacity", async () => {
    let snapshot = [];
    const logged = [];

    const monitor = createErrorMonitor({
        maxGroups: 2,
        saveState: groups => {
            snapshot = groups;
        },
        log: event => logged.push(event),
        send: async () => ({ success: false }),
    });

    await monitor.record({
        module: "mysql",
        phase: "first",
    });

    await monitor.record({
        module: "mysql",
        phase: "second",
    });

    const ids = snapshot.map(
        group => group.incidentId
    );

    const result = await monitor.record({
        module: "mysql",
        phase: "third",
    });

    assert.equal(result.reason, "group_capacity");
    assert.equal(snapshot.length, 2);

    assert.deepEqual(
        snapshot.map(group => group.incidentId),
        ids
    );

    assert.equal(logged.length, 3);
    assert.equal(logged[2].phase, "third");
});

test("monitor evicts oldest delivered ordinary group", async () => {
    let time = 1000;
    let snapshot = [];

    const monitor = createErrorMonitor({
        maxGroups: 2,
        now: () => time,
        saveState: groups => {
            snapshot = groups;
        },
        send: async () => ({ success: true }),
    });

    await monitor.record({
        module: "socket",
        phase: "first",
    });

    time++;

    await monitor.record({
        module: "socket",
        phase: "second",
    });

    time++;

    await monitor.record({
        module: "socket",
        phase: "third",
    });

    assert.equal(snapshot.length, 2);

    assert.deepEqual(
        snapshot.map(group => group.phase),
        ["second", "third"]
    );
});

test("monitor never evicts in-flight incidents", async () => {
    let release;
    let snapshot = [];

    const monitor = createErrorMonitor({
        maxGroups: 1,
        saveState: groups => {
            snapshot = groups;
        },
        send: () => new Promise(resolve => {
            release = resolve;
        }),
    });

    const first = monitor.record({
        module: "mysql",
        phase: "first",
    });

    const second = await monitor.record({
        module: "mysql",
        phase: "second",
    });

    assert.equal(
        second.reason,
        "group_capacity"
    );

    assert.equal(snapshot[0].phase, "first");

    release({ success: true });

    await first;

    assert.equal(snapshot[0].pending, 0);
});

test("monitor protects delivered critical incidents", async () => {
    let snapshot = [];

    const monitor = createErrorMonitor({
        maxGroups: 1,
        saveState: groups => {
            snapshot = groups;
        },
        send: async () => ({ success: true }),
    });

    await monitor.record({
        module: "mysql",
        severity: "critical",
    });

    const result = await monitor.record({
        module: "socket",
        severity: "normal",
    });

    assert.equal(result.reason, "group_capacity");
    assert.equal(snapshot[0].level, "critical");
});

test("monitor limits emergency overflow alerts", async () => {
    let time = 1000;
    const sent = [];

    const monitor = createErrorMonitor({
        maxGroups: 1,
        now: () => time,
        send: async payload => {
            sent.push(payload);
            return { success: false };
        },
    });

    await monitor.record({
        module: "mysql",
        phase: "existing",
    });

    for (let i = 0; i < 10; i++) {
        await monitor.record({
            module: "mysql",
            phase: `critical_${i}`,
            severity: "critical",
        });
    }

    assert.equal(sent.length, 2);

    time += 60_001;

    await monitor.record({
        module: "mysql",
        phase: "another_critical",
        severity: "critical",
    });

    assert.equal(sent.length, 3);
});

test("monitor remains bounded during mass failures", async () => {
    let snapshot = [];
    let logged = 0;

    const monitor = createErrorMonitor({
        maxGroups: 20,
        saveState: groups => {
            snapshot = groups;
        },
        log: () => {
            logged++;
        },
        send: async () => ({ success: false }),
    });

    for (let i = 0; i < 1000; i++) {
        await monitor.record({
            module: "mysql",
            phase: `failure_${i}`,
        });
    }

    assert.equal(snapshot.length, 20);
    assert.equal(logged, 1000);

    assert.ok(
        snapshot.every(group => group.pending === 1)
    );
});
