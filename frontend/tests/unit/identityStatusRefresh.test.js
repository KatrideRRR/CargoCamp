import {
    subscribeToIdentityStatusChanges,
} from "../../src/utils/identityStatusRefresh";

function setup() {
    const listeners = new Map();

    const socket = {
        on: jest.fn((event, callback) => {
            listeners.set(event, callback);
        }),

        off: jest.fn((event, callback) => {
            if (listeners.get(event) === callback) {
                listeners.delete(event);
            }
        }),
    };

    const windowTarget = new EventTarget();
    const documentTarget = new EventTarget();

    documentTarget.visibilityState = "visible";

    const onRefresh = jest.fn();

    const unsubscribe =
        subscribeToIdentityStatusChanges({
            socket,
            onRefresh,
            windowTarget,
            documentTarget,
        });

    return {
        socket,
        listeners,
        windowTarget,
        documentTarget,
        onRefresh,
        unsubscribe,
    };
}

test("Обновляет статус после решения администратора", () => {
    const context = setup();

    context.listeners.get("identityStatusChanged")();

    expect(context.onRefresh).toHaveBeenCalledTimes(1);

    context.unsubscribe();
});

test("Обновляет статус при восстановлении соединения", () => {
    const context = setup();

    context.listeners.get("connect")();

    expect(context.onRefresh).toHaveBeenCalledTimes(1);

    context.unsubscribe();
});

test("Обновляет статус при возвращении в приложение", () => {
    const context = setup();

    context.windowTarget.dispatchEvent(
        new Event("focus")
    );

    expect(context.onRefresh).toHaveBeenCalledTimes(1);

    context.unsubscribe();
});

test("Обновляет статус при ручном обновлении", () => {
    const context = setup();

    context.windowTarget.dispatchEvent(
        new Event("appPullToRefresh")
    );

    expect(context.onRefresh).toHaveBeenCalledTimes(1);

    context.unsubscribe();
});

test("Обновляет статус только при видимой странице", () => {
    const context = setup();

    context.documentTarget.visibilityState = "hidden";

    context.documentTarget.dispatchEvent(
        new Event("visibilitychange")
    );

    expect(context.onRefresh).not.toHaveBeenCalled();

    context.documentTarget.visibilityState = "visible";

    context.documentTarget.dispatchEvent(
        new Event("visibilitychange")
    );

    expect(context.onRefresh).toHaveBeenCalledTimes(1);

    context.unsubscribe();
});

test("Удаляет все обработчики при закрытии компонента", () => {
    const context = setup();

    context.unsubscribe();

    expect(context.listeners.size).toBe(0);

    context.windowTarget.dispatchEvent(
        new Event("focus")
    );

    context.windowTarget.dispatchEvent(
        new Event("appPullToRefresh")
    );

    context.documentTarget.dispatchEvent(
        new Event("visibilitychange")
    );

    expect(context.onRefresh).not.toHaveBeenCalled();
});
