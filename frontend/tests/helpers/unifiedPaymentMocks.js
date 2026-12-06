export async function mockUnifiedPaymentMethods(
    page,
    {
        accounts = [],
        banks = [],
        sbp = true,
        sbpBinding = false,
        savedSbp = false,
    } = {}
) {
    await page.route(
        "**/api/payment-cards/capabilities",
        async route => {
            await route.fulfill({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify({
                    success: true,
                    provider: "tbank",

                    methods: {
                        card: true,
                        savedCard: true,
                        sbp,
                        sbpBinding,
                        savedSbp,
                        hostedBankPayment: true,
                    },

                    purposes: {
                        premium: {
                            card: true,
                            savedCard: true,
                            sbp,
                            sbpBinding,
                            savedSbp,
                        },

                        debt: {
                            card: true,
                            savedCard: true,
                            sbp,
                            sbpBinding,
                            savedSbp,
                        },

                        promotion: {
                            card: true,
                            savedCard: false,
                            sbp,
                            sbpBinding: false,
                            savedSbp,
                        },
                    },

                    autoCommission: {
                        card: true,
                        sbp: false,
                    },
                }),
            });
        }
    );

    await page.route(
        "**/api/payment-cards/sbp/accounts",
        async route => {
            if (route.request().method() !== "GET") {
                return route.fallback();
            }

            await route.fulfill({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify({
                    success: true,
                    accounts,
                }),
            });
        }
    );

    await page.route(
        "**/api/tbank-payments/sbp/banks?*",
        async route => {
            await route.fulfill({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify({
                    success: true,
                    banks,
                }),
            });
        }
    );
}

export function unifiedPaymentDialog(page) {
    return page.getByRole("dialog").filter({
        has: page.locator(".cc-payment-sheet"),
    });
}

export async function confirmUnifiedPayment(
    page,
    { method = "card", cardMask, bankName } = {}
) {
    const dialog = unifiedPaymentDialog(page);

    await dialog.waitFor({
        state: "visible",
    });

    if (method === "card") {
        await dialog.getByRole("button", {
            name: /^Банковская карта/,
        }).click();
    }

    if (method === "saved_card") {
        await dialog.getByRole("button", {
            name: cardMask instanceof RegExp
                ? cardMask
                : cardMask
                    ? new RegExp(
                        cardMask.replace(
                            /[.*+?^${}()|[\]\\]/g,
                            "\\$&"
                        )
                    )
                    : /Сохранённая карта/,
        }).click();
    }

    if (method === "sbp") {
        await dialog.getByRole("button", {
            name: /^СБП/,
        }).click();

        await dialog.getByRole("button", {
            name: bankName,
        }).click();
    }

    await dialog.locator(
        ".cc-payment-submit"
    ).click();
}
