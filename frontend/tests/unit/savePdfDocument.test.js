import { Capacitor } from "@capacitor/core";
import {
    Filesystem,
    Directory,
} from "@capacitor/filesystem";
import { Share } from "@capacitor/share";

import {
    savePdfDocument,
} from "../../src/utils/savePdfDocument";

jest.mock("@capacitor/core", () => ({
    Capacitor: {
        isNativePlatform: jest.fn(),
    },
}));

jest.mock("@capacitor/filesystem", () => ({
    Directory: {
        Cache: "CACHE",
    },
    Filesystem: {
        writeFile: jest.fn(),
        readdir: jest.fn(),
        rmdir: jest.fn(),
    },
}));

jest.mock("@capacitor/share", () => ({
    Share: {
        canShare: jest.fn(),
        share: jest.fn(),
    },
}));

jest.mock(
    "../../src/utils/axiosInstance",
    () => ({})
);

function createPdf() {
    return new Blob(
        ["%PDF-1.7\nTest document"],
        { type: "application/pdf" }
    );
}

beforeEach(() => {
    jest.resetAllMocks();

    Capacitor.isNativePlatform.mockReturnValue(true);

    Filesystem.readdir.mockResolvedValue({
        files: [],
    });

    Filesystem.writeFile.mockResolvedValue({
        uri: "file:///cache/document.pdf",
    });

    Share.canShare.mockResolvedValue({
        value: true,
    });

    Share.share.mockResolvedValue({
        activityType: "",
    });
});

afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
});

test("Сохраняет PDF в приватный кэш приложения", async () => {
    await savePdfDocument(
        createPdf(),
        "contract_15.pdf"
    );

    expect(
        Filesystem.writeFile
    ).toHaveBeenCalledWith(
        expect.objectContaining({
            path: expect.stringMatching(
                /^cargocamp-pdf\/.+\/contract_15\.pdf$/
            ),
            directory: Directory.Cache,
            recursive: true,
            data: expect.any(String),
        })
    );

    const options =
        Filesystem.writeFile.mock.calls[0][0];

    expect(
        atob(options.data)
    ).toBe("%PDF-1.7\nTest document");
});

test("Передаёт сохранённый PDF системному меню", async () => {
    await savePdfDocument(
        createPdf(),
        "act_15.pdf"
    );

    expect(Share.share).toHaveBeenCalledWith(
        expect.objectContaining({
            files: [
                "file:///cache/document.pdf",
            ],
        })
    );
});

test("Не открывает меню при ошибке записи", async () => {
    Filesystem.writeFile.mockRejectedValue(
        new Error("Write failed")
    );

    await expect(
        savePdfDocument(
            createPdf(),
            "contract.pdf"
        )
    ).rejects.toThrow("Write failed");

    expect(
        Share.share
    ).not.toHaveBeenCalled();
});

test("Не сохраняет HTML вместо PDF", async () => {
    await expect(
        savePdfDocument(
            new Blob(["<html>Error</html>"]),
            "contract.pdf"
        )
    ).rejects.toThrow();

    expect(
        Filesystem.writeFile
    ).not.toHaveBeenCalled();
});

test("Обрабатывает недоступность системного меню", async () => {
    Share.canShare.mockResolvedValue({
        value: false,
    });

    await expect(
        savePdfDocument(
            createPdf(),
            "contract.pdf"
        )
    ).rejects.toThrow("недоступно");

    expect(
        Filesystem.writeFile
    ).not.toHaveBeenCalled();
});

test("Нормализует небезопасное имя файла", async () => {
    await savePdfDocument(
        createPdf(),
        "../../contract"
    );

    const options =
        Filesystem.writeFile.mock.calls[0][0];

    expect(options.path).not.toContain("../");
    expect(options.path).toMatch(/\.pdf$/);
});

test("Очищает устаревшие временные документы", async () => {
    const oldFolder =
        `${Date.now() - 48 * 60 * 60 * 1000}-abc`;

    const currentFolder =
        `${Date.now()}-xyz`;

    Filesystem.readdir.mockResolvedValue({
        files: [
            {
                name: oldFolder,
                type: "directory",
            },
            {
                name: currentFolder,
                type: "directory",
            },
        ],
    });

    await savePdfDocument(
        createPdf(),
        "contract.pdf"
    );

    expect(
        Filesystem.rmdir
    ).toHaveBeenCalledTimes(1);

    expect(
        Filesystem.rmdir
    ).toHaveBeenCalledWith({
        path: `cargocamp-pdf/${oldFolder}`,
        directory: Directory.Cache,
        recursive: true,
    });
});

test("В браузере скачивает PDF без нативных плагинов", async () => {
    Capacitor.isNativePlatform.mockReturnValue(false);

    const previousCreate = URL.createObjectURL;
    const previousRevoke = URL.revokeObjectURL;

    URL.createObjectURL = jest.fn(
        () => "blob:test-pdf"
    );

    URL.revokeObjectURL = jest.fn();

    const click = jest.spyOn(
        HTMLAnchorElement.prototype,
        "click"
    ).mockImplementation(() => {});

    try {
        await savePdfDocument(
            createPdf(),
            "contract.pdf"
        );

        expect(click).toHaveBeenCalledTimes(1);

        expect(
            Filesystem.writeFile
        ).not.toHaveBeenCalled();

        expect(
            Share.share
        ).not.toHaveBeenCalled();

        expect(
            document.querySelector(
                'a[download="contract.pdf"]'
            )
        ).toBeNull();
    } finally {
        URL.createObjectURL = previousCreate;
        URL.revokeObjectURL = previousRevoke;
    }
});
