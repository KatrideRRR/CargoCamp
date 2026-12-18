import { Capacitor } from "@capacitor/core";
import React, { useState } from "react";

import {
    render,
    screen,
    fireEvent,
    waitFor,
} from "@testing-library/react";

import "@testing-library/jest-dom";

import Modal from "react-modal";

import {
    BottomSheet,
    Button,
    ConfirmSheet,
} from "../../src/components/ui";

let appRoot;

beforeEach(() => {
    appRoot = document.createElement("div");
    document.body.appendChild(appRoot);

    Modal.setAppElement(appRoot);
});

afterEach(() => {
    appRoot?.remove();
});

const renderInApp = (element) => {
    return render(element, {
        container: appRoot,
    });
};

describe("CargoCamp UI — BottomSheet", () => {
    test("не отображает закрытую шторку", () => {
        renderInApp(
            <BottomSheet
                open={false}
                title="Настройки"
            >
                Содержимое шторки
            </BottomSheet>
        );

        expect(
            screen.queryByRole("dialog")
        ).not.toBeInTheDocument();
    });

    test(
        "поддерживает полноразмерный режим",
        () => {
            render(
                <BottomSheet
                    open
                    fullHeight
                    title="Создать заказ"
                    onClose={jest.fn()}
                    footer={
                        <Button>
                            Далее
                        </Button>
                    }
                >
                    Содержимое заказа
                </BottomSheet>
            );

            const dialog = screen.getByRole(
                "dialog",
                {
                    name: "Создать заказ",
                }
            );

            expect(dialog).toHaveClass(
                "cc-sheet-container--full-height"
            );

            expect(
                dialog.querySelector(".cc-sheet")
            ).toHaveClass(
                "cc-sheet--full-height"
            );

            expect(
                screen.getByRole("button", {
                    name: "Далее",
                })
            ).toBeInTheDocument();
        }
    );

    test(
        "обычная шторка не становится полноразмерной",
        () => {
            render(
                <BottomSheet
                    open
                    title="Настройки"
                    onClose={jest.fn()}
                >
                    Настройки пользователя
                </BottomSheet>
            );

            expect(
                screen.getByRole("dialog", {
                    name: "Настройки",
                })
            ).not.toHaveClass(
                "cc-sheet-container--full-height"
            );
        }
    );

    test("отображает заголовок и содержимое", () => {
        renderInApp(
            <BottomSheet
                open
                title="Банковские карты"
                description="Выберите карту"
                onClose={jest.fn()}
            >
                Список карт
            </BottomSheet>
        );

        expect(
            screen.getByRole("dialog", {
                name: "Банковские карты",
            })
        ).toBeInTheDocument();

        expect(
            screen.getByText("Выберите карту")
        ).toBeInTheDocument();

        expect(
            screen.getByText("Список карт")
        ).toBeInTheDocument();
    });

    test("вызывает закрытие по кнопке", () => {
        const onClose = jest.fn();

        renderInApp(
            <BottomSheet
                open
                title="Настройки"
                onClose={onClose}
            >
                Содержимое
            </BottomSheet>
        );

        fireEvent.click(
            screen.getByRole("button", {
                name: "Закрыть",
            })
        );

        expect(onClose).toHaveBeenCalledTimes(1);
    });

    test("не позволяет закрыть занятую шторку", () => {
        const onClose = jest.fn();

        renderInApp(
            <BottomSheet
                open
                title="Оплата"
                busy
                onClose={onClose}
            >
                Обработка платежа
            </BottomSheet>
        );

        expect(
            screen.queryByRole("button", {
                name: "Закрыть",
            })
        ).not.toBeInTheDocument();

        fireEvent.keyDown(
            screen.getByRole("dialog"),
            {
                key: "Escape",
                code: "Escape",
                keyCode: 27,
            }
        );

        expect(onClose).not.toHaveBeenCalled();
    });

    test("закрывает шторку и снимает блокировку body", async () => {
        const Example = () => {
            const [open, setOpen] = useState(true);

            return (
                <BottomSheet
                    open={open}
                    title="Настройки"
                    onClose={() => setOpen(false)}
                >
                    Содержимое
                </BottomSheet>
            );
        };

        renderInApp(<Example />);

        expect(document.body).toHaveClass(
            "cc-sheet-open"
        );

        fireEvent.click(
            screen.getByRole("button", {
                name: "Закрыть",
            })
        );

        await waitFor(() => {
            expect(
                screen.queryByRole("dialog")
            ).not.toBeInTheDocument();

            expect(document.body).not.toHaveClass(
                "cc-sheet-open"
            );
        });
    });
});

describe("CargoCamp UI — Button", () => {
    test("кнопка вызывает обработчик нажатия", () => {
        const onClick = jest.fn();

        renderInApp(
            <Button onClick={onClick}>
                Сохранить
            </Button>
        );

        fireEvent.click(
            screen.getByRole("button", {
                name: "Сохранить",
            })
        );

        expect(onClick).toHaveBeenCalledTimes(1);
    });

    test("блокирует повторное нажатие при загрузке", () => {
        const onClick = jest.fn();

        renderInApp(
            <Button
                loading
                onClick={onClick}
            >
                Оплатить
            </Button>
        );

        const button = screen.getByRole(
            "button",
            {
                name: "Оплатить",
            }
        );

        expect(button).toBeDisabled();

        expect(button).toHaveAttribute(
            "aria-busy",
            "true"
        );

        fireEvent.click(button);

        expect(onClick).not.toHaveBeenCalled();
    });
});

describe("CargoCamp UI — ConfirmSheet", () => {
    test("передаёт подтверждение и отмену", () => {
        const onConfirm = jest.fn();
        const onClose = jest.fn();

        renderInApp(
            <ConfirmSheet
                open
                title="Отменить заказ?"
                confirmText="Да, отменить"
                cancelText="Оставить заказ"
                destructive
                onConfirm={onConfirm}
                onClose={onClose}
            />
        );

        fireEvent.click(
            screen.getByRole("button", {
                name: "Да, отменить",
            })
        );

        expect(onConfirm).toHaveBeenCalledTimes(1);

        fireEvent.click(
            screen.getByRole("button", {
                name: "Оставить заказ",
            })
        );

        expect(onClose).toHaveBeenCalledTimes(1);
    });

    test("блокирует действия при выполнении операции", () => {
        const onConfirm = jest.fn();
        const onClose = jest.fn();

        renderInApp(
            <ConfirmSheet
                open
                title="Оплата"
                confirmText="Оплатить"
                cancelText="Отмена"
                loading
                onConfirm={onConfirm}
                onClose={onClose}
            />
        );

        const confirmButton = screen.getByRole(
            "button",
            {
                name: "Оплатить",
            }
        );

        const cancelButton = screen.getByRole(
            "button",
            {
                name: "Отмена",
            }
        );

        expect(confirmButton).toBeDisabled();
        expect(cancelButton).toBeDisabled();

        fireEvent.click(confirmButton);
        fireEvent.click(cancelButton);

        expect(onConfirm).not.toHaveBeenCalled();
        expect(onClose).not.toHaveBeenCalled();
    });

    test("отображает ошибку операции", () => {
        renderInApp(
            <ConfirmSheet
                open
                title="Оплата"
                error="Не удалось выполнить платёж"
                onConfirm={jest.fn()}
                onClose={jest.fn()}
            />
        );

        expect(
            screen.getByRole("alert")
        ).toHaveTextContent(
            "Не удалось выполнить платёж"
        );
    });
});

describe("Mobile web keyboard isolation", () => {
    let viewport;
    let originalViewport;
    let originalMatchMedia;
    let originalInnerHeight;

    beforeEach(() => {
        originalViewport = Object.getOwnPropertyDescriptor(
            window, "visualViewport"
        );
        originalMatchMedia = Object.getOwnPropertyDescriptor(
            window, "matchMedia"
        );
        originalInnerHeight = Object.getOwnPropertyDescriptor(
            window, "innerHeight"
        );

        viewport = new EventTarget();

        Object.assign(viewport, {
            height: 844,
            offsetTop: 0,
            scale: 1,
        });

        Object.defineProperty(window, "visualViewport", {
            configurable: true,
            value: viewport,
        });

        Object.defineProperty(window, "innerHeight", {
            configurable: true,
            value: 844,
        });

        Object.defineProperty(window, "matchMedia", {
            configurable: true,
            value: jest.fn(query => ({
                matches: query.includes("pointer: coarse"),
                media: query,
                addListener: jest.fn(),
                removeListener: jest.fn(),
                addEventListener: jest.fn(),
                removeEventListener: jest.fn(),
                dispatchEvent: jest.fn(),
            })),
        });
    });

    afterEach(() => {
        jest.restoreAllMocks();

        for (const [key, descriptor] of [
            ["visualViewport", originalViewport],
            ["matchMedia", originalMatchMedia],
            ["innerHeight", originalInnerHeight],
        ]) {
            if (descriptor) {
                Object.defineProperty(window, key, descriptor);
            } else {
                delete window[key];
            }
        }
    });

    async function openSheet({
        platform = "web",
        wizard = true,
        mobile = true,
    } = {}) {
        jest.spyOn(Capacitor, "getPlatform")
            .mockReturnValue(platform);

        jest.spyOn(Capacitor, "isNativePlatform")
            .mockReturnValue(platform !== "web");

        if (!mobile) {
            window.matchMedia.mockImplementation(query => ({
                matches: false,
                media: query,
                addListener: jest.fn(),
                removeListener: jest.fn(),
                addEventListener: jest.fn(),
                removeEventListener: jest.fn(),
            }));
        }

        renderInApp(
            <BottomSheet
                open
                fullHeight
                nativeKeyboardLayout
                className={wizard ? "cc-order-wizard" : ""}
                title="Создать заказ"
                onClose={jest.fn()}
                footer={<Button>Продолжить</Button>}
            >
                <input aria-label="Адрес доставки" />
            </BottomSheet>
        );

        const dialog = screen.getByRole("dialog");
        const panel = dialog.querySelector(".cc-sheet");
        const input = screen.getByRole("textbox");

        await waitFor(() => {
            expect(dialog).toHaveClass(
                "cc-sheet-container--after-open"
            );
        });

        return { panel, input };
    }

    async function resizeViewport(height) {
        viewport.height = height;

        await import("@testing-library/react").then(({ act }) =>
            act(async () => {
                viewport.dispatchEvent(new Event("resize"));
            })
        );
    }

    test("mobile web activates and restores keyboard layout", async () => {
        const { panel, input } = await openSheet();

        expect(panel).not.toHaveClass("cc-web-keyboard-open");

        input.focus();
        await resizeViewport(390);

        await waitFor(() => {
            expect(panel).toHaveClass("cc-web-keyboard-open");
        });

        await resizeViewport(844);

        await waitFor(() => {
            expect(panel).not.toHaveClass("cc-web-keyboard-open");
        });
    });

    for (const platform of ["ios", "android"]) {
        test(`native ${platform} keeps existing layout`, async () => {
            const { panel, input } = await openSheet({ platform });

            input.focus();
            await resizeViewport(390);

            expect(panel).not.toHaveClass("cc-web-keyboard-open");
        });
    }

    test("desktop browser keeps existing layout", async () => {
        const { panel, input } = await openSheet({
            mobile: false,
        });

        input.focus();
        await resizeViewport(390);

        expect(panel).not.toHaveClass("cc-web-keyboard-open");
    });

    test("other sheets keep existing layout", async () => {
        const { panel, input } = await openSheet({
            wizard: false,
        });

        input.focus();
        await resizeViewport(390);

        expect(panel).not.toHaveClass("cc-web-keyboard-open");
    });

    test("viewport shrink without input focus is ignored", async () => {
        const { panel } = await openSheet();

        await resizeViewport(390);

        expect(panel).not.toHaveClass("cc-web-keyboard-open");
    });

    test("small viewport changes are not treated as keyboard", async () => {
        const { panel, input } = await openSheet();

        input.focus();
        await resizeViewport(800);

        expect(panel).not.toHaveClass("cc-web-keyboard-open");
    });

    test("pinch zoom is not treated as keyboard", async () => {
        const { panel, input } = await openSheet();

        input.focus();
        viewport.scale = 1.5;

        await resizeViewport(390);

        expect(panel).not.toHaveClass("cc-web-keyboard-open");
    });
});
