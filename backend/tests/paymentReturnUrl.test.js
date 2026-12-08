"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    buildPaymentReturnUrl,
} = require("../services/paymentReturnUrl");

const scenarios = [
    ["/profile", { premiumReturn: "1" }],
    ["/my-orders/1", {
        promoReturn: "1",
        orderId: "23",
    }],
    ["/profile", {
        debtReturn: "1",
        debtIntentId: "10",
    }],
    ["/orders", { debtReturn: "1" }],
    ["/order/12", { debtReturn: "1" }],
    ["/express-order/12", { debtReturn: "1" }],
];

for (const platform of ["ios", "android", "web"]) {
    for (const [target, params] of scenarios) {
        for (const status of ["0", "1"]) {
            test(`${platform}: ${target} status ${status}`, () => {
                const previous = process.env.FRONTEND_URL;

                process.env.FRONTEND_URL =
                    "https://cargocamp.example";

                try {
                    const values = {
                        ...params,
                        provider: "tbank",
                    };

                    for (const key of Object.keys(values)) {
                        if (key.endsWith("Return")) {
                            values[key] = status;
                        }
                    }

                    const url = new URL(
                        buildPaymentReturnUrl({
                            platform,
                            target,
                            params: values,
                        })
                    );

                    if (platform === "web") {
                        assert.equal(url.protocol, "https:");
                        assert.equal(
                            url.hostname,
                            "cargocamp.example"
                        );
                        assert.equal(url.pathname, target);
                    } else {
                        assert.equal(url.protocol, "cargocamp:");
                        assert.equal(url.hostname, "payment-return");
                        assert.equal(
                            url.searchParams.get("target"),
                            target
                        );
                    }

                    for (const [key, value] of Object.entries(values)) {
                        assert.equal(
                            url.searchParams.get(key),
                            value
                        );
                    }
                } finally {
                    if (previous === undefined) {
                        delete process.env.FRONTEND_URL;
                    } else {
                        process.env.FRONTEND_URL = previous;
                    }
                }
            });
        }
    }
}

for (const target of [
    "//example.com",
    "https://example.com",
    "/admin",
    "/login",
    "/order/0",
    "/my-orders/../admin",
]) {
    test(`Reject unsafe target: ${target}`, () => {
        assert.throws(() =>
            buildPaymentReturnUrl({
                platform: "ios",
                target,
            })
        );
    });
}
