const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const puppeteer = require("puppeteer");

const { Contract } = require("../models");

const {
    contractsRoot,
} = require("../config/storagePaths");

const DOCUMENT_TYPE = "verified_completion_confirmation";

function escapeHtml(value) {
    return String(value ?? "—")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function money(value) {
    if (value == null) return "Не применяется";

    return (Number(value) / 100).toLocaleString(
        "ru-RU",
        {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
        }
    ) + " ₽";
}

function renderHtml(snapshot, documentNumber) {
    const row = (label, value) => `
        <div class="row">
            <strong>${escapeHtml(label)}</strong>
            <span>${escapeHtml(value)}</span>
        </div>
    `;

    const executor = snapshot.partyRole === "executor";

    return `<!doctype html>
<html lang="ru">
<head>
<meta charset="UTF-8">
<style>
body {
    font-family: Arial, sans-serif;
    color: #172033;
    font-size: 13px;
    line-height: 1.6;
    padding: 18px;
}
h1 {
    font-size: 22px;
}
.row {
    display: flex;
    gap: 16px;
    padding: 10px 0;
    border-bottom: 1px solid #e2e8f0;
    break-inside: avoid;
}
.row strong {
    flex: 0 0 180px;
}
.row span {
    overflow-wrap: anywhere;
}
.notice {
    margin-top: 24px;
    padding: 14px;
    border: 1px solid #dbe3ef;
    border-radius: 8px;
}
</style>
</head>
<body>

<h1>${executor
    ? "ПОДТВЕРЖДЕНИЕ ВЫПОЛНЕНИЯ РАБОТ"
    : "ПОДТВЕРЖДЕНИЕ ПРИЁМКИ РАБОТ"}</h1>

${row("Номер документа", documentNumber)}
${row("Номер заказа", snapshot.orderId)}
${row("Участник", snapshot.userId)}
${row("Роль", executor ? "Исполнитель" : "Заказчик")}
${row("Основной договор", snapshot.assignmentNumber)}
${row("SHA-256 договора", snapshot.assignmentHash)}
${row("Стоимость заказа", money(snapshot.payablePriceKopecks))}

<div class="notice">
    ${executor
        ? "Исполнитель подтверждает выполнение работ по заказу."
        : "Заказчик подтверждает приёмку результата работ без замечаний при данной приёмке."}
</div>

${row(
    executor ? "Заявлено о получении" : "Заявлено об оплате",
    money(snapshot.cashAmountKopecks)
)}

<div class="notice">
    Подписание настоящего документа подтверждает
    только указанные в нём сведения.

    Документ не является банковским подтверждением
    перечисления денежных средств, не закрывает
    зарегистрированные споры и не означает
    подписание документа другой стороной.

    Сведения о ПЭП сохраняются отдельно и
    привязываются к SHA-256 настоящего PDF.
</div>

</body>
</html>`;
}

async function createCompletionConfirmation({
    snapshot,
    transaction,
}) {
    const previous = await Contract.findOne({
        where: {
            orderId: snapshot.orderId,
            type: DOCUMENT_TYPE,
        },
        order: [["version", "DESC"]],
        transaction,
    });

    const version = previous
        ? Number(previous.version) + 1
        : 1;

    const uuid = crypto.randomUUID();

    const documentNumber =
        `CC-CF-${snapshot.orderId}-${version}-${uuid}`;

    const fileName =
        `${DOCUMENT_TYPE}_${snapshot.orderId}_v${version}_${uuid}.pdf`;

    const root = path.join(contractsRoot, "verified");

    await fs.mkdir(root, { recursive: true });

    let browser;
    let pdf;

    try {
        browser = await puppeteer.launch({
            headless: true,
            args: [
                "--no-sandbox",
                "--disable-setuid-sandbox",
                "--disable-dev-shm-usage",
            ],
        });

        const page = await browser.newPage();

        await page.setContent(
            renderHtml(snapshot, documentNumber),
            { waitUntil: "load" }
        );

        pdf = Buffer.from(await page.pdf({
            format: "A4",
            printBackground: true,
            margin: {
                top: "30px",
                bottom: "30px",
                left: "30px",
                right: "30px",
            },
        }));
    } finally {
        if (browser) await browser.close();
    }

    const documentHash = crypto
        .createHash("sha256")
        .update(pdf)
        .digest("hex");

    const destination = path.join(root, fileName);

    await fs.writeFile(destination, pdf, {
        flag: "wx",
        mode: 0o600,
    });

    try {
        return await Contract.create({
            orderId: snapshot.orderId,
            ownerUserId: snapshot.userId,
            parentContractId: snapshot.assignmentId,

            type: DOCUMENT_TYPE,
            version,
            status: "draft",

            documentNumber,
            jurisdiction: "RU",
            templateCode: DOCUMENT_TYPE,
            templateVersion: "5",

            storageKey: `verified/${fileName}`,
            documentHash,

            metadata: {
                snapshot,
            },
        }, { transaction });

    } catch (error) {
        await fs.unlink(destination).catch(() => {});
        throw error;
    }
}

module.exports = {
    DOCUMENT_TYPE,
    createCompletionConfirmation,
    renderHtml,
};
