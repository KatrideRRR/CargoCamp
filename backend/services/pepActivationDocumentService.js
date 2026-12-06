const {
    escapeHtml,
    formatDate,
    formatMoneyRub,
    money,
    paymentLabel,
    statusLabel,
} = require("../utils/legalDocumentFormatting");

const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const puppeteer = require("puppeteer");

const { contractsRoot } = require("../config/storagePaths");

const DOCUMENT_TYPE = "pep_activation";


function renderHtml(snapshot) {
    const e = escapeHtml;

    return `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="UTF-8">
<style>
body {
    font-family: "DejaVu Sans", "Liberation Sans", Arial, sans-serif;
    font-size: 13px;
    line-height: 1.65;
    color: #202124;
    padding: 18px;
}
h1 {
    font-size: 23px;
    margin-bottom: 4px;
}
h2 {
    font-size: 16px;
    margin-top: 24px;
}
.meta {
    color: #555;
    font-size: 12px;
}
table {
    width: 100%;
    border-collapse: collapse;
}
td {
    padding: 9px;
    border-bottom: 1px solid #ddd;
    vertical-align: top;
    overflow-wrap: anywhere;
}
.footer {
    margin-top: 28px;
    font-size: 11px;
    color: #555;
}

    h1, h2, h3 {
        break-after: avoid;
        page-break-after: avoid;
    }

    p, li {
        orphans: 3;
        widows: 3;
    }

</style>
</head>
<body>

<h1>CargoCamp</h1>

<h2>Заявление о подключении
простой электронной подписи</h2>

<p class="meta">
    Документ № ${e(snapshot.documentNumber)}
</p>

<table>
<tr>
    <td>Номер пользователя</td>
    <td>${e(snapshot.userId)}</td>
</tr>
<tr>
    <td>Проверка личности</td>
    <td>${e(snapshot.verificationId)}</td>
</tr>
<tr>
    <td>Дата формирования</td>
    <td>${e(formatDate(snapshot.generatedAt))}</td>
</tr>
<tr>
    <td>Редакция правил ПЭП</td>
    <td>${e(snapshot.policyVersion)}</td>
</tr>
<tr>
    <td>SHA-256 правил</td>
    <td>${e(snapshot.policySha256)}</td>
</tr>
</table>

<h2>Заявление</h2>

<p>
    Прошу подключить простую электронную подпись
    для моей учётной записи в информационной
    системе CargoCamp.
</p>

<p>
    Подтверждаю ознакомление с принятой мной
    редакцией Правил использования простой
    электронной подписи CargoCamp.
</p>

<p>
    Подтверждаю намерение подписать настоящее
    заявление посредством одноразового SMS-кода,
    направленного на привязанный номер телефона.
</p>

<p>
    Подключение ПЭП осуществляется на срок
    не более 180 календарных дней в соответствии
    с действующими Правилами.
</p>

<p>
    Настоящее заявление не является договором
    выполнения работ, подтверждением оплаты
    или приёмкой какого-либо заказа.
    Каждый последующий документ подписывается отдельно.
</p>

<p class="footer">
    Факт подписания подтверждается отдельной
    серверной записью, связанной с контрольной
    суммой настоящего PDF.
</p>

</body>
</html>`;
}

async function generatePepActivationDocument(snapshot) {
    const browser = await puppeteer.launch({
        headless: true,
        args: [
            "--no-sandbox",
            "--disable-setuid-sandbox",
            "--disable-dev-shm-usage",
        ],
    });

    try {
        const page = await browser.newPage();

        await page.setContent(
            renderHtml(snapshot),
            { waitUntil: "load" }
        );

        const pdf = Buffer.from(await page.pdf({
            format: "A4",
            printBackground: true,
            margin: {
                top: "25px",
                bottom: "25px",
                left: "25px",
                right: "25px",
            },
        }));

        const directory = path.join(
            contractsRoot,
            "verified"
        );

        await fs.mkdir(directory, {
            recursive: true,
        });

        const fileName =
            `pep_activation_${snapshot.userId}_` +
            `${crypto.randomUUID()}.pdf`;

        const storageKey = `verified/${fileName}`;

        await fs.writeFile(
            path.join(directory, fileName),
            pdf,
            { flag: "wx" }
        );

        return {
            storageKey,
            documentHash: crypto
                .createHash("sha256")
                .update(pdf)
                .digest("hex"),
        };
    } finally {
        await browser.close();
    }
}

module.exports = {
    DOCUMENT_TYPE,
    generatePepActivationDocument,
};
