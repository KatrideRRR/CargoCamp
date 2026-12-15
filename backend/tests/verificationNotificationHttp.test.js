"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const multer = require("multer");
const { Op } = require("sequelize");

const {
    loadIsolatedRouter,
} = require("./helpers/loadIsolatedRouter");

const benefitPrograms = require("../config/benefitPrograms");

const identityUpload = require(
    "../middlewares/identityDocumentUpload"
);

async function createHarness(t, kind) {
    const isBenefit = kind === "benefits";

    const state = {
        applications: [],
        documents: [],
        notifications: [],
        actions: [],
        consents: [],
        stored: new Set(),
        deleted: [],
        notificationCalls: 0,
        notificationFailure: false,
        storageFailureAt: null,
        storageCalls: 0,
        commits: 0,
        rollbacks: 0,
    };

    let sequence = 0;
    let activeTransaction = null;

    function requireTransaction(transaction) {
        assert.ok(transaction);
        assert.equal(transaction, activeTransaction);
    }

    function transactionalCreate(collection) {
        return async (data, options) => {
            requireTransaction(options.transaction);

            const row = {
                ...data,
                id: ++sequence,
            };

            options.transaction.pending[collection].push(row);

            return row;
        };
    }

    const sequelize = {
        async transaction(callback) {
            assert.equal(activeTransaction, null);

            const transaction = {
                LOCK: { UPDATE: "UPDATE" },
                pending: {
                    applications: [],
                    documents: [],
                    notifications: [],
                    actions: [],
                    consents: [],
                },
            };

            activeTransaction = transaction;

            try {
                const result = await callback(transaction);

                for (const [key, rows] of Object.entries(
                    transaction.pending
                )) {
                    state[key].push(...rows);
                }

                state.commits++;

                return result;
            } catch (error) {
                state.rollbacks++;
                throw error;
            } finally {
                activeTransaction = null;
            }
        },
    };

    const verificationModel = {
        create: transactionalCreate("applications"),

        async count(options) {
            requireTransaction(options.transaction);
            return 0;
        },
    };

    const documentModel = {
        create: transactionalCreate("documents"),
    };

    const models = {
        sequelize,

        User: {
            async findByPk(id, options) {
                requireTransaction(options.transaction);

                assert.equal(
                    options.lock,
                    options.transaction.LOCK.UPDATE
                );

                return id === 101 ? { id } : null;
            },
        },

        UserBenefitVerification: verificationModel,
        IdentityVerification: verificationModel,

        BenefitVerificationDocument: documentModel,
        VerificationDocument: documentModel,

        ActionLog: {
            create: transactionalCreate("actions"),
        },
    };

    const dependencies = {
        express,
        multer,
        sequelize: { Op },

        "../models": models,

        "../middlewares/userAuth": (req, res, next) => {
            if (
                req.headers.authorization !==
                "Bearer synthetic-user"
            ) {
                return res.status(401).json({
                    success: false,
                });
            }

            req.user = { id: 101, role: "user" };
            next();
        },

        "../config/benefitPrograms": benefitPrograms,

        "../middlewares/identityDocumentUpload":
            identityUpload,

        "../services/personalDataConsentService": {
            validateConsent(options) {
                if (!options.confirmed) {
                    const error = new Error(
                        "Consent required"
                    );
                    error.httpStatus = 400;
                    throw error;
                }

                return { code: options.code };
            },

            async recordConsent({
                userId,
                document,
                transaction,
            }) {
                requireTransaction(transaction);

                transaction.pending.consents.push({
                    userId,
                    document,
                });
            },
        },

        "../services/benefitService": {
            async getMyBenefitOverview() {
                return [];
            },

            async getCurrentBenefitVerification(options) {
                requireTransaction(options.transaction);

                return state.applications.at(-1) || null;
            },

            isActiveVerification(record) {
                return record?.status === "verified";
            },
        },

        "../services/identityStatusService": {
            async getCurrentIdentityVerification(
                userId,
                options
            ) {
                requireTransaction(options.transaction);

                const record =
                    state.applications.at(-1) || null;

                return {
                    record,
                    status:
                        record?.status || "not_requested",
                    verified:
                        record?.status === "verified",
                };
            },
        },

        "../services/privateDocumentStorage": {
            async savePrivateDocument(buffer) {
                assert.ok(Buffer.isBuffer(buffer));

                state.storageCalls++;

                if (
                    state.storageCalls ===
                    state.storageFailureAt
                ) {
                    throw new Error(
                        "Synthetic document storage failure"
                    );
                }

                const storageKey =
                    `synthetic-private-${state.storageCalls}`;

                state.stored.add(storageKey);

                return {
                    storageKey,
                    mimeType: "application/pdf",
                    fileSize: buffer.length,
                    fileHash: "a".repeat(64),
                };
            },

            async deletePrivateDocument(storageKey) {
                state.deleted.push(storageKey);
                state.stored.delete(storageKey);
            },
        },

        "../services/adminNotificationService": {
            async sendAdminNotification(payload) {
                state.notificationCalls++;

                requireTransaction(payload.transaction);

                const pending = payload.transaction.pending;

                assert.equal(
                    pending.applications.length,
                    1
                );

                assert.ok(pending.documents.length > 0);
                assert.equal(pending.actions.length, 1);
                assert.equal(pending.consents.length, 1);

                if (state.notificationFailure) {
                    throw new Error(
                        "Synthetic notification failure"
                    );
                }

                const { transaction, ...data } = payload;

                pending.notifications.push(data);

                return {
                    success: true,
                    notificationId: String(++sequence),
                };
            },
        },
    };

    const app = express();

    app.use(
        `/api/${kind}`,
        loadIsolatedRouter(
            `${kind}.js`,
            dependencies
        )
    );

    const server = await new Promise(resolve => {
        const instance = app.listen(
            0,
            "127.0.0.1",
            () => resolve(instance)
        );
    });

    t.after(async () => {
        await new Promise((resolve, reject) => {
            server.close(error => {
                if (error) reject(error);
                else resolve();
            });

            server.closeAllConnections?.();
        });
    });

    const base =
        `http://127.0.0.1:${server.address().port}`;

    async function apply({
        authorized = true,
        confirmed = true,
        fileCount = 1,
        benefitCode = "pension_recipient",
        documentType = "passport_rf",
    } = {}) {
        const body = new FormData();

        body.append("consentVersion", "1.0");
        body.append("consentSha256", "a".repeat(64));
        body.append("consentConfirmed", String(confirmed));

        if (!isBenefit) {
            body.append("documentType", documentType);
        }

        for (let i = 0; i < fileCount; i++) {
            body.append(
                isBenefit ? "document" : "documents",

                new Blob(
                    ["%PDF-1.4 SYNTHETIC TEST ONLY"],
                    { type: "application/pdf" }
                ),

                `synthetic-${i}.pdf`
            );
        }

        const endpoint = isBenefit
            ? `/api/benefits/me/${benefitCode}/apply`
            : "/api/identity/me/apply";

        const response = await fetch(
            base + endpoint,
            {
                method: "POST",
                headers: {
                    Connection: "close",
                    ...(authorized ? {
                        Authorization:
                            "Bearer synthetic-user",
                    } : {}),
                },
                body,
            }
        );

        return {
            status: response.status,
            body: await response.json(),
        };
    }

    return { state, apply };
}

function assertEmpty(state) {
    assert.equal(state.applications.length, 0);
    assert.equal(state.documents.length, 0);
    assert.equal(state.notifications.length, 0);
    assert.equal(state.actions.length, 0);
    assert.equal(state.consents.length, 0);
    assert.equal(state.stored.size, 0);
}

for (const kind of ["benefits", "identity"]) {
    test(`${kind}: successful application creates notification`, async t => {
        const { state, apply } =
            await createHarness(t, kind);

        const fileCount = kind === "identity" ? 3 : 1;

        const result = await apply({ fileCount });

        assert.equal(
            result.status,
            201,
            JSON.stringify(result.body)
        );

        assert.equal(result.body.success, true);

        const application =
            result.body.application ||
            result.body.verification;

        assert.equal(application.status, "pending");

        assert.equal(state.applications.length, 1);
        assert.equal(state.documents.length, fileCount);
        assert.equal(state.notifications.length, 1);
        assert.equal(state.actions.length, 1);
        assert.equal(state.consents.length, 1);
        assert.equal(state.notificationCalls, 1);
        assert.equal(state.commits, 1);
        assert.equal(state.rollbacks, 0);
        assert.equal(state.stored.size, fileCount);

        const notification = state.notifications[0];

        assert.equal(notification.topic, "verification");
        assert.equal(notification.buttonUrl, `/${kind}`);

        assert.equal(
            notification.eventKey,
            `verification:${kind}:${application.id}`
        );

        assert.ok(
            notification.message.includes(
                String(application.id)
            )
        );

        assert.ok(
            !JSON.stringify(notification).includes(
                "synthetic-private-"
            )
        );

        assert.ok(
            !JSON.stringify(notification).includes(
                "SYNTHETIC TEST ONLY"
            )
        );

        assert.ok(
            !JSON.stringify(notification).includes(
                "passport_rf"
            )
        );

        assert.ok(
            state.documents.every(
                document => document.isEncrypted === true
            )
        );
    });

    test(`${kind}: duplicate pending application creates no notification`, async t => {
        const { state, apply } =
            await createHarness(t, kind);

        assert.equal((await apply()).status, 201);
        assert.equal((await apply()).status, 409);

        assert.equal(state.applications.length, 1);
        assert.equal(state.notifications.length, 1);
        assert.equal(state.documents.length, 1);
        assert.equal(state.notificationCalls, 1);
        assert.equal(state.storageCalls, 1);
    });

    test(`${kind}: unauthenticated request is rejected`, async t => {
        const { state, apply } =
            await createHarness(t, kind);

        const result = await apply({
            authorized: false,
        });

        assert.equal(result.status, 401);
        assertEmpty(state);
        assert.equal(state.notificationCalls, 0);
    });

    test(`${kind}: missing consent is rejected`, async t => {
        const { state, apply } =
            await createHarness(t, kind);

        const result = await apply({
            confirmed: false,
        });

        assert.equal(result.status, 400);
        assertEmpty(state);
        assert.equal(state.notificationCalls, 0);
    });

    test(`${kind}: missing documents creates no notification`, async t => {
        const { state, apply } =
            await createHarness(t, kind);

        const result = await apply({
            fileCount: 0,
        });

        assert.equal(result.status, 400);
        assertEmpty(state);
        assert.equal(state.notificationCalls, 0);
    });

    test(`${kind}: notification failure rolls back application and removes files`, async t => {
        const { state, apply } =
            await createHarness(t, kind);

        state.notificationFailure = true;

        const fileCount = kind === "identity" ? 3 : 1;

        const result = await apply({ fileCount });

        assert.equal(result.status, 500);
        assertEmpty(state);

        assert.equal(state.deleted.length, fileCount);
        assert.equal(state.notificationCalls, 1);
        assert.equal(state.rollbacks, 1);
        assert.equal(state.commits, 0);

        state.notificationFailure = false;

        const retry = await apply({ fileCount });

        assert.equal(retry.status, 201);
        assert.equal(state.applications.length, 1);
        assert.equal(state.notifications.length, 1);
        assert.equal(state.documents.length, fileCount);
    });

    test(`${kind}: storage failure creates no notification`, async t => {
        const { state, apply } =
            await createHarness(t, kind);

        state.storageFailureAt =
            kind === "identity" ? 2 : 1;

        const result = await apply({
            fileCount: kind === "identity" ? 3 : 1,
        });

        assert.equal(result.status, 500);
        assertEmpty(state);

        assert.equal(state.notificationCalls, 0);
        assert.equal(state.rollbacks, 1);

        assert.equal(
            state.deleted.length,
            kind === "identity" ? 1 : 0
        );
    });
}

for (const benefitCode of [
    "disability_status",
    "large_family_parent",
]) {
    test(`benefits: ${benefitCode} accepts documents`, async t => {
        const { state, apply } =
            await createHarness(t, "benefits");

        const result = await apply({ benefitCode });

        assert.equal(
            result.status,
            201,
            JSON.stringify(result.body)
        );

        assert.equal(result.body.success, true);

        assert.equal(state.applications.length, 1);
        assert.equal(state.documents.length, 1);
        assert.equal(state.notifications.length, 1);
        assert.equal(state.consents.length, 1);
        assert.equal(state.commits, 1);
        assert.equal(state.rollbacks, 0);

        assert.equal(
            state.applications[0].benefitCode,
            benefitCode
        );

        assert.equal(
            state.applications[0].status,
            "pending"
        );

        const expectedConsent = {
            disability_status: "disability_verification",
            large_family_parent: "large_family_verification",
        }[benefitCode];

        assert.equal(
            state.consents[0].document.code,
            expectedConsent
        );

        assert.equal(
            state.notifications[0].topic,
            "verification"
        );

        assert.equal(
            state.notifications[0].eventKey,
            `verification:benefits:${state.applications[0].id}`
        );
    });
}


for (const benefitCode of [
    "pension_recipient",
    "disability_status",
    "large_family_parent",
]) {
    test(`benefits: ${benefitCode} requires its consent`, async t => {
        const { state, apply } =
            await createHarness(t, "benefits");

        const result = await apply({
            benefitCode,
            confirmed: false,
        });

        assert.equal(result.status, 400);

        assertEmpty(state);
        assert.equal(state.notificationCalls, 0);
    });
}
