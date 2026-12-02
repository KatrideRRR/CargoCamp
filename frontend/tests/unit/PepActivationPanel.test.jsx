import React from "react";

import {
    render,
    screen,
    fireEvent,
    waitFor,
} from "@testing-library/react";

import axiosInstance
    from "../../src/utils/axiosInstance";

import {
    fetchPdfDocument,
} from "../../src/utils/pdfDocuments";

import PepActivationPanel
    from "../../src/components/PepActivationPanel";

jest.mock(
    "../../src/utils/axiosInstance",
    () => ({
        __esModule: true,
        default: {
            get: jest.fn(),
            post: jest.fn(),
        },
    })
);

jest.mock(
    "../../src/utils/pdfDocuments",
    () => ({
        fetchPdfDocument: jest.fn(),
    })
);

jest.mock(
    "../../src/utils/savePdfDocument",
    () => ({
        savePdfDocument: jest.fn(),
    })
);

jest.mock(
    "../../src/components/PdfDocumentViewer",
    () => ({
        __esModule: true,
        default: function MockViewer({
            onReady,
            onError,
        }) {
            return (
                <div>
                    <button
                        type="button"
                        onClick={onReady}
                    >
                        PDF ready
                    </button>

                    <button
                        type="button"
                        onClick={onError}
                    >
                        PDF error
                    </button>
                </div>
            );
        },
    })
);

beforeEach(() => {
    jest.resetAllMocks();

    axiosInstance.post.mockResolvedValue({
        data: {
            success: true,
            contractId: 15,
            documentHash: "a".repeat(64),
        },
    });

    axiosInstance.get.mockResolvedValue({
        data: {
            success: true,
        },
    });

    fetchPdfDocument.mockResolvedValue(
        new Blob(
            ["%PDF-1.7\nTest"],
            { type: "application/pdf" }
        )
    );
});

async function prepare() {
    render(
        <PepActivationPanel
            maskedPhone="+7 *** *** 1234"
            onActivated={jest.fn()}
        />
    );

    fireEvent.click(
        screen.getByRole("button", {
            name: "Активировать электронную подпись",
        })
    );

    const open = await screen.findByRole(
        "button",
        {
            name: "Открыть заявление PDF",
        }
    );

    await waitFor(() => {
        expect(open).toBeEnabled();
    });

    fireEvent.click(open);
}

test("Не разрешает подтверждение до отображения PDF", async () => {
    await prepare();

    const reviewed = await screen.findByRole(
        "button",
        {
            name: "Я ознакомился с заявлением",
        }
    );

    expect(reviewed).toBeDisabled();

    expect(
        screen.getByRole("checkbox")
    ).toBeDisabled();

    expect(
        screen.getByRole("button", {
            name: "Получить SMS-код",
        })
    ).toBeDisabled();
});

test("Разрешает ознакомление после успешного отображения", async () => {
    await prepare();

    fireEvent.click(
        await screen.findByText("PDF ready")
    );

    const reviewed = screen.getByRole(
        "button",
        {
            name: "Я ознакомился с заявлением",
        }
    );

    expect(reviewed).toBeEnabled();

    fireEvent.click(reviewed);

    const checkbox =
        screen.getByRole("checkbox");

    expect(checkbox).toBeEnabled();

    fireEvent.click(checkbox);

    expect(
        screen.getByRole("button", {
            name: "Получить SMS-код",
        })
    ).toBeEnabled();
});

test("Ошибка отображения блокирует подтверждение", async () => {
    await prepare();

    fireEvent.click(
        await screen.findByText("PDF ready")
    );

    fireEvent.click(
        screen.getByText("PDF error")
    );

    expect(
        screen.getByRole("button", {
            name: "Я ознакомился с заявлением",
        })
    ).toBeDisabled();

    expect(
        screen.getByRole("checkbox")
    ).toBeDisabled();
});

test("Ошибка загрузки не позволяет активировать ПЭП", async () => {
    fetchPdfDocument.mockRejectedValue(
        new Error("PDF load failed")
    );

    await prepare();

    expect(
        await screen.findByRole("alert")
    ).toHaveTextContent(
        "Не удалось загрузить заявление"
    );

    expect(
        screen.getByRole("checkbox")
    ).toBeDisabled();

    expect(
        screen.queryByText("PDF ready")
    ).not.toBeInTheDocument();
});

test("Повторное открытие требует нового ознакомления", async () => {
    await prepare();

    fireEvent.click(
        await screen.findByText("PDF ready")
    );

    fireEvent.click(
        screen.getByRole("button", {
            name: "Я ознакомился с заявлением",
        })
    );

    fireEvent.click(
        screen.getByRole("checkbox")
    );

    fireEvent.click(
        screen.getByRole("button", {
            name: "Открыть заявление PDF",
        })
    );

    await screen.findByText("PDF ready");

    expect(
        screen.getByRole("checkbox")
    ).toBeDisabled();

    expect(
        screen.getByRole("checkbox")
    ).not.toBeChecked();
});
