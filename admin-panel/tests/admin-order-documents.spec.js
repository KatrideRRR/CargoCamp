import { test, expect } from "./fixtures/safeTest";
import {
    setAdminAuth,
    ADMIN_TEST_TOKEN,
} from "./utils/adminTestAuth";

import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import JSZip from "jszip";

// Generate a valid two-page PDF without external files.
function makePdf() {
    const objects = [
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>",
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] /Contents 5 0 R >>",
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] /Contents 5 0 R >>",
        "<< /Length 18 >>\nstream\n0 0 50 50 re f\nq\nQ\nendstream",
    ];

    let result = "%PDF-1.4\n";
    const offsets = [0];

    objects.forEach((value, index) => {
        offsets.push(Buffer.byteLength(result));
        result += `${index + 1} 0 obj\n${value}\nendobj\n`;
    });

    const xref = Buffer.byteLength(result);

    result += `xref\n0 ${offsets.length}\n`;
    result += "0000000000 65535 f \n";

    for (const offset of offsets.slice(1)) {
        result += `${String(offset).padStart(10, "0")} 00000 n \n`;
    }

    result += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\n`;
    result += `startxref\n${xref}\n%%EOF\n`;

    return Buffer.from(result);
}

const PDF = makePdf();

const HASH = createHash("sha256")
    .update(PDF)
    .digest("hex");

const ORDER = {
    id: 777,
    creatorId: 10,
    executorId: 20,
    status: "completed",
    disputes: [],
};

const TYPES = [
    "verified_assignment",
    "verified_assignment",
    "verified_completion_act",
    "verified_addendum",
    "regular_addendum",
    "verified_completion_confirmation",
];

const DOCUMENTS = [
    {
        id: "legacy",
        orderId: 777,
        type: "legacy_contract",
        version: null,
        status: "legacy",
        documentHash: null,
        pdfAvailable: true,
        evidenceAvailable: false,
        signatures: [],
    },
    ...TYPES.map((type, index) => ({
        id: String(401 + index),
        orderId: 777,
        type,
        version: index === 1 ? 2 : 1,
        documentNumber: `TEST-${401 + index}`,
        documentHash: HASH,
        status: index === 0
            ? "superseded"
            : "fully_signed",
        pdfAvailable: true,
        evidenceAvailable: index < 4,
        createdAt: "2026-12-01T10:00:00Z",
        signatures: index === 1 ? [
            {
                id: "1",
                partyRole: "creator",
                matchesDocumentHash: true,
            },
            {
                id: "2",
                partyRole: "executor",
                matchesDocumentHash: false,
            },
        ] : [],
    })),
    {
        id: "499",
        orderId: 777,
        type: "verified_assignment",
        version: 3,
        documentNumber: "TEST-499",
        status: "draft",
        pdfAvailable: false,
        evidenceAvailable: false,
        signatures: [],
    },
];

const API = "/api/admin/identity/orders/777/documents";

const REPORT = {
    reportType: "cargocamp_contract_evidence",
    document: { id: "401" },
    integrity: { hashMatches: true },
};

async function setup(page, options = {}) {
    await setAdminAuth(page);

    const state = {
        lists: 0,
        files: [],
        evidence: [],
    };

    await page.route(
        "**/api/admin/orders/777",
        route => route.fulfill({ json: ORDER })
    );

    await page.route(
        "**/api/admin/orders/777/logs",
        route => route.fulfill({ json: { rows: [] } })
    );

    await page.route(`**${API}`, async route => {
        expect(route.request().method()).toBe("GET");
        expect(route.request().headers().authorization)
            .toBe(`Bearer ${ADMIN_TEST_TOKEN}`);

        state.lists++;

        await route.fulfill({
            status: options.listStatus ?? 200,
            json: options.listBody ?? {
                success: true,
                orderId: 777,
                documents: options.documents ?? DOCUMENTS,
            },
        });
    });

    await page.route(`**${API}/*/file`, async route => {
        expect(route.request().method()).toBe("GET");
        expect(route.request().headers().authorization)
            .toBe(`Bearer ${ADMIN_TEST_TOKEN}`);

        const id = route.request().url().split("/").at(-2);

        state.files.push(id);

        if (options.fileStatus) {
            return route.fulfill({
                status: options.fileStatus,
                json: { message: "Документ недоступен" },
            });
        }

        await route.fulfill({
            contentType: "application/pdf",
            body: options.invalidPdf
                ? Buffer.from("Not a PDF")
                : PDF,
        });
    });

    await page.route(
        "**/api/admin/identity/contracts/401/evidence",
        async route => {
            expect(route.request().method()).toBe("GET");

            expect(route.request().headers().authorization)
                .toBe(`Bearer ${ADMIN_TEST_TOKEN}`);

            state.evidence.push("401");

            await route.fulfill({ json: REPORT });
        }
    );

    await page.goto("/orders/777");

    await expect(page.getByRole("heading", {
        name: "Детали заказа #777",
    })).toBeVisible();

    expect(state.lists).toBe(0);

    await page.getByRole("button", {
        name: "Документы",
        exact: true,
    }).click();

    return state;
}

function cards(page) {
    return page.locator(".aod-document-card");
}

function card(page, id) {
    return cards(page).filter({
        hasText: `TEST-${id}`,
    });
}

test("отображает все типы документов и редакции", async ({ page }) => {
    await setup(page);

    await expect(cards(page)).toHaveCount(8);

    for (const title of [
        "Договор старого образца",
        "Договор-задание",
        "Акт завершения работ",
        "Дополнительное соглашение",
        "Подтверждение завершения",
    ]) {
        await expect(cards(page).filter({
            hasText: title,
        }).first()).toBeVisible();
    }

    await expect(card(page, 401))
        .toContainText("Архивная редакция");

    await expect(card(page, 402))
        .toContainText("Версия 2");
});

test("отображает подписи и контрольную сумму", async ({ page }) => {
    await setup(page);

    const item = card(page, 402);

    await expect(item)
        .toContainText("Подпись относится к этой версии");

    await expect(item)
        .toContainText("SHA-256 подписи не совпадает");

    await item.locator("summary").click();

    await expect(item.locator("code"))
        .toHaveText(HASH);
});

test("не выдаёт старый договор за исторически проверенный", async ({ page }) => {
    await setup(page);

    const item = cards(page).first();

    await expect(item)
        .toContainText("Историческая контрольная сумма не сохранена");

    await expect(item.locator("code")).toHaveCount(0);

    await expect(item.getByRole("button", {
        name: "Скачать доказательства подписания",
    })).toHaveCount(0);
});

test("недоступный PDF нельзя открыть или скачать", async ({ page }) => {
    const state = await setup(page);

    const item = card(page, 499);

    await expect(item).toContainText("PDF недоступен");

    await expect(item.getByRole("button")).toHaveCount(0);

    expect(state.files).toHaveLength(0);
});

test("показывает пустой архив", async ({ page }) => {
    await setup(page, { documents: [] });

    await expect(page.getByText("Документов пока нет"))
        .toBeVisible();

    await expect(cards(page)).toHaveCount(0);
});

test("отклоняет ответ для другого заказа", async ({ page }) => {
    await setup(page, {
        listBody: {
            success: true,
            orderId: 999,
            documents: DOCUMENTS,
        },
    });

    await expect(page.locator(".aod-documents").getByRole("alert"))
        .toBeVisible();

    await expect(cards(page)).toHaveCount(0);
});

test("обновляет архив", async ({ page }) => {
    const state = await setup(page);

    await expect(cards(page)).toHaveCount(8);

    const before = state.lists;

    await page.getByRole("button", {
        name: "Обновить документы",
    }).click();

    await expect.poll(() => state.lists)
        .toBeGreaterThan(before);

    await expect(cards(page)).toHaveCount(8);
});

test("скачивает оригинальные байты PDF", async ({ page }) => {
    const state = await setup(page);

    const pending = page.waitForEvent("download");

    await card(page, 401).getByRole("button", {
        name: "Скачать PDF",
    }).click();

    const download = await pending;

    expect(download.suggestedFilename())
        .toBe("verified_assignment-777-401-v1.pdf");

    expect(await readFile(await download.path()))
        .toEqual(PDF);

    expect(state.files).toEqual(["401"]);
});

test("открывает PDF и переключает страницы", async ({ page }) => {
    await setup(page);

    await card(page, 401).getByRole("button", {
        name: "Просмотреть",
    }).click();

    const dialog = page.getByRole("dialog", {
        name: "Договор-задание",
    });

    await expect(dialog).toBeVisible();

    await expect(dialog.locator("canvas"))
        .toBeVisible({ timeout: 20000 });

    await expect(dialog.getByText("1 / 2"))
        .toBeVisible();

    await dialog.getByRole("button", {
        name: "Следующая страница",
    }).click();

    await expect(dialog.getByText("2 / 2"))
        .toBeVisible();

    await expect(dialog.locator("canvas"))
        .toHaveAttribute("aria-label", "Страница 2 PDF");

    await dialog.getByRole("button", {
        name: "Закрыть документ",
    }).click();

    await expect(dialog).toHaveCount(0);
});

test("скачивает доказательства подписания без изменения содержимого", async ({ page }) => {
    const state = await setup(page);

    const pending = page.waitForEvent("download");

    await card(page, 401).getByRole("button", {
        name: "Скачать доказательства подписания",
    }).click();

    const download = await pending;

    expect(download.suggestedFilename())
        .toBe("cargocamp-evidence-401.json");

    expect(JSON.parse(
        await readFile(await download.path(), "utf8")
    )).toEqual(REPORT);

    expect(state.evidence).toEqual(["401"]);
});

test("ZIP содержит оригиналы и корректный manifest", async ({ page }) => {
    const state = await setup(page);

    const pending = page.waitForEvent("download");

    await page.getByRole("button", {
        name: "Скачать все доступные PDF (ZIP)",
    }).click();

    const download = await pending;

    expect(download.suggestedFilename())
        .toBe("cargocamp-order-777-documents.zip");

    const zip = await JSZip.loadAsync(
        await readFile(await download.path())
    );

    const manifest = JSON.parse(
        await zip.file("manifest.json").async("string")
    );

    expect(String(manifest.orderId)).toBe("777");
    expect(manifest.documents).toHaveLength(7);

    expect(manifest.unavailableDocuments.map(item => item.id))
        .toEqual(["499"]);

    expect(state.files).toHaveLength(7);

    for (const item of manifest.documents) {
        expect(await zip.file(item.filename).async("nodebuffer"))
            .toEqual(PDF);
    }

    expect(Object.keys(zip.files)).toHaveLength(8);
});

test("показывает ошибку недоступного файла", async ({ page }) => {
    await setup(page, { fileStatus: 409 });

    await card(page, 401).getByRole("button", {
        name: "Просмотреть",
    }).click();

    await expect(page.locator(".aod-documents").getByRole("alert"))
        .toBeVisible();

    await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("не открывает содержимое, не являющееся PDF", async ({ page }) => {
    await setup(page, { invalidPdf: true });

    await card(page, 401).getByRole("button", {
        name: "Просмотреть",
    }).click();

    await expect(page.locator(".aod-documents").getByRole("alert"))
        .toBeVisible();

    await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("не скачивает неполный ZIP при ошибке PDF", async ({ page }) => {
    await setup(page, { fileStatus: 409 });

    const downloads = [];

    page.on("download", item => downloads.push(item));

    await page.getByRole("button", {
        name: "Скачать все доступные PDF (ZIP)",
    }).click();

    await expect(page.locator(".aod-documents").getByRole("alert"))
        .toBeVisible();

    expect(downloads).toHaveLength(0);
});

test("архив помещается на мобильном экране", async ({ page }) => {
    await page.setViewportSize({
        width: 390,
        height: 844,
    });

    await setup(page);

    await expect(cards(page)).toHaveCount(8);

    const dimensions = await page.evaluate(() => ({
        width: document.documentElement.scrollWidth,
        viewport: window.innerWidth,
    }));

    expect(dimensions.width)
        .toBeLessThanOrEqual(dimensions.viewport + 1);
});
