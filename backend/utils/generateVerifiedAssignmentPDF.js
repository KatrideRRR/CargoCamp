const {
    escapeHtml,
    formatDate,
    formatMoneyRub,
    money,
    paymentLabel,
    statusLabel,
} = require("./legalDocumentFormatting");


const puppeteer = require("puppeteer");

const renderPhotoAnnex =
    require("./renderPhotoAnnex");



function renderHtml(snapshot, photoAnnex) {
    const terms = snapshot.terms;
    const customer = snapshot.customer;
    const executor = snapshot.executor;

    const detailRows = Array.isArray(terms.serviceDetailRows)
        ? terms.serviceDetailRows
        : [];


    const row = (label, value) => `
        <div class="row">
            <strong>${escapeHtml(label)}</strong>
            <span>${escapeHtml(value)}</span>
        </div>
    `;

    return `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="UTF-8">
<style>
    body {
        font-family: "DejaVu Sans", "Liberation Sans", Arial, sans-serif;
        padding: 16px;
        color: #172033;
        font-size: 12px;
        line-height: 1.55;
    }

    h1 {
        font-size: 21px;
        margin-bottom: 6px;
    }

    h2 {
        font-size: 15px;
        margin-top: 26px;
    }

    .subtitle {
        color: #64748b;
        margin-bottom: 24px;
    }

    .status {
        padding: 12px;
        margin-bottom: 20px;
        border: 1px solid #bfdbfe;
        border-radius: 8px;
        background: #eff6ff;
        font-weight: bold;
    }

    .row {
        display: flex;
        gap: 16px;
        margin: 8px 0;
        padding-bottom: 8px;
        border-bottom: 1px solid #e2e8f0;
    }

    .row strong {
        width: 180px;
        flex-shrink: 0;
    }

    .row span {
        flex: 1;
        white-space: pre-wrap;
        overflow-wrap: anywhere;
    }

    .notice {
        margin-top: 28px;
        padding: 15px;
        background: #f8fafc;
        border: 1px solid #e2e8f0;
        border-radius: 8px;
    }

    .footer {
        margin-top: 35px;
        color: #64748b;
        font-size: 10px;
    }
        .parties {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 14px;
        break-inside: avoid;
    }

    .party-card {
        min-width: 0;
        padding: 14px;
        border: 1px solid #dbe3ef;
        border-radius: 10px;
        background: #f8fafc;
    }

    .party-card h3 {
        margin: 0 0 10px;
        font-size: 14px;
    }

    .party-card .row {
        display: block;
        margin: 8px 0;
        padding: 0;
        border: 0;
    }

    .party-card .row strong {
        display: block;
        width: auto;
        color: #64748b;
        font-size: 10px;
    }

    .party-card .row span {
        display: block;
        font-size: 12px;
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

<h1>ДОГОВОР-ЗАДАНИЕ</h1>

<div class="subtitle">
    CargoCamp · Заказ №${escapeHtml(terms.orderId)}
    · Версия ${escapeHtml(snapshot.version)}
</div>

<div class="status">
    ЭЛЕКТРОННЫЙ ДОКУМЕНТ CARGOCAMP
</div>

${row("Номер документа", snapshot.documentNumber)}
${row("Сформирован", formatDate(snapshot.generatedAt))}

<h2>1. Участники</h2>

<div class="parties">
    <section class="party-card">
        <h3>Заказчик</h3>
        ${row("Имя в профиле", customer.profileName)}
        ${row("Номер пользователя", customer.userId)}
        ${row(
            "Номер проверки личности",
            customer.identity?.verificationId
        )}
        ${row(
            "Дата подтверждения личности",
            formatDate(customer.identity?.verifiedAt)
        )}
        ${row(
            "Срок действия подтверждения",
            formatDate(customer.identity?.expiresAt)
        )}
        ${row("Проверка личности", "Подтверждена на момент формирования")}
    </section>

    <section class="party-card">
        <h3>Исполнитель</h3>
        ${row("Имя в профиле", executor.profileName)}
        ${row("Номер пользователя", executor.userId)}
        ${row(
            "Номер проверки личности",
            executor.identity?.verificationId
        )}
        ${row(
            "Дата подтверждения личности",
            formatDate(executor.identity?.verifiedAt)
        )}
        ${row(
            "Срок действия подтверждения",
            formatDate(executor.identity?.expiresAt)
        )}
        ${row("Проверка личности", "Подтверждена на момент формирования")}
    </section>
</div>


<h2>2. Задание</h2>


${row("Категория", terms.category)}
${row("Подкатегория", terms.subcategory)}
${row("Услуга", terms.service || "—")}
${row("Основной адрес / место начала работ", terms.address)}
${row("Описание", terms.description)}

${row(
        "Время выполнения",
        terms.isAsap
            ? "Как можно скорее"
            : formatDate(terms.workTime)
    )}

${row(
        terms.hourlyAgreement
            ? "Минимальная согласованная стоимость"
            : "Согласованная стоимость",
        money(terms.priceKopecks)
    )}

${terms.hourlyAgreement ? `
    ${row(
        "Режим оплаты",
        "Почасовая оплата"
    )}

    ${row(
        "Минимальное оплачиваемое время",
        terms.hourlyAgreement.minimumHours + " ч"
    )}

    ${row(
        "Тариф сверх минимального периода",
        money(terms.hourlyAgreement.nextHourPriceKopecks) + "/ч"
    )}

    ${row(
        "Расчётный интервал",
        terms.hourlyAgreement.roundingMinutes + " мин"
    )}

    <div class="notice">
        Минимальная стоимость оплачивается независимо
        от продолжительности работ в пределах минимального
        оплачиваемого периода.

        Фактическое время округляется вверх до
        ${escapeHtml(terms.hourlyAgreement.roundingMinutes)} минут.

        Время сверх минимального периода
        оплачивается по согласованному тарифу.

        Итоговая стоимость дополнительного времени
        округляется до целой копейки.

        Изменения базовой стоимости учитываются
        на основании согласованных дополнительных
        соглашений.
    </div>
` : ""}
${row("Способ оплаты", paymentLabel(terms.paymentType))}

${detailRows.length > 0 ? `
<h2>3. Дополнительные условия заказа</h2>

${detailRows.map((item) =>
        row(item.label, item.value)
    ).join("")}
` : ""}

<h2>${detailRows.length > 0 ? "4" : "3"}. Статус документа</h2>

<div class="notice">
    Документ сформирован информационной системой
    CargoCamp по сведениям заказа.

    На момент формирования этого экземпляра
    электронные подписи отсутствовали.

    Дальнейшие подтверждения сторон фиксируются
    отдельно в журнале электронных подписей,
    привязанном к SHA-256 данного PDF.

    Содержание сформированного PDF при подписании
    не изменяется. Актуальный статус подписей
    определяется по записям CargoCamp.
</div>

${renderPhotoAnnex(photoAnnex)}

<div class="footer">
    Документ CargoCamp.
    Версия неизменяема после сохранения.
    Контроль целостности выполняется по SHA-256.
</div>

</body>
</html>`;
}

async function generateVerifiedAssignmentPDF(
    snapshot,
    photoAnnex = null
) {
    let browser;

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
            renderHtml(snapshot, photoAnnex),
            { waitUntil: "load" }
        );

        const pdf = await page.pdf({
            format: "A4",
            printBackground: true,
            margin: {
                top: "30px",
                right: "30px",
                bottom: "30px",
                left: "30px",
            },
        });

        return Buffer.from(pdf);
    } finally {
        if (browser) {
            await browser.close();
        }
    }
}

module.exports = generateVerifiedAssignmentPDF;
