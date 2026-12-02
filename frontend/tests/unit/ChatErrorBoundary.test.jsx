import React from "react";

import {
    render,
    screen,
    fireEvent,
} from "@testing-library/react";

import ChatErrorBoundary
    from "../../src/components/ChatErrorBoundary";

let shouldFail;

function TestChat() {
    if (shouldFail) {
        throw new Error("Test chat failure");
    }

    return <div>Переписка открыта</div>;
}

beforeEach(() => {
    shouldFail = false;

    jest.spyOn(
        console,
        "error"
    ).mockImplementation(() => {});
});

afterEach(() => {
    jest.restoreAllMocks();
});

test("Отображает работающий чат", () => {
    render(
        <ChatErrorBoundary>
            <TestChat />
        </ChatErrorBoundary>
    );

    expect(
        screen.getByText("Переписка открыта")
    ).toBeInTheDocument();
});

test("Перехватывает ошибку отрисовки чата", () => {
    shouldFail = true;

    render(
        <ChatErrorBoundary>
            <TestChat />
        </ChatErrorBoundary>
    );

    expect(
        screen.getByRole("alert")
    ).toHaveTextContent(
        "Не удалось открыть чат"
    );
});

test("Восстанавливает чат после устранения ошибки", () => {
    shouldFail = true;

    render(
        <ChatErrorBoundary>
            <TestChat />
        </ChatErrorBoundary>
    );

    shouldFail = false;

    fireEvent.click(
        screen.getByRole("button", {
            name: "Повторить",
        })
    );

    expect(
        screen.getByText("Переписка открыта")
    ).toBeInTheDocument();
});

test("Позволяет вернуться назад при ошибке", () => {
    shouldFail = true;

    const onBack = jest.fn();

    render(
        <ChatErrorBoundary onBack={onBack}>
            <TestChat />
        </ChatErrorBoundary>
    );

    fireEvent.click(
        screen.getByRole("button", {
            name: "Вернуться назад",
        })
    );

    expect(onBack).toHaveBeenCalledTimes(1);
});
