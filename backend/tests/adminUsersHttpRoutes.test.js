const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");

const {
    loadIsolatedRouter,
} = require("./helpers/loadIsolatedRouter");

const {
    getAdminSelfActionError,
} = require("../utils/adminRoleSafety");

const DAY = 24 * 60 * 60 * 1000;

async function createTestServer({
                                    failingSaveIds = [],
                                    beforeUpdate = null,
                                } = {}) {
    const now = Date.now();

    // Полностью искусственные пользователи.
    const users = new Map([
        [
            1,
            {
                id: 1,
                role: "admin",
                username: "Первый администратор",
                subscription_type: "standard",
                subscription_expires_at: null,
            },
        ],
        [
            2,
            {
                id: 2,
                role: "admin",
                username: "Второй администратор",
                subscription_type: "standard",
                subscription_expires_at: null,
            },
        ],
        [
            3,
            {
                id: 3,
                role: "user",
                username: "Обычный пользователь",
                subscription_type: "standard",
                subscription_expires_at: null,
            },
        ],
        [
            4,
            {
                id: 4,
                role: "banned",
                username: "Заблокированный пользователь",
                subscription_type: "standard",
                subscription_expires_at: null,
            },
        ],
        [
            5,
            {
                id: 5,
                role: "user",
                username: "Premium пользователь",
                subscription_type: "premium",
                subscription_expires_at:
                    new Date(now + 10 * DAY).toISOString(),
            },
        ],
        [
            6,
            {
                id: 6,
                role: "user",
                username: "Истёкший Premium",
                subscription_type: "premium",
                subscription_expires_at:
                    new Date(now - 2 * DAY).toISOString(),
            },
        ],
    ]);

    for (const user of users.values()) {
        user.accountDeletionState = "active";
    }

    // Artificial profile activity fixtures.
    const Op = {
        or: Symbol("or"),
        in: Symbol("in"),
    };

    const regularOrders = [
        { id: 101, creatorId: 3, executorId: 4, status: "completed" },
        { id: 102, creatorId: 4, executorId: 3, status: "completed" },
        { id: 103, creatorId: 3, executorId: 3, status: "completed" },
        { id: 104, creatorId: 3, executorId: null, status: "pending" },
        { id: 105, creatorId: 3, executorId: 4, status: "cancelled" },
        { id: 106, creatorId: 4, executorId: 5, status: "completed" },
        { id: 107, creatorId: 3, executorId: 4, status: "completed", adminDeleted: true },
    ];

    const expressOrders = [
        { id: 101, creatorId: 3, executorId: 4, status: "completed" },
        { id: 202, creatorId: 4, executorId: 3, status: "completed" },
        { id: 203, creatorId: 3, executorId: 4, status: "cancelled" },
        { id: 204, creatorId: 4, executorId: 3, status: "in_progress" },
        { id: 205, creatorId: 4, executorId: 5, status: "completed" },
    ];

    const reviews = [
        {
            id: 1,
            orderId: 101,
            orderType: "regular",
            fromUserId: 4,
            toUserId: 3,
            rating: 5,
            text: "Отличная работа",
            createdAt: "2026-01-02T10:00:00Z",
        },
        {
            id: 2,
            orderId: 102,
            orderType: "regular",
            fromUserId: 5,
            toUserId: 3,
            rating: 4,
            text: null,
            createdAt: "2026-01-01T10:00:00Z",
        },
        {
            id: 3,
            orderId: 106,
            orderType: "regular",
            fromUserId: 3,
            toUserId: 4,
            rating: 1,
            text: "Чужой отзыв",
            createdAt: "2026-01-03T10:00:00Z",
        },
    ];

    function matches(row, where = {}) {
        return Reflect.ownKeys(where).every(key => {
            const value = where[key];

            if (key === Op.or) {
                return value.some(condition =>
                    matches(row, condition)
                );
            }

            if (
                value &&
                typeof value === "object" &&
                Object.hasOwn(value, Op.in)
            ) {
                return value[Op.in].includes(row[key]);
            }

            return row[key] === value;
        });
    }

    function mockActivityModel(rows) {
        return {
            async count({ where }) {
                return rows.filter(row =>
                    matches(row, where)
                ).length;
            },

            async findAll(options = {}) {
                const {
                    where,
                    attributes,
                    order = [],
                    limit,
                    raw,
                } = options;

                let result = rows
                    .filter(row => matches(row, where))
                    .map(row => ({ ...row }));

                result.sort((a, b) => {
                    for (const [field, direction] of order) {
                        if (a[field] === b[field]) continue;

                        const sign =
                            a[field] > b[field] ? 1 : -1;

                        return direction === "DESC"
                            ? -sign
                            : sign;
                    }

                    return 0;
                });

                if (Number.isInteger(limit)) {
                    result = result.slice(0, limit);
                }

                if (Array.isArray(attributes)) {
                    result = result.map(row =>
                        Object.fromEntries(
                            attributes.map(key =>
                                [key, row[key]]
                            )
                        )
                    );
                }

                if (raw) return result;

                return result.map(row => ({
                    ...row,
                    toJSON() {
                        return { ...row };
                    },
                }));
            },
        };
    }

    const writes = [];
    const failingIds = new Set(
        failingSaveIds.map(Number)
    );

    const User = {
        async findByPk(id) {
            const stored = users.get(Number(id));

            if (!stored) {
                return null;
            }

            return {
                ...stored,

                async save() {
                    if (failingIds.has(Number(this.id))) {
                        throw new Error(
                            "PRIVATE_DATABASE_ERROR_TEST_ONLY"
                        );
                    }

                    const {
                        save,
                        ...updated
                    } = this;

                    users.set(
                        Number(this.id),
                        { ...updated }
                    );

                    writes.push({
                        id: Number(this.id),
                        role: updated.role,
                        subscription_type:
                        updated.subscription_type,
                        subscription_expires_at:
                        updated.subscription_expires_at,
                    });
                },
            };
        },

        async update(values, { where }) {
            const id = Number(where.id);

            if (beforeUpdate) {
                await beforeUpdate(
                    users.get(id)
                );
            }

            const stored = users.get(id);

            if (!stored) {
                return [0];
            }

            for (const [key, value] of
                Object.entries(where)
            ) {
                if (stored[key] !== value) {
                    return [0];
                }
            }

            if (failingIds.has(id)) {
                throw new Error(
                    "PRIVATE_DATABASE_ERROR_TEST_ONLY"
                );
            }

            const updated = {
                ...stored,
                ...values,
            };

            users.set(id, updated);

            writes.push({
                id,
                role: updated.role,
                subscription_type:
                    updated.subscription_type,
                subscription_expires_at:
                    updated.subscription_expires_at,
            });

            return [1];
        },

        async findAll() {
            return [...users.values()];
        },
    };

    // Тестовые токены.
    // Настоящая JWT-авторизация здесь не используется.
    const sessions = {
        "admin-1": 1,
        "admin-2": 2,
        "user-3": 3,
    };

    const authMiddleware = (req, res, next) => {
        const token = req.headers.authorization
            ?.replace(/^Bearer /, "");

        const userId = sessions[token];

        if (!userId) {
            return res.status(401).json({
                message: "Нет доступа",
            });
        }

        const user = users.get(userId);

        if (!user) {
            return res.status(401).json({
                message: "Нет доступа",
            });
        }

        req.user = { ...user };
        next();
    };

    const adminMiddleware = (req, res, next) => {
        if (req.user?.role !== "admin") {
            return res.status(403).json({
                message: "Доступ запрещен",
            });
        }

        next();
    };

    // Загружаем настоящий admin.js.
    // Все импорты подменены тестовыми зависимостями.
    const router = loadIsolatedRouter(
        "admin.js",
        {
            express,

            "../utils/launchPaymentPolicy":
                require("../utils/launchPaymentPolicy"),

            "../middlewares/adminAuth": {
                authMiddleware,
                adminMiddleware,
            },

            jsonwebtoken: {},

            "node-geocoder": () => ({
                geocode: async () => [],
            }),

            sequelize: {
                Op,
            },

            "../services/notificationService": {
                notifyUser: async () => {},
            },

            "../services/vehicleVerificationService": {},

            "../models": {
                User,
                Message: {},
                Order: mockActivityModel(regularOrders),
                ExpressOrder: mockActivityModel(expressOrders),
                OrderReview: mockActivityModel(reviews),
                Category: {},
                Subcategory: {},
                Dispute: {},
                ActionLog: {},
                Service: {},
                sequelize: {},
            },

            bcrypt: {},

            "../services/recommendedPriceService": {
                calculateRecommendedPrice: () => null,
            },

            "../services/authSessionService": {
                createAuthSession: async () => null,
                refreshAuthSession: async () => null,
                revokeAuthSession: async () => null,
            },

            "../utils/adminSessionCookie": {
                validateAdminSessionOrigin: () => {},
                getAdminRefreshToken: () => null,
                setAdminRefreshCookie: () => {},
                clearAdminRefreshCookie: () => {},
            },

            "../utils/adminRoleSafety": {
                getAdminSelfActionError,
            },
        }
    );

    const app = express();

    app.use(express.json());
    app.use("/api/admin", router);

    // Только localhost и автоматически выбранный порт.
    const server = await new Promise((resolve, reject) => {
        const instance = app.listen(
            0,
            "127.0.0.1",
            () => resolve(instance)
        );

        instance.once("error", reject);
    });

    const baseURL =
        `http://127.0.0.1:${server.address().port}`;

    async function request(
        method,
        endpoint,
        body,
        token = "admin-1"
    ) {
        const response = await fetch(
            baseURL + endpoint,
            {
                method,

                headers: {
                    "Content-Type": "application/json",

                    ...(token
                        ? {
                            Authorization: `Bearer ${token}`,
                        }
                        : {}),
                },

                ...(body !== undefined
                    ? {
                        body: JSON.stringify(body),
                    }
                    : {}),
            }
        );

        return {
            status: response.status,
            body: await response.json(),
        };
    }

    return {
        request,
        writes,

        getUser(id) {
            return users.get(Number(id));
        },

        setUser(id, changes) {
            const previous = users.get(Number(id));

            users.set(Number(id), {
                ...previous,
                ...changes,
            });
        },

        async close() {
            await new Promise((resolve, reject) => {
                server.close((error) => {
                    if (error) {
                        reject(error);
                    } else {
                        resolve();
                    }
                });

                server.closeAllConnections?.();
            });
        },
    };
}

async function withServer(callback, options = {}) {
    const api = await createTestServer(options);

    try {
        await callback(api);
    } finally {
        await api.close();
    }
}

const USER_ROLE = "/api/admin/users/3/role";
const ADMIN_ROLE = "/api/admin/users/2/role";
const SELF_ROLE = "/api/admin/users/1/role";

const USER_BLOCK = "/api/admin/users/3/block";
const SELF_BLOCK = "/api/admin/users/1/block";

const USER_PREMIUM = "/api/admin/users/3/premium";

// ==================================================
// АВТОРИЗАЦИЯ
// ==================================================

test("HTTP admin: администратор получает список пользователей", async () => {
    await withServer(async (api) => {
        const response = await api.request(
            "GET",
            "/api/admin/users"
        );

        assert.equal(response.status, 200);
        assert.equal(response.body.length, 6);
    });
});

test("HTTP admin: запросы без авторизации запрещены", async () => {
    await withServer(async (api) => {
        const operations = [
            ["GET", "/api/admin/users"],
            ["PUT", USER_ROLE, { role: "admin" }],
            ["PUT", USER_BLOCK, {}],
            ["PUT", USER_PREMIUM, { days: 7 }],
            ["DELETE", USER_PREMIUM],
        ];

        for (const [method, path, body] of operations) {
            const response = await api.request(
                method,
                path,
                body,
                null
            );

            assert.equal(response.status, 401);
        }

        assert.equal(api.writes.length, 0);
    });
});

test("HTTP admin: обычный пользователь не может управлять админкой", async () => {
    await withServer(async (api) => {
        const operations = [
            ["GET", "/api/admin/users"],
            ["PUT", USER_ROLE, { role: "admin" }],
            ["PUT", USER_BLOCK, {}],
            ["PUT", USER_PREMIUM, { days: 7 }],
            ["DELETE", USER_PREMIUM],
        ];

        for (const [method, path, body] of operations) {
            const response = await api.request(
                method,
                path,
                body,
                "user-3"
            );

            assert.equal(response.status, 403);
        }

        assert.equal(api.writes.length, 0);
    });
});

// ==================================================
// АДМИНИСТРАТИВНЫЕ РОЛИ
// ==================================================

test("HTTP admin: нельзя назначить неизвестную роль", async () => {
    await withServer(async (api) => {
        const response = await api.request(
            "PUT",
            USER_ROLE,
            { role: "superadmin" }
        );

        assert.equal(response.status, 400);
        assert.equal(api.getUser(3).role, "user");
        assert.equal(api.writes.length, 0);
    });
});

test("HTTP admin: изменение роли неизвестного пользователя возвращает 404", async () => {
    await withServer(async (api) => {
        const response = await api.request(
            "PUT",
            "/api/admin/users/999/role",
            { role: "admin" }
        );

        assert.equal(response.status, 404);
        assert.equal(api.writes.length, 0);
    });
});

test("HTTP admin: заблокированному нельзя выдать роль администратора", async () => {
    await withServer(async (api) => {
        const response = await api.request(
            "PUT",
            "/api/admin/users/4/role",
            { role: "admin" }
        );

        assert.equal(response.status, 400);
        assert.equal(api.getUser(4).role, "banned");
        assert.equal(api.writes.length, 0);
    });
});

test("HTTP admin: нельзя снять собственные административные права", async () => {
    await withServer(async (api) => {
        const response = await api.request(
            "PUT",
            SELF_ROLE,
            { role: "user" }
        );

        assert.equal(response.status, 403);

        assert.equal(
            response.body.message,
            "Нельзя снять права администратора у самого себя"
        );

        assert.equal(api.getUser(1).role, "admin");
        assert.equal(api.writes.length, 0);
    });
});

test("HTTP admin: можно назначить другого пользователя администратором", async () => {
    await withServer(async (api) => {
        const response = await api.request(
            "PUT",
            USER_ROLE,
            { role: "admin" }
        );

        assert.equal(response.status, 200);
        assert.equal(api.getUser(3).role, "admin");
        assert.equal(api.writes.length, 1);
    });
});

test("HTTP admin: можно снять права у другого администратора", async () => {
    await withServer(async (api) => {
        const response = await api.request(
            "PUT",
            ADMIN_ROLE,
            { role: "user" }
        );

        assert.equal(response.status, 200);
        assert.equal(api.getUser(2).role, "user");

        // После снятия роли доступ больше не разрешён.
        const denied = await api.request(
            "GET",
            "/api/admin/users",
            undefined,
            "admin-2"
        );

        assert.equal(denied.status, 403);
    });
});

test("HTTP admin: ошибка сохранения не меняет роль", async () => {
    await withServer(
        async (api) => {
            const response = await api.request(
                "PUT",
                USER_ROLE,
                { role: "admin" }
            );

            assert.equal(response.status, 500);
            assert.equal(api.getUser(3).role, "user");
            assert.equal(api.writes.length, 0);
        },
        {
            failingSaveIds: [3],
        }
    );
});

// ==================================================
// БЛОКИРОВКА ПОЛЬЗОВАТЕЛЕЙ
// ==================================================

test("HTTP admin: нельзя заблокировать самого себя", async () => {
    await withServer(async (api) => {
        const response = await api.request(
            "PUT",
            SELF_BLOCK,
            {}
        );

        assert.equal(response.status, 403);

        assert.equal(
            response.body.message,
            "Нельзя заблокировать собственную учётную запись администратора"
        );

        assert.equal(api.getUser(1).role, "admin");
        assert.equal(api.writes.length, 0);
    });
});

test("HTTP admin: обычного пользователя можно заблокировать", async () => {
    await withServer(async (api) => {
        const response = await api.request(
            "PUT",
            USER_BLOCK,
            {}
        );

        assert.equal(response.status, 200);
        assert.equal(api.getUser(3).role, "banned");
        assert.equal(api.writes.length, 1);
    });
});

test("HTTP admin: заблокированного пользователя можно разблокировать", async () => {
    await withServer(async (api) => {
        const response = await api.request(
            "PUT",
            "/api/admin/users/4/unblock",
            {}
        );

        assert.equal(response.status, 200);
        assert.equal(api.getUser(4).role, "user");
        assert.equal(api.writes.length, 1);
    });
});

test("HTTP admin: нельзя блокировать или разблокировать неизвестного пользователя", async () => {
    await withServer(async (api) => {
        const block = await api.request(
            "PUT",
            "/api/admin/users/999/block",
            {}
        );

        const unblock = await api.request(
            "PUT",
            "/api/admin/users/999/unblock",
            {}
        );

        assert.equal(block.status, 404);
        assert.equal(unblock.status, 404);
        assert.equal(api.writes.length, 0);
    });
});

test("HTTP admin: ошибка сохранения не блокирует пользователя", async () => {
    await withServer(
        async (api) => {
            const response = await api.request(
                "PUT",
                USER_BLOCK,
                {}
            );

            assert.equal(response.status, 500);
            assert.equal(api.getUser(3).role, "user");
            assert.equal(api.writes.length, 0);
        },
        {
            failingSaveIds: [3],
        }
    );
});

// ==================================================
// PREMIUM
// ==================================================

test("HTTP admin: Premium разрешён только на 7 или 30 дней", async () => {
    await withServer(async (api) => {
        const invalidValues = [
            0,
            1,
            8,
            31,
            "7days",
            null,
        ];

        for (const days of invalidValues) {
            const response = await api.request(
                "PUT",
                USER_PREMIUM,
                { days }
            );

            assert.equal(response.status, 400);
        }

        assert.equal(api.writes.length, 0);
    });
});

test("HTTP admin: Premium для неизвестного пользователя возвращает 404", async () => {
    await withServer(async (api) => {
        const response = await api.request(
            "PUT",
            "/api/admin/users/999/premium",
            { days: 7 }
        );

        assert.equal(response.status, 404);
        assert.equal(api.writes.length, 0);
    });
});

test("HTTP admin: выдача Premium на 7 дней", async () => {
    await withServer(async (api) => {
        const before = Date.now();

        const response = await api.request(
            "PUT",
            USER_PREMIUM,
            { days: 7 }
        );

        const after = Date.now();

        assert.equal(response.status, 200);

        const user = api.getUser(3);

        assert.equal(
            user.subscription_type,
            "premium"
        );

        const expiresAt = new Date(
            user.subscription_expires_at
        ).getTime();

        assert.ok(expiresAt >= before + 7 * DAY);
        assert.ok(expiresAt <= after + 7 * DAY);
        assert.equal(api.writes.length, 1);
    });
});

test("HTTP admin: выдача Premium на 30 дней", async () => {
    await withServer(async (api) => {
        const before = Date.now();

        const response = await api.request(
            "PUT",
            USER_PREMIUM,
            { days: 30 }
        );

        const after = Date.now();

        assert.equal(response.status, 200);

        const expiresAt = new Date(
            api.getUser(3).subscription_expires_at
        ).getTime();

        assert.ok(expiresAt >= before + 30 * DAY);
        assert.ok(expiresAt <= after + 30 * DAY);
    });
});

test("HTTP admin: действующий Premium продлевается от старой даты", async () => {
    await withServer(async (api) => {
        const originalExpiration = new Date(
            api.getUser(5).subscription_expires_at
        ).getTime();

        const response = await api.request(
            "PUT",
            "/api/admin/users/5/premium",
            { days: 30 }
        );

        assert.equal(response.status, 200);

        const newExpiration = new Date(
            api.getUser(5).subscription_expires_at
        ).getTime();

        assert.equal(
            newExpiration,
            originalExpiration + 30 * DAY
        );

        assert.equal(api.writes.length, 1);
    });
});

test("HTTP admin: истёкший Premium продлевается от текущей даты", async () => {
    await withServer(async (api) => {
        const before = Date.now();

        const response = await api.request(
            "PUT",
            "/api/admin/users/6/premium",
            { days: 7 }
        );

        const after = Date.now();

        assert.equal(response.status, 200);

        const expiresAt = new Date(
            api.getUser(6).subscription_expires_at
        ).getTime();

        assert.ok(expiresAt >= before + 7 * DAY);
        assert.ok(expiresAt <= after + 7 * DAY);
    });
});

test("HTTP admin: Premium можно снять", async () => {
    await withServer(async (api) => {
        const response = await api.request(
            "DELETE",
            "/api/admin/users/5/premium"
        );

        assert.equal(response.status, 200);

        const user = api.getUser(5);

        assert.equal(
            user.subscription_type,
            "standard"
        );

        assert.equal(
            user.subscription_expires_at,
            null
        );

        assert.equal(api.writes.length, 1);
    });
});

test("HTTP admin: снятие Premium у неизвестного пользователя возвращает 404", async () => {
    await withServer(async (api) => {
        const response = await api.request(
            "DELETE",
            "/api/admin/users/999/premium"
        );

        assert.equal(response.status, 404);
        assert.equal(api.writes.length, 0);
    });
});

test("HTTP admin: ошибка сохранения не выдаёт Premium", async () => {
    await withServer(
        async (api) => {
            const response = await api.request(
                "PUT",
                USER_PREMIUM,
                { days: 7 }
            );

            assert.equal(response.status, 500);

            assert.equal(
                api.getUser(3).subscription_type,
                "standard"
            );

            assert.equal(api.writes.length, 0);
        },
        {
            failingSaveIds: [3],
        }
    );
});

test("HTTP admin: ошибка снятия Premium не меняет подписку и не раскрывает исключение", async () => {
    await withServer(
        async (api) => {
            const original = api.getUser(5);

            const response = await api.request(
                "DELETE",
                "/api/admin/users/5/premium"
            );

            assert.equal(response.status, 500);

            assert.equal(
                response.body.message,
                "Ошибка снятия премиума"
            );

            // Внутренние ошибки БД клиенту не возвращаются.
            assert.equal(
                Object.hasOwn(response.body, "error"),
                false
            );

            assert.equal(
                api.getUser(5).subscription_type,
                original.subscription_type
            );

            assert.equal(
                api.getUser(5).subscription_expires_at,
                original.subscription_expires_at
            );

            assert.equal(api.writes.length, 0);
        },
        {
            failingSaveIds: [5],
        }
    );
});

test("HTTP admin: deleting account cannot be unblocked", async () => {
    await withServer(async api => {
        api.setUser(4, {
            accountDeletionState: "deleting",
        });

        const result = await api.request(
            "PUT",
            "/api/admin/users/4/unblock"
        );

        assert.equal(result.status, 409);
        assert.equal(api.getUser(4).role, "banned");
        assert.equal(api.writes.length, 0);
    });
});

test("HTTP admin: deleted account cannot become administrator", async () => {
    await withServer(async api => {
        api.setUser(3, {
            accountDeletionState: "deleted",
        });

        const result = await api.request(
            "PUT",
            "/api/admin/users/3/role",
            { role: "admin" }
        );

        assert.equal(result.status, 409);
        assert.equal(api.getUser(3).role, "user");
        assert.equal(api.writes.length, 0);
    });
});

test("HTTP admin: concurrent deletion prevents role assignment", async () => {
    await withServer(async api => {
        const result = await api.request(
            "PUT",
            "/api/admin/users/3/role",
            { role: "admin" }
        );

        assert.equal(result.status, 409);
        assert.equal(api.getUser(3).role, "user");
        assert.equal(api.writes.length, 0);
    }, {
        beforeUpdate(user) {
            user.accountDeletionState = "deleting";
        },
    });
});

test("HTTP admin: concurrent role change prevents stale update", async () => {
    await withServer(async api => {
        const result = await api.request(
            "PUT",
            "/api/admin/users/3/role",
            { role: "admin" }
        );

        assert.equal(result.status, 409);
        assert.equal(api.getUser(3).role, "banned");
        assert.equal(api.writes.length, 0);
    }, {
        beforeUpdate(user) {
            user.role = "banned";
        },
    });
});


const PROFILE = "/api/admin/users/3/profile-summary";
const REVIEWS = "/api/admin/users/3/reviews";
const ORDERS = "/api/admin/users/3/orders";

test("HTTP admin profile: correct counters", async () => {
    await withServer(async api => {
        const response = await api.request("GET", PROFILE);

        assert.equal(response.status, 200);

        assert.deepEqual(response.body, {
            success: true,
            completedOrders: 6,
            totalOrders: 10,
            completedRegular: 4,
            completedExpress: 2,
            regularTotal: 6,
            expressTotal: 4,
            reviewsCount: 2,
        });

        assert.equal(api.writes.length, 0);
    });
});

test("HTTP admin profile: empty activity returns zero", async () => {
    await withServer(async api => {
        const response = await api.request(
            "GET",
            "/api/admin/users/6/profile-summary"
        );

        assert.equal(response.status, 200);
        assert.equal(response.body.completedOrders, 0);
        assert.equal(response.body.totalOrders, 0);
        assert.equal(response.body.reviewsCount, 0);
    });
});

test("HTTP admin reviews: returns received reviews only", async () => {
    await withServer(async api => {
        const response = await api.request("GET", REVIEWS);

        assert.equal(response.status, 200);
        assert.equal(response.body.success, true);

        const reviews = response.body.reviews;

        assert.equal(reviews.length, 2);
        assert.deepEqual(reviews.map(row => row.id), [1, 2]);
        assert.equal(reviews[0].rating, 5);
        assert.equal(reviews[0].text, "Отличная работа");
        assert.equal(reviews[1].rating, 4);
        assert.equal(reviews[1].text, null);
        assert.equal(reviews[0].fromUserId, 4);
        assert.equal(reviews[0].orderType, "regular");

        assert.equal(api.writes.length, 0);
    });
});

test("HTTP admin reviews: empty list for user without reviews", async () => {
    await withServer(async api => {
        const response = await api.request(
            "GET",
            "/api/admin/users/6/reviews"
        );

        assert.equal(response.status, 200);
        assert.deepEqual(response.body.reviews, []);
    });
});

test("HTTP admin orders: both order types and participant roles", async () => {
    await withServer(async api => {
        const response = await api.request("GET", ORDERS);

        assert.equal(response.status, 200);
        assert.equal(response.body.orders.length, 6);
        assert.equal(response.body.expressOrders.length, 4);

        assert.deepEqual(
            response.body.orders.map(row => row.id).sort((a,b) => a-b),
            [101, 102, 103, 104, 105, 107]
        );

        assert.deepEqual(
            response.body.expressOrders.map(row => row.id).sort((a,b) => a-b),
            [101, 202, 203, 204]
        );

        // Same numeric ID in different tables is not a duplicate.
        assert.ok(response.body.orders.some(row => row.id === 101));
        assert.ok(response.body.expressOrders.some(row => row.id === 101));

        // Hidden orders remain visible to administrators.
        assert.ok(response.body.orders.some(
            row => row.id === 107 && row.adminDeleted
        ));

        // Unfinished and cancelled orders remain in full history.
        assert.ok(response.body.orders.some(
            row => row.status === "pending"
        ));

        assert.ok(response.body.expressOrders.some(
            row => row.status === "cancelled"
        ));

        assert.equal(api.writes.length, 0);
    });
});

test("HTTP admin activity: anonymous requests are rejected", async () => {
    await withServer(async api => {
        for (const endpoint of [PROFILE, REVIEWS, ORDERS]) {
            const response = await api.request(
                "GET",
                endpoint,
                undefined,
                null
            );

            assert.equal(response.status, 401);
        }
    });
});

test("HTTP admin activity: regular users are rejected", async () => {
    await withServer(async api => {
        for (const endpoint of [PROFILE, REVIEWS, ORDERS]) {
            const response = await api.request(
                "GET",
                endpoint,
                undefined,
                "user-3"
            );

            assert.equal(response.status, 403);
        }
    });
});

test("HTTP admin activity: invalid user IDs are rejected", async () => {
    await withServer(async api => {
        for (const id of ["0", "-1", "abc", "1.5"]) {
            for (const endpoint of [
                "profile-summary",
                "reviews",
                "orders",
            ]) {
                const response = await api.request(
                    "GET",
                    `/api/admin/users/${id}/${endpoint}`
                );

                assert.equal(response.status, 400);
            }
        }
    });
});

test("HTTP admin activity: unknown user returns 404", async () => {
    await withServer(async api => {
        for (const endpoint of [
            "profile-summary",
            "reviews",
            "orders",
        ]) {
            const response = await api.request(
                "GET",
                `/api/admin/users/999/${endpoint}`
            );

            assert.equal(response.status, 404);
        }
    });
});
