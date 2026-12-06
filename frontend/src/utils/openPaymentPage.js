import { Capacitor } from "@capacitor/core";
import { Browser } from "@capacitor/browser";
import { AppLauncher } from "@capacitor/app-launcher";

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
        const isBankAppLink = [
            "www.tbank-online.com",
            "tbank-online.com",
            "qr.nspk.ru",
        ].includes(url.hostname.toLowerCase());

        if (isBankAppLink) {
            try {
                const result = await AppLauncher.openUrl({
                    url: url.href,
                });

                if (result?.completed) {
                    return;
                }
            } catch {
                // Если системный переход недоступен,
                // открываем банковскую страницу.
            }
        }

        await Browser.open({
            url: url.href,
            presentationStyle: "fullscreen",
        });

        return;
    }

    window.location.href = url.href;
}
