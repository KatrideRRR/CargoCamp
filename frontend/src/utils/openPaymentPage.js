import { Capacitor } from "@capacitor/core";
import { Browser } from "@capacitor/browser";

export async function openPaymentPage(rawUrl) {
    const url = new URL(rawUrl);

    if (
        url.protocol !== "https:" ||
        url.username ||
        url.password
    ) {
        throw new Error(
            "Некорректная ссылка на банковский интерфейс"
        );
    }

    if (Capacitor.isNativePlatform()) {
        await Browser.open({
            url: url.href,
            presentationStyle: "fullscreen",
        });

        return;
    }

    window.location.href = url.href;
}
