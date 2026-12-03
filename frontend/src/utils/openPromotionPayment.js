import { Capacitor } from "@capacitor/core";
import { Browser } from "@capacitor/browser";

const POLL_INTERVAL = 3000;
const MAX_WAIT = 180000;

function normalizePaymentStatus(value) {
    const status = String(value || "")
        .trim()
        .toLowerCase();

    if (["succeeded", "confirmed", "paid"].includes(status)) {
        return "succeeded";
    }

    if (
        [
            "canceled",
            "cancelled",
            "rejected",
            "failed",
            "auth_fail",
        ].includes(status)
    ) {
        return "failed";
    }

    return "processing";
}

export async function openPromotionPayment({
    url,
    checkStatus,
}) {
    const paymentUrl = new URL(url);

    if (paymentUrl.protocol !== "https:") {
        throw new Error("Недопустимый адрес оплаты");
    }

    // В обычном браузере сохраняем прежний сценарий.
    if (!Capacitor.isNativePlatform()) {
        window.location.assign(paymentUrl.href);
        return "redirected";
    }

    return new Promise((resolve) => {
        let finished = false;
        let timer = null;
        let timeout = null;
        let listener = null;
        let checking = false;
        let browserClosed = false;
        let browserOpened = false;

        const finish = async (result) => {
            if (finished) return;

            finished = true;

            clearTimeout(timer);
            clearTimeout(timeout);

            if (listener) {
                try {
                    await listener.remove();
                } catch {
                    // Ошибка очистки не меняет результат оплаты.
                }
            }

            // Закрытие поддерживается на iOS.
            if (
                Capacitor.getPlatform() === "ios" &&
                browserOpened &&
                !browserClosed
            ) {
                try {
                    await Browser.close();
                } catch {
                    // Платёж уже проверен.
                }
            }

            resolve(result);
        };

        const poll = async () => {
            if (finished || checking) return;

            checking = true;

            let result = "processing";

            try {
                result = normalizePaymentStatus(
                    await checkStatus()
                );
            } catch {
                // Сетевая ошибка не означает отказ банка.
            } finally {
                checking = false;
            }

            if (finished) return;

            if (
                result === "succeeded" ||
                result === "failed"
            ) {
                await finish(result);
                return;
            }

            if (browserClosed) {
                await finish("processing");
                return;
            }

            timer = setTimeout(
                poll,
                POLL_INTERVAL
            );
        };

        const start = async () => {
            try {
                listener = await Browser.addListener(
                    "browserFinished",
                    () => {
                        browserClosed = true;

                        clearTimeout(timer);

                        // Последняя проверка после возврата.
                        void poll();
                    }
                );

                await Browser.open({
                    url: paymentUrl.href,
                    presentationStyle: "fullscreen",
                });

                browserOpened = true;

                if (finished) return;

                timeout = setTimeout(
                    () => {
                        void finish("processing");
                    },
                    MAX_WAIT
                );

                void poll();
            } catch {
                // Заказ уже существует. Не создаём новый.
                await finish("processing");
            }
        };

        void start();
    });
}
