"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const { QueryTypes } = require("sequelize");

const {
    loadIsolatedRouter,
} = require("./helpers/loadIsolatedRouter");

async function createServer(t, options = {}) {
    const requests = new Map([
        ["1", {
            id: "1",
            user_id: 10,
            status: "requested",
        }],
        ["2", {
            id: "2",
            user_id: 11,
            status: "completed",
        }],
        ["3", {
            id: "3",
            user_id: 12,
            status: "requested",
        }],
    ]);

    const logs = [];
    const tasks = new Map();
    const transaction = {
        LOCK: { UPDATE: "UPDATE" },
    };

    const executions = [];
    let queryCount = 0;

    const sequelize = {
        async transaction(callback) {
            const snapshot = structuredClone(requests);
            const taskSnapshot = structuredClone(tasks);
            const logCount = logs.length;

            try {
                return await callback(transaction);
            } catch (error) {
                requests.clear();

                for (const [id, row] of snapshot) {
                    requests.set(id, row);
                }

                tasks.clear();
                for (const [id, task] of taskSnapshot) {
                    tasks.set(id, task);
                }
                logs.length = logCount;
                throw error;
            }
        },

        async query(sql, params = {}) {
            queryCount++;
            const id = params.replacements?.id;

            if (
                sql.includes("SELECT user_id") &&
                !sql.includes("FOR UPDATE")
            ) {
                const row = requests.get(id);
                return row ? [{ user_id: row.user_id }] : [];
            }

            if (sql.includes("FOR UPDATE")) {
                assert.equal(
                    params.transaction,
                    transaction
                );

                const row = requests.get(id);
                return row ? [{ ...row }] : [];
            }

            if (sql.includes("UPDATE account_deletion_requests")) {
                assert.equal(
                    params.transaction,
                    transaction
                );

                const row = requests.get(id);

                row.status = sql.includes("status = 'rejected'")
                    ? "rejected"
                    : "processing";

                if (row.status === "rejected") {
                    row.review_note =
                        params.replacements.reason;
                } else {
                    row.processing_admin_id =
                        params.replacements.processingAdminId;
                }
                return [];
            }

            if (sql.includes("COUNT(*)")) {
                return [{
                    total: requests.size,
                    requested: [...requests.values()]
                        .filter(r => r.status === "requested").length,
                    processing: [...requests.values()]
                        .filter(r => r.status === "processing").length,
                    completed: 1,
                    rejected: 0,
                }];
            }

            if (sql.includes("LEFT JOIN users")) {
                const { status, limit, offset } =
                    params.replacements;

                return [...requests.values()]
                    .filter(r => !status || r.status === status)
                    .slice(offset, offset + limit)
                    .map(r => ({
                        ...r,
                        username: "Test user",
                    }));
            }

            throw new Error("Unexpected SQL");
        },
    };

    const router = loadIsolatedRouter(
        "adminAccountDeletion.js",
        {
            express,
            sequelize: { QueryTypes },

            "../middlewares/adminAuth": {
                authMiddleware(req, res, next) {
                    const token = req.headers.authorization;

                    if (
                        token === "Bearer admin" ||
                        token === "Bearer admin2"
                    ) {
                        req.user = {
                            id: token === "Bearer admin" ? 100 : 101,
                            role: "admin",
                        };
                        req.adminSession = {
                            id: String(req.user.id),
                        };
                        return next();
                    }

                    if (token === "Bearer user") {
                        req.user = {
                            id: 10,
                            role: "user",
                        };
                        return next();
                    }

                    return res.sendStatus(401);
                },

                adminMiddleware(req, res, next) {
                    if (req.user.role !== "admin") {
                        return res.sendStatus(403);
                    }

                    return next();
                },
            },

            "../services/adminResourceTaskWorkflow": {
                async claimResourceTask(input) {
                    assert.equal(input.transaction, transaction);
                    assert.equal(
                        input.sessionId,
                        String(input.adminId)
                    );

                    const existing = tasks.get(input.resourceId);
                    const owner = existing?.owner_admin_id ??
                        input.legacyOwnerId;

                    if (owner != null && owner !== input.adminId) {
                        throw Object.assign(
                            new Error("Owner conflict"),
                            { status: 403 }
                        );
                    }

                    if (options.failTask) {
                        throw new Error("SYNTHETIC_TASK_FAILURE");
                    }

                    const task = {
                        id: input.resourceId,
                        owner_admin_id: input.adminId,
                        status: "in_progress",
                    };

                    tasks.set(input.resourceId, task);
                    return task;
                },

                async completeResourceTask(input) {
                    assert.equal(input.transaction, transaction);

                    const task = tasks.get(input.task.id);
                    assert.equal(
                        task.owner_admin_id,
                        input.adminId
                    );

                    if (options.failTaskCompletion) {
                        throw new Error("SYNTHETIC_COMPLETION_FAILURE");
                    }

                    task.status = "completed";
                    return task;
                },
            },

            "../services/accountDeletionExecutionService": {
                async executeAccountDeletion(input) {
                    executions.push(input);

                    if (options.executionError) {
                        throw options.executionError;
                    }

                    return options.executionResult || {
                        state: "deleted",
                        completed: true,
                    };
                },
            },

            "../services/accountDeletionService": {
                async inspectDeletionRequest({ requestId }) {
                    return {
                        request: {
                            id: requestId,
                            status: "processing",
                        },
                        account: { state: "active" },
                        requiresReview: false,
                        executionAvailable: true,
                    };
                },
            },

            "../models": {
                sequelize,

                User: {
                    async findByPk(id) {
                        return {
                            id,
                            accountDeletionState:
                                options.accountState || "active",
                            role: id === 12
                                ? "admin"
                                : "user",
                        };
                    },
                },

                ActionLog: {
                    async create(data, params) {
                        assert.equal(
                            params.transaction,
                            transaction
                        );

                        if (options.failAudit) {
                            throw new Error("TEST_AUDIT_FAILURE");
                        }

                        logs.push(data);
                    },
                },
            },
        }
    );

    const app = express();

    app.use(express.json());
    app.use("/api/admin/account-deletion", router);

    const server = await new Promise(resolve => {
        const instance = app.listen(
            0,
            "127.0.0.1",
            () => resolve(instance)
        );
    });

    t.after(() => new Promise(resolve => {
        server.close(resolve);
    }));

    async function request(
        path = "",
        method = "GET",
        token = "admin",
        body
    ) {
        return fetch(
            `http://127.0.0.1:${server.address().port}`
            + `/api/admin/account-deletion${path}`,
            {
                method,
                headers: {
                    ...(token
                        ? { Authorization: `Bearer ${token}` }
                        : {}),
                    ...(body !== undefined
                        ? { "Content-Type": "application/json" }
                        : {}),
                },
                ...(body !== undefined
                    ? { body: JSON.stringify(body) }
                    : {}),
            }
        );
    }

    return {
        request,
        requests,
        logs,
        tasks,
        executions,
        getQueryCount: () => queryCount,
    };
}

test("Удаление: запрос без авторизации запрещён", async t => {
    const ctx = await createServer(t);
    const res = await ctx.request("", "GET", null);

    assert.equal(res.status, 401);
    assert.equal(ctx.getQueryCount(), 0);
});

test("Удаление: обычный пользователь не имеет доступа", async t => {
    const ctx = await createServer(t);
    const res = await ctx.request("", "GET", "user");

    assert.equal(res.status, 403);
    assert.equal(ctx.getQueryCount(), 0);
});

test("Удаление: список заявлений и счётчики", async t => {
    const ctx = await createServer(t);
    const res = await ctx.request();
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.equal(body.requests.length, 3);
    assert.equal(body.summary.requested, 2);
    assert.equal(body.summary.completed, 1);
});

test("Удаление: фильтр статуса и пагинация", async t => {
    const ctx = await createServer(t);

    const res = await ctx.request(
        "?status=requested&limit=1&offset=1"
    );

    const body = await res.json();

    assert.equal(res.status, 200);
    assert.equal(body.requests.length, 1);
    assert.equal(body.requests[0].id, "3");
});

test("Удаление: некорректные фильтры отклоняются", async t => {
    const ctx = await createServer(t);

    for (const query of [
        "?status=invalid",
        "?limit=0",
        "?limit=101",
        "?offset=-1",
        "?limit=1.5",
    ]) {
        const res = await ctx.request(query);
        assert.equal(res.status, 400);
    }

    assert.equal(ctx.getQueryCount(), 0);
});

test("Удаление: принятие заявления в обработку", async t => {
    const ctx = await createServer(t);
    const res = await ctx.request("/1/process", "POST");
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.equal(body.status, "processing");
    assert.equal(ctx.requests.get("1").status, "processing");
    assert.equal(ctx.logs.length, 1);
    assert.equal(ctx.logs[0].actorUserId, 100);

    assert.equal(
        ctx.logs[0].actionType,
        "account_deletion_processing"
    );
});

test("Удаление: повторный запрос не дублирует аудит", async t => {
    const ctx = await createServer(t);

    await ctx.request("/1/process", "POST");

    const res = await ctx.request("/1/process", "POST");
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.equal(body.alreadyProcessing, true);
    assert.equal(ctx.logs.length, 1);
});

test("Удаление: завершённое заявление нельзя открыть повторно", async t => {
    const ctx = await createServer(t);
    const res = await ctx.request("/2/process", "POST");

    assert.equal(res.status, 409);
    assert.equal(ctx.logs.length, 0);
});

test("Удаление: заявление администратора не обрабатывается", async t => {
    const ctx = await createServer(t);
    const res = await ctx.request("/3/process", "POST");

    assert.equal(res.status, 409);
    assert.equal(ctx.logs.length, 0);
});

test("Удаление: отсутствующее заявление", async t => {
    const ctx = await createServer(t);
    const res = await ctx.request("/999/process", "POST");

    assert.equal(res.status, 404);
    assert.equal(ctx.logs.length, 0);
});

test("Удаление: некорректный ID заявления", async t => {
    const ctx = await createServer(t);

    for (const id of ["abc", "0", "-1", "18446744073709551616"]) {
        const res = await ctx.request(`/${id}/process`, "POST");
        assert.equal(res.status, 400);
    }

    assert.equal(ctx.getQueryCount(), 0);
});

test("Удаление: при ошибке ActionLog изменение откатывается", async t => {
    const ctx = await createServer(t, {
        failAudit: true,
    });

    const res = await ctx.request("/1/process", "POST");

    assert.equal(res.status, 500);
    assert.equal(ctx.requests.get("1").status, "requested");
    assert.equal(ctx.logs.length, 0);
});


test("Deletion execution requires confirmation", async t => {
    const ctx = await createServer(t);
    const res = await ctx.request("/1/execute", "POST");
    assert.equal(res.status, 400);
    assert.equal(ctx.executions.length, 0);
});

test("Deletion execution requires administrator", async t => {
    const ctx = await createServer(t);
    const res = await ctx.request(
        "/1/execute", "POST", "user", { confirmed: true }
    );
    assert.equal(res.status, 403);
    assert.equal(ctx.executions.length, 0);
});

test("Deletion execution returns completed state", async t => {
    const ctx = await createServer(t);
    assert.equal(
        (await ctx.request("/1/process", "POST")).status,
        200
    );

    const res = await ctx.request(
        "/1/execute", "POST", "admin", { confirmed: true }
    );
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.equal(body.result.completed, true);
    assert.equal(ctx.executions.length, 1);
    assert.equal(ctx.executions[0].adminId, 100);
    assert.equal(ctx.executions[0].requestId, "1");
});

test("Deletion execution reports unresolved obligations", async t => {
    const ctx = await createServer(t, {
        executionResult: {
            state: "active",
            completed: false,
            requiresReview: true,
        },
    });

    assert.equal(
        (await ctx.request("/1/process", "POST")).status,
        200
    );

    const res = await ctx.request(
        "/1/execute", "POST", "admin", { confirmed: true }
    );

    assert.equal(res.status, 409);
    assert.equal((await res.json()).result.requiresReview, true);
});

test("Deletion execution reports retry requirement", async t => {
    const ctx = await createServer(t, {
        executionResult: {
            state: "deleting",
            completed: false,
            retryRequired: true,
        },
    });

    assert.equal(
        (await ctx.request("/1/process", "POST")).status,
        200
    );

    const res = await ctx.request(
        "/1/execute", "POST", "admin", { confirmed: true }
    );

    assert.equal(res.status, 409);
    assert.equal((await res.json()).result.retryRequired, true);
});

test("Deletion inspection returns execution availability", async t => {
    const ctx = await createServer(t);
    const res = await ctx.request("/1/inspection");

    assert.equal(res.status, 200);
    assert.equal(
        (await res.json()).inspection.executionAvailable,
        true
    );
});

test("Deletion rejection requires reason", async t => {
    const ctx = await createServer(t);
    const res = await ctx.request(
        "/1/reject", "POST", "admin", { reason: " " }
    );

    assert.equal(res.status, 400);
    assert.equal(ctx.requests.get("1").status, "requested");
});

test("Deletion rejection records audit", async t => {
    const ctx = await createServer(t);
    const res = await ctx.request(
        "/1/reject", "POST", "admin",
        { reason: "Test reason" }
    );

    assert.equal(res.status, 200);
    assert.equal(ctx.requests.get("1").status, "rejected");
    assert.equal(ctx.requests.get("1").review_note, "Test reason");
    assert.equal(ctx.logs[0].actionType, "account_deletion_rejected");
});

test("Deletion rejection is forbidden after cleanup starts", async t => {
    const ctx = await createServer(t, {
        accountState: "deleting",
    });

    const res = await ctx.request(
        "/1/reject", "POST", "admin",
        { reason: "Test reason" }
    );

    assert.equal(res.status, 409);
    assert.equal(ctx.requests.get("1").status, "requested");
    assert.equal(ctx.logs.length, 0);
});

test("Deletion rejection rolls back on audit failure", async t => {
    const ctx = await createServer(t, {
        failAudit: true,
    });

    const res = await ctx.request(
        "/1/reject", "POST", "admin",
        { reason: "Test reason" }
    );

    assert.equal(res.status, 500);
    assert.equal(ctx.requests.get("1").status, "requested");
    assert.equal(ctx.logs.length, 0);
});

test("Deletion tasks: ownership prevents foreign claim and rejection", async t => {
    const ctx = await createServer(t);

    assert.equal(
        (await ctx.request("/1/process", "POST")).status,
        200
    );

    assert.equal(ctx.tasks.get("1").owner_admin_id, 100);
    assert.equal(ctx.requests.get("1").processing_admin_id, 100);

    assert.equal(
        (await ctx.request("/1/process", "POST", "admin2")).status,
        403
    );

    assert.equal(
        (await ctx.request(
            "/1/reject", "POST", "admin2",
            { reason: "Synthetic reason" }
        )).status,
        403
    );

    assert.equal(ctx.tasks.get("1").owner_admin_id, 100);
    assert.equal(ctx.requests.get("1").status, "processing");
    assert.equal(ctx.logs.length, 1);
});

test("Deletion tasks: successful rejection completes task", async t => {
    const ctx = await createServer(t);

    const res = await ctx.request(
        "/1/reject", "POST", "admin",
        { reason: "Synthetic reason" }
    );

    assert.equal(res.status, 200);
    assert.equal(ctx.requests.get("1").status, "rejected");
    assert.equal(ctx.tasks.get("1").status, "completed");
});

test("Deletion tasks: claim failure rolls back request", async t => {
    const ctx = await createServer(t, { failTask: true });

    const res = await ctx.request("/1/process", "POST");

    assert.equal(res.status, 500);
    assert.equal(ctx.requests.get("1").status, "requested");
    assert.equal(ctx.tasks.size, 0);
    assert.equal(ctx.logs.length, 0);
});

test("Deletion tasks: completion failure rolls back rejection", async t => {
    const ctx = await createServer(t, {
        failTaskCompletion: true,
    });

    const res = await ctx.request(
        "/1/reject", "POST", "admin",
        { reason: "Synthetic reason" }
    );

    assert.equal(res.status, 500);
    assert.equal(ctx.requests.get("1").status, "requested");
    assert.equal(ctx.tasks.size, 0);
    assert.equal(ctx.logs.length, 0);
});

test("Deletion execution: unassigned request is rejected", async t => {
    const ctx = await createServer(t);

    const res = await ctx.request(
        "/1/execute", "POST", "admin",
        { confirmed: true }
    );

    assert.equal(res.status, 409);
    assert.equal(ctx.executions.length, 0);
});

test("Deletion execution: foreign owner cannot execute deletion", async t => {
    const ctx = await createServer(t);

    assert.equal(
        (await ctx.request("/1/process", "POST")).status,
        200
    );

    const res = await ctx.request(
        "/1/execute", "POST", "admin2",
        { confirmed: true }
    );

    assert.equal(res.status, 403);
    assert.equal(ctx.executions.length, 0);
});
