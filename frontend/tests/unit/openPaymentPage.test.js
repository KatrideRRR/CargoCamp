jest.mock("@capacitor/app-launcher", () => ({
    AppLauncher: {
        openUrl: jest.fn().mockResolvedValue({
            completed: true,
        }),
    },
}));

import { Capacitor } from "@capacitor/core";
import { Browser } from "@capacitor/browser";

import {
    openPaymentPage,
} from "../../src/utils/openPaymentPage";

jest.mock("@capacitor/core", () => ({
    Capacitor: {
        isNativePlatform: jest.fn(),
    },
}));

jest.mock("@capacitor/browser", () => ({
    Browser: {
        open: jest.fn(),
    },
}));

describe("Opening payment page", () => {
    beforeEach(() => {
        Capacitor.isNativePlatform.mockReturnValue(true);
        Browser.open.mockResolvedValue(undefined);
    });

    test("открывает Т-Банк через Capacitor Browser", async () => {
        const url =
            "https://linkpayment.tbank-online.com/test";

        await openPaymentPage(url);

        expect(Browser.open).toHaveBeenCalledTimes(1);

        expect(Browser.open).toHaveBeenCalledWith({
            url,
            presentationStyle: "fullscreen",
        });
    });

    test("открывает ЮKassa через Capacitor Browser", async () => {
        const url = "https://yoomoney.ru/test";

        await openPaymentPage(url);

        expect(Browser.open).toHaveBeenCalledWith({
            url,
            presentationStyle: "fullscreen",
        });
    });

    test.each([
        "http://example.com",
        "javascript:alert(1)",
        "file:///test",
        "https://user:password@example.com",
        "https://user@example.com",
        "invalid",
        "",
    ])("отклоняет недопустимый URL: %s", async url => {
        await expect(openPaymentPage(url))
            .rejects.toThrow();

        expect(Browser.open)
            .not.toHaveBeenCalled();
    });

    test("передаёт ошибку открытия вызывающему коду", async () => {
        Browser.open.mockRejectedValueOnce(
            new Error("Browser unavailable")
        );

        await expect(openPaymentPage(
            "https://yoomoney.ru/test"
        )).rejects.toThrow("Browser unavailable");
    });
});
