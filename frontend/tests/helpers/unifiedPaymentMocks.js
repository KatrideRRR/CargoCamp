import { expect } from "../fixtures/safeTest";

export async function mockUnifiedPaymentMethods(
    page,
    {
        autoPaymentCard = null,
    } = {}
) {
    const methods = {
        card: true,
        savedCard: true,
        hostedBankPayment: true,
        sbp: false,
        sbpBinding: false,
        savedSbp: false,
    };

    await page.route(
        "**/api/payment-cards/capabilities",
        async route => {
            expect(route.request().method()).toBe("GET");

            await route.fulfill({
                status: 200,
                json: {
                    success: true,
                    provider: "tbank",
                    autoPaymentCard: autoPaymentCard
                        ? {
                            selectionKey: "a".repeat(64),
                            ...autoPaymentCard,
                        }
                        : null,
                    methods,
                    purposes: {
                        premium: { ...methods },
                        debt: { ...methods },
                        promotion: { ...methods },
                        commission: { ...methods },
                    },
                    autoCommission: {
                        card: true,
                        sbp: false,
                    },
                },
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
    { method = "card", cardMask } = {}
) {
    const dialog = unifiedPaymentDialog(page);

    await expect(dialog).toBeVisible();

    if (method === "card" || method === "redirect") {
        await expect(dialog).toContainText(
            "Оплата через Т-Банк"
        );
    } else if (method === "saved_card") {
        if (cardMask) {
            await expect(dialog).toContainText(cardMask);
        }
    } else {
        throw new Error(
            "Unsupported payment mode: " + method
        );
    }

    const submit = dialog.locator(".cc-payment-submit");

    await expect(submit).toBeEnabled();
    await submit.click();
}
