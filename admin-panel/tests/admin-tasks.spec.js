import { test, expect } from "./fixtures/safeTest";

import {
    setAdminAuth,
    makeAdminToken,
} from "./utils/adminTestAuth";

const initialTask = {
    id: "501",
    task_type: "support",
    resource_type: "support_conversation",
    resource_id: "101",
    title: "Тестовое обращение",
    priority: "normal",
    status: "open",
    owner_admin_id: null,
    owner_name: null,
    version: "1",
    created_at: "2026-12-12T12:00:00Z",
    updated_at: "2026-12-12T12:00:00Z",
    resolution: null,
};

const states = new WeakMap();

test.beforeEach(async ({ page }) => {
    await setAdminAuth(
        page,
        makeAdminToken(1, {
            scope: "admin",
            sid: "1",
        })
    );

    const state = {
        task: { ...initialTask },
        participants: [],
        events: [{
            id: "1",
            event_type: "created",
            actor_name: null,
            created_at: initialTask.created_at,
        }],
        actions: [],
        failAction: false,
    };

    states.set(page, state);

    await page.route(
        "**/api/admin/tasks**",
        async route => {
            const request = route.request();
            const url = new URL(request.url());

            if (
                url.origin !==
                "http://127.0.0.1:59998"
            ) {
                return route.fallback();
            }

            const path = url.pathname;
            const method = request.method();
            const task = state.task;

            if (
                method === "GET" &&
                path === "/api/admin/tasks/summary"
            ) {
                return route.fulfill({
                    json: {
                        success: true,
                        summary: {
                            available:
                                Number(task.status === "open"),

                            mine:
                                Number(
                                    task.status === "in_progress" &&
                                    task.owner_admin_id === 1
                                ),

                            assigned:
                                Number(task.status === "in_progress"),

                            participating: 0,

                            completed:
                                Number(task.status === "completed"),
                        },
                    },
                });
            }

            if (
                method === "GET" &&
                path === "/api/admin/tasks/administrators"
            ) {
                return route.fulfill({
                    json: {
                        success: true,
                        administrators: [
                            { id: 1, username: "admin" },
                            { id: 2, username: "Второй администратор" },
                        ],
                    },
                });
            }

            if (
                method === "GET" &&
                path === "/api/admin/tasks"
            ) {
                const scope =
                    url.searchParams.get("scope");

                const visible = {
                    available: task.status === "open",
                    mine:
                        task.status === "in_progress" &&
                        task.owner_admin_id === 1,
                    assigned:
                        task.status === "in_progress",
                    participating: false,
                    completed:
                        task.status === "completed",
                }[scope];

                return route.fulfill({
                    json: {
                        success: true,
                        tasks: visible ? [task] : [],
                        hasMore: false,
                        nextCursor: null,
                    },
                });
            }

            if (
                method === "GET" &&
                path === "/api/admin/tasks/501"
            ) {
                return route.fulfill({
                    json: {
                        success: true,
                        task,
                        participants: state.participants,
                        events: state.events,
                        notification: {
                            target_path: "/support",
                        },
                    },
                });
            }

            if (
                method === "POST" &&
                path === "/api/admin/tasks/501/action"
            ) {
                const body = request.postDataJSON();

                state.actions.push(body);

                expect(body.expectedVersion)
                    .toBe(task.version);

                if (state.failAction) {
                    return route.fulfill({
                        status: 409,
                        json: {
                            success: false,
                            message: "Задача изменилась",
                        },
                    });
                }

                let eventType;

                switch (body.action) {
                    case "claim":
                        task.status = "in_progress";
                        task.owner_admin_id = 1;
                        task.owner_name = "admin";
                        eventType = "claimed";
                        break;

                    case "release":
                        task.status = "open";
                        task.owner_admin_id = null;
                        task.owner_name = null;
                        state.participants = [];
                        eventType = "released";
                        break;

                    case "transfer":
                        expect(body.targetAdminId).toBe(2);

                        task.owner_admin_id = 2;
                        task.owner_name =
                            "Второй администратор";

                        eventType = "transferred";
                        break;

                    case "add_participant":
                        expect(body.targetAdminId).toBe(2);

                        state.participants = [{
                            admin_id: 2,
                            username:
                                "Второй администратор",
                        }];

                        eventType = "participant_added";
                        break;

                    case "remove_participant":
                        expect(body.targetAdminId).toBe(2);

                        state.participants = [];
                        eventType = "participant_removed";
                        break;

                    case "complete":
                        expect(body.resolution).toBe(
                            "Обращение обработано"
                        );

                        task.status = "completed";
                        task.resolution = body.resolution;
                        eventType = "completed";
                        break;

                    default:
                        throw new Error(
                            "Unexpected task action"
                        );
                }

                task.version =
                    String(Number(task.version) + 1);

                state.events.unshift({
                    id: task.version,
                    event_type: eventType,
                    actor_name: "admin",
                    created_at: new Date().toISOString(),
                });

                return route.fulfill({
                    json: {
                        success: true,
                        changed: true,
                        task,
                    },
                });
            }

            return route.fallback();
        }
    );
});

async function openTask(page) {
    await page.goto(
        "/tasks?scope=available&id=501"
    );

    await expect(
        page.getByRole("heading", {
            name: initialTask.title,
        })
    ).toBeVisible();
}

async function claimTask(page) {
    await page.getByRole("button", {
        name: "Ответить на сообщение",
        exact: true,
    }).click();

    await expect(
        page.getByRole("heading", {
            name: "Управление задачей",
        })
    ).toBeVisible();
}

test("Workspace: claim, participants and completion", async ({ page }) => {
    const state = states.get(page);

    await openTask(page);
    await claimTask(page);

    await expect(
        page.locator(".at-status")
    ).toHaveText("В работе");

    await page.getByLabel(
        "Администратор",
        { exact: true }
    ).selectOption("2");

    await page.getByRole("button", {
        name: "Добавить участника",
    }).click();

    await expect(
        page.locator(".at-person")
    ).toContainText("Второй администратор");

    await page.locator(".at-person")
        .getByRole("button", {
            name: "Удалить",
        }).click();

    await expect(
        page.locator(".at-person")
    ).toHaveCount(0);

    await page.getByLabel(
        "Результат работы"
    ).fill("Обращение обработано");

    await page.getByRole("button", {
        name: "Завершить задачу",
    }).click();

    await expect(
        page.locator(".at-status")
    ).toHaveText("Завершена");

    await expect(
        page.locator(".at-resolution")
    ).toHaveText("Обращение обработано");

    await expect(
        page.getByRole("heading", {
            name: "Управление задачей",
        })
    ).toHaveCount(0);

    await expect(
        page.locator(".at-event").first()
    ).toContainText("Задача завершена");

    expect(
        state.actions.map(item => item.action)
    ).toEqual([
        "claim",
        "add_participant",
        "remove_participant",
        "complete",
    ]);
});

test("Workspace: transfer removes owner controls", async ({ page }) => {
    await openTask(page);
    await claimTask(page);

    await page.getByLabel(
        "Администратор",
        { exact: true }
    ).selectOption("2");

    await page.getByRole("button", {
        name: "Передать",
        exact: true,
    }).click();

    await expect(
        page.getByRole("heading", {
            name: "Управление задачей",
        })
    ).toHaveCount(0);

    await expect(
        page.locator(".at-data")
    ).toContainText("Второй администратор");

    await expect(
        page.locator(".at-event").first()
    ).toContainText("Передана администратору");
});

test("Workspace: release returns task to shared queue", async ({ page }) => {
    await openTask(page);
    await claimTask(page);

    await page.getByRole("button", {
        name: "Вернуть в общую очередь",
    }).click();

    await expect(
        page.locator(".at-status")
    ).toHaveText("Ожидает администратора");

    await expect(
        page.getByRole("button", {
            name: "Ответить на сообщение",
        })
    ).toBeVisible();

    await expect(
        page.locator(".at-list .at-row")
    ).toHaveCount(1);
});

test("Workspace: failed claim does not change task", async ({ page }) => {
    const state = states.get(page);

    state.failAction = true;

    await openTask(page);

    await page.getByRole("button", {
        name: "Ответить на сообщение",
    }).click();

    await expect(
        page.getByRole("alert")
    ).toHaveText("Задача изменилась");

    await expect(
        page.locator(".at-status")
    ).toHaveText("Ожидает администратора");

    expect(state.task.owner_admin_id).toBeNull();
});

test("Workspace: deletion ownership cannot be transferred", async ({ page }) => {
    const state = states.get(page);

    Object.assign(state.task, {
        task_type: "account_deletion",
        resource_type: "account_deletion_request",
        status: "in_progress",
        owner_admin_id: 1,
        owner_name: "admin",
    });

    await page.goto("/tasks?id=501");

    await expect(
        page.getByRole("heading", {
            name: "Управление задачей",
        })
    ).toBeVisible();

    for (const name of [
        "Передать",
        "Вернуть в общую очередь",
        "Завершить задачу",
    ]) {
        await expect(
            page.getByRole("button", {
                name,
                exact: true,
            })
        ).toHaveCount(0);
    }
});
