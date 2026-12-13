"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    loadIsolatedService,
} = require("./helpers/loadIsolatedService");

const operationalMonitor = require(
    "../services/operationalErrorMonitor"
);

function createService(persistAdminNotification) {
    return loadIsolatedService(
        "adminNotificationService.js",
        {
            "./adminNotificationDeliveryService": {
                persistAdminNotification,
            },

            "./operationalErrorMonitor":
                operationalMonitor,

            "../utils/sensitiveDataRedaction":
                require("../utils/sensitiveDataRedaction"),
        }
    );
}

test("Admin notification storage redacts secrets", async () => {
    const calls = [];

    const service = createService(async payload => {
        calls.push(payload);

        return {
            notificationId: "123",
        };
    });

    const result =
        await service.sendAdminNotification({
            topic: "system",
            severity: "critical",
            title: "password=TITLESECRET",
            message: [
                "password=BODYSECRET",
                "Bank failed: AccountToken=ACCOUNTSECRET",
                "RebillId=REBILLSECRET",
                "RequestKey=REQUESTSECRET",
                '{"Token":"BANKSIGNATURESECRET"}',
                "PaymentId=12345",
                "OrderId=67890",
                "Status=CONFIRMED",
            ].join("\n"),

            buttonText: "token=BUTTONSECRET",
            buttonUrl:
                "https://admin.cargocamp.ru/support",
        });

    assert.equal(result.success, true);
    assert.equal(result.notificationId, "123");
    assert.equal(calls.length, 1);

    const payload = JSON.stringify(calls[0]);

    for (const secret of [
        "TITLESECRET",
        "BODYSECRET",
        "BUTTONSECRET",
        "ACCOUNTSECRET",
        "REBILLSECRET",
        "REQUESTSECRET",
        "BANKSIGNATURESECRET",
    ]) {
        assert.equal(
            payload.includes(secret),
            false,
            `Sensitive value exposed: ${secret}`
        );
    }

    assert.match(
        calls[0].message,
        /PaymentId=12345/
    );

    assert.match(
        calls[0].message,
        /OrderId=67890/
    );

    assert.match(
        calls[0].message,
        /Status=CONFIRMED/
    );

    assert.equal(calls[0].severity, "critical");
    assert.equal(calls[0].topic, "system");

    assert.equal(
        calls[0].buttonUrl,
        "https://admin.cargocamp.ru/support"
    );
});

test("Unknown notification topic never reaches storage", async () => {
    let calls = 0;

    const service = createService(async () => {
        calls++;

        return { notificationId: "1" };
    });

    const result =
        await service.sendAdminNotification({
            topic: "unknown_topic",
            title: "Test",
            message: "Test",
        });

    assert.equal(result.success, false);
    assert.equal(result.skipped, true);
    assert.equal(calls, 0);
});

test("Storage failure is not reported as success", async () => {
    const service = createService(async () => {
        throw new Error("Synthetic storage failure");
    });

    const result =
        await service.sendAdminNotification({
            topic: "system",
            title: "Test",
            message: "Test",
        });

    assert.equal(result.success, false);

    assert.equal(
        result.errorCode,
        "ADMIN_NOTIFICATION_STORAGE_FAILED"
    );
});

test("Account deletion notification reaches storage", async () => {
    const calls = [];

    const service = createService(async payload => {
        calls.push(payload);

        return { notificationId: "456" };
    });

    const result =
        await service.sendAdminNotification({
            topic: "account_deletion",
            title: "Удаление аккаунта",
            message: "Новое заявление",
            buttonUrl:
                "https://admin.cargocamp.ru/account-deletion",
        });

    assert.equal(result.success, true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].topic, "account_deletion");
});
