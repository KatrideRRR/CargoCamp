const {
    escapeHtml,
    formatDate,
    formatMoneyRub,
    money,
    paymentLabel,
    statusLabel,
} = require("./legalDocumentFormatting");

const fs = require("fs");
const path = require("path");
const puppeteer = require("puppeteer");
const renderPhotoAnnex = require("./renderPhotoAnnex");


function generateHTML(data) {

    return `

<!doctype html>
<html lang="ru">
    <head>
      <meta charset="UTF-8" />
      <style>
        body {
          font-family: "DejaVu Sans", "Liberation Sans", Arial, sans-serif;
          margin: 40px;
          line-height: 1.6;
          font-size: 14px;
          color: #111;
        }

        h1, h2 {
          text-align: center;
          margin-bottom: 18px;
        }

        .section {
          margin-top: 20px;
        }

        .section p {
          margin: 8px 0;
        }

        ul {
          margin: 10px 0 0 20px;
          padding: 0;
        }

        li {
          margin-bottom: 8px;
        }

        .signature-block {
          margin-top: 40px;
        }

        .auto-signature-note {
          font-style: italic;
          margin-top: 20px;
        }

        .second-page {
          page-break-before: always;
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
      <h1>ДОГОВОР №${escapeHtml(data.orderId)}</h1>

      <div class="section">
        <strong>Дата заключения:</strong> ${escapeHtml(data.approvalDate)}<br>
      </div>

      <div class="section">
        <p><strong>Заказчик:</strong> ${escapeHtml(data.customerName)} (номер пользователя: ${escapeHtml(data.customerId)})</p>
        <p><strong>Исполнитель:</strong> ${escapeHtml(data.performerName)} (номер пользователя: ${escapeHtml(data.performerId)})</p>
      </div>

      <div class="section">
        <p><strong>Стороны договорились о следующем:</strong></p>
        <ul>
          <li>Исполнитель обязуется выполнить работу по заказу в категории: <strong>${escapeHtml(data.category)}</strong>, подкатегории: <strong>${escapeHtml(data.subcategory)}</strong>.</li>
          <li>Адрес выполнения: <strong>${escapeHtml(data.address)}</strong>.</li>
          <li>Описание заказа: ${escapeHtml(data.description)}</li>

<li>
    Услуга:
    <strong>${escapeHtml(data.serviceName || "—")}</strong>
</li>

${Array.isArray(data.serviceDetailRows) &&
    data.serviceDetailRows.length > 0
        ? `
        <li>
            <strong>Дополнительные условия заказа:</strong>
            <ul>
                ${data.serviceDetailRows.map((item) => `
                    <li>
                        ${escapeHtml(item.label)}:
                        <strong>${escapeHtml(item.value)}</strong>
                    </li>
                `).join("")}
            </ul>
        </li>
    `
        : ""}

          <li>${data.hourlyAgreement
              ? "Минимальная согласованная стоимость:"
              : "Стоимость работ:"} <strong>${escapeHtml(formatMoneyRub(data.price))}</strong>.</li>
          ${data.hourlyAgreement ? `
          <li>
              <strong>Почасовые условия оплаты:</strong>
              <ul>
                  <li>
                      Минимальный оплачиваемый период:
                      ${escapeHtml(
                          data.hourlyAgreement.minimumHours
                      )} ч.
                  </li>
                  <li>
                      Согласованная минимальная стоимость:
                      ${escapeHtml(money(
                          data.hourlyAgreement.agreedMinimumPriceKopecks
                      ))}.
                  </li>
                  <li>
                      Стоимость дополнительного часа:
                      ${escapeHtml(money(
                          data.hourlyAgreement.nextHourPriceKopecks
                      ))}/ч.
                  </li>
                  <li>
                      Интервал округления:
                      ${escapeHtml(
                          data.hourlyAgreement.roundingMinutes
                      )} мин.
                  </li>
              </ul>
          </li>
          ` : ""}

          <li>Форма оплаты: <strong>${escapeHtml(paymentLabel(data.paymentType))}</strong>.</li>
          <li>Запланированное время выполнения: <strong>${escapeHtml(data.dueDate)}</strong>.</li>
        </ul>
      </div>

      <div class="signature-block">
        <p class="auto-signature-note">
Настоящий документ сформирован автоматически
информационной системой CargoCamp на основании
сведений о заказе и действий его участников.

Факты направления исполнителем заявки и её
одобрения заказчиком фиксируются системой CargoCamp.

Сведения о применении сторонами электронной подписи
и подтверждении их личности устанавливаются отдельно.        </p>
      </div>

      ${
        data.completeAt && Array.isArray(data.completedBy) && data.completedBy.length === 2
            ? `
            <div class="second-page">
<h2>Информация о завершении заказа</h2>
              <p>
                Завершение работ по заказу №${escapeHtml(data.orderId)} зафиксировано:
                <strong>${escapeHtml(formatDate(data.completeAt))}</strong>.
              </p>
              <p>
Стороны отметили завершение заказа в информационной
системе CargoCamp.

Факт подтверждения завершения заказа сам по себе
не удостоверяет отсутствие претензий, получение
оплаты или подписание отдельного акта приёмки.
              </p>


${data.completionPaymentEvidence ? `
    <h3>Заявления сторон при завершении</h3>

    <p>
        Решение заказчика:
        ${escapeHtml(
                data.completionPaymentEvidence.customer
                    ?.qualityDecision === "accepted"
                    ? "Принято без замечаний"
                    : data.completionPaymentEvidence.customer
                        ?.qualityDecision === "remarks"
                        ? "Заявлены замечания"
                        : "Не зафиксировано"
            )}
    </p>

    ${data.completionPaymentEvidence.customer?.remarks
                ? `<p>
            Замечания:
            ${escapeHtml(
                    data.completionPaymentEvidence.customer.remarks
                )}
        </p>`
                : ""}

    ${data.completionPaymentEvidence.paymentType === "cash"
                ? `
            <p>
                Заказчик заявил об оплате:
                ${escapeHtml(
                    data.completionPaymentEvidence.customer
                        ?.cashAmountKopecks == null
                        ? "Не зафиксировано"
                        : (
                        Number(
                            data.completionPaymentEvidence.customer
                                .cashAmountKopecks
                        ) / 100
                    ).toFixed(2) + " ₽"
                )}
            </p>

            <p>
                Исполнитель заявил о получении:
                ${escapeHtml(
                    data.completionPaymentEvidence.executor
                        ?.cashAmountKopecks == null
                        ? "Не зафиксировано"
                        : (
                        Number(
                            data.completionPaymentEvidence.executor
                                .cashAmountKopecks
                        ) / 100
                    ).toFixed(2) + " ₽"
                )}
            </p>
        `
                : ""}

    ${data.completionPaymentEvidence.paymentType === "guarantee"
                ? `<p>
            Заказчик:
            ${data.completionPaymentEvidence.guarantee
                    ?.releaseAuthorized
                    ? "разрешил выплату"
                    : "не разрешил выплату"}.
            Фактическая выплата исполнителю
            данным документом не подтверждается.
        </p>`
                : ""}

    <p>
        Данные являются заявлениями сторон,
        зафиксированными системой CargoCamp.
        Они не заменяют отдельную электронную подпись
        или документы платёжного провайдера.
    </p>
` : ""}


            </div>
          `
            : ""
    }
      ${renderPhotoAnnex(data.photoAnnex)}
    </body>
    </html>
  `;
}

async function generateContractPDF(data, savePath) {
    let browser;

    try {
        const htmlContent = generateHTML(data);

        const dir = path.dirname(savePath);
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }

        browser = await puppeteer.launch({
            headless: true,
            args: [
                "--no-sandbox",
                "--disable-setuid-sandbox",
                "--disable-dev-shm-usage",
                "--disable-gpu",
                "--no-zygote",
                "--single-process",
            ],
        });

        const page = await browser.newPage();

        await page.setContent(htmlContent, {
            waitUntil: "networkidle0",
        });

        await page.pdf({
            path: savePath,
            format: "A4",
            printBackground: true,
            margin: {
                top: "40px",
                bottom: "40px",
                left: "40px",
                right: "40px",
            },
        });

        return savePath;
    } catch (error) {
        console.error("❌ Ошибка генерации PDF договора:", error);
        throw error;
    } finally {
        if (browser) {
            await browser.close().catch(() => {});
        }
    }
}

module.exports = generateContractPDF;
