"use strict";

const { createHash } = require("node:crypto");

const PURPOSES = {
    premium: "Покупка Premium",
    promotion: "Продвижение заказа",
    debt: "Погашение задолженности",
    commission: "Комиссия сервиса",
};

function smtpConfig(env = process.env) {
    const host = env.PAYMENT_SMTP_HOST;
    const user = env.PAYMENT_SMTP_USER;
    const pass = env.PAYMENT_SMTP_PASSWORD;
    const port = Number(env.PAYMENT_SMTP_PORT || 465);

    if (!host || !user || !pass) {
        return null;
    }

    if (![465, 587].includes(port)) {
        throw new Error("INVALID_PAYMENT_SMTP_PORT");
    }

    return {
        host,
        port,
        secure: port === 465,
        requireTLS: port === 587,

        auth: {
            user,
            pass,
        },

        connectionTimeout: 10000,
        greetingTimeout: 10000,
        socketTimeout: 20000,

        disableFileAccess: true,
        disableUrlAccess: true,
    };
}

function buildPaymentEmail(row, recipient, sender) {
    const purpose = PURPOSES[row.purpose];
    const amount = Number(row.amount_kopecks);

    if (
        !purpose ||
        !Number.isSafeInteger(amount) ||
        amount <= 0 ||
        !/^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(
            recipient || ""
        )
    ) {
        throw new Error("INVALID_PAYMENT_EMAIL");
    }

    const formattedAmount = new Intl.NumberFormat(
        "ru-RU",
        {
            style: "currency",
            currency: "RUB",
            minimumFractionDigits: 2,
        }
    ).format(amount / 100);

    const messageHash = createHash("sha256")
        .update(`${row.provider}:${row.payment_id}`)
        .digest("hex");

    return {
        from: {
            name: "CargoCamp",
            address: sender,
        },

        to: {
            address: recipient,
            name: "",
        },

        subject: "CargoCamp — оплата подтверждена",

        messageId:
            `<payment-${messageHash}@cargocamp.ru>`,

        text: [
            "CargoCamp",
            "",
            "Оплата успешно подтверждена.",
            "",
            `Назначение: ${purpose}`,
            `Сумма: ${formattedAmount}`,
            "Способ оплаты: сохранённая карта",
            "",
            "Управление автосписаниями:",
            "https://cargocamp.ru/profile",
            "",
            "Чтобы отключить автосписание, снимите",
            "галочку с карты или удалите её",
            "в разделе «Привязанные карты».",
            "",
            "Поддержка: partner@cargocamp.ru",
            "",
            "Это уведомление об оплате, не кассовый чек.",
        ].join("\n"),
    };
}

function classifySmtpError(error) {
    const code = Number(error?.responseCode);

    // Явный временный отказ SMTP.
    if (code >= 400 && code < 500) {
        return {
            status: "pending",
            error: `SMTP_${code}`,
            delay: 300,
        };
    }

    // Явный окончательный отказ SMTP.
    if (code >= 500 && code < 600) {
        return {
            status: "failed",
            error: `SMTP_${code}`,
        };
    }

    // Без однозначного результата повторная
    // отправка может продублировать письмо.
    return {
        status: "unknown",
        error: "SMTP_RESULT_UNKNOWN",
    };
}

function createPaymentEmailWorker({
    store,
    getEmail,
    sendEmail,
}) {
    let running = false;

    return async function run() {
        if (running) {
            return { skipped: true };
        }

        running = true;

        try {
            await store.discover();
            await store.markStale();

            if (!sendEmail) {
                return {
                    skipped: true,
                    reason: "smtp_not_configured",
                };
            }

            const rows = await store.listPending();

            const result = {
                sent: 0,
                errors: 0,
                waitingEmail: 0,
            };

            for (const candidate of rows) {
                const row = await store.claim(candidate.id);

                if (!row) continue;

                let email;

                try {
                    email = await getEmail(row.user_id);
                } catch {
                    await store.finish(row, {
                        status: "pending",
                        error: "EMAIL_LOOKUP_FAILED",
                        delay: 300,
                    });

                    result.errors++;
                    continue;
                }

                if (!email) {
                    await store.finish(row, {
                        status: "pending",
                        error: "EMAIL_NOT_SPECIFIED",
                        delay: 900,
                    });

                    result.waitingEmail++;
                    continue;
                }

                try {
                    await sendEmail(row, email);
                } catch (error) {
                    await store.finish(
                        row,
                        classifySmtpError(error)
                    );

                    result.errors++;
                    continue;
                }

                // После приёма письма SMTP сохраняем
                // результат. Повторный запуск его не отправит.
                await store.finish(row, {
                    status: "sent",
                });

                result.sent++;
            }

            return result;

        } finally {
            running = false;
        }
    };
}

let productionWorker = null;

async function recoverPaymentEmails() {
    if (!productionWorker) {
        const { sequelize } = require("../models");
        const { QueryTypes } = require("sequelize");

        const {
            getPaymentNotificationEmail,
        } = require("./tbankCardBindingService");

        const {
            createPaymentEmailStore,
        } = require("./paymentEmailQueue");

        const config = smtpConfig();

        let sendEmail = null;

        if (config) {
            const transport =
                require("nodemailer").createTransport(config);

            const sender =
                process.env.PAYMENT_SMTP_FROM ||
                config.auth.user;

            sendEmail = async (row, email) => {
                const result = await transport.sendMail(
                    buildPaymentEmail(row, email, sender)
                );

                if (
                    result.accepted?.length !== 1 ||
                    result.rejected?.length
                ) {
                    throw new Error("SMTP_NOT_ACCEPTED");
                }
            };
        }

        productionWorker = createPaymentEmailWorker({
            store: createPaymentEmailStore({
                sequelize,
                QueryTypes,
            }),

            getEmail: getPaymentNotificationEmail,
            sendEmail,
        });
    }

    return productionWorker();
}

module.exports = {
    smtpConfig,
    buildPaymentEmail,
    classifySmtpError,
    createPaymentEmailWorker,
    recoverPaymentEmails,
};
