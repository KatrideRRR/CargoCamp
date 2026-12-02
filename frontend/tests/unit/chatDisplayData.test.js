import {
    getChatUserName,
    getChatAvatarUrl,
    getChatUserInitial,
    getChatMessageContent,
    filterChatMessages,
} from "../../src/utils/chatDisplayData";

test("Отображает корректное имя собеседника", () => {
    expect(
        getChatUserName({
            username: "Александр",
        })
    ).toBe("Александр");
});

test.each([
    null,
    undefined,
    {},
    { username: null },
    { username: 123 },
    { username: {} },
    { username: "   " },
])("Обрабатывает некорректное имя: %p", user => {
    expect(
        getChatUserName(user)
    ).toBe("Собеседник");
});

test("Отображает первую букву имени", () => {
    expect(
        getChatUserInitial({
            username: "александр",
        })
    ).toBe("А");
});

test("Обрабатывает отсутствующее имя", () => {
    expect(
        getChatUserInitial(null)
    ).toBe("С");
});

test("Поддерживает абсолютный адрес аватара", () => {
    expect(
        getChatAvatarUrl({
            avatar: "https://example.com/avatar.jpg",
        })
    ).toBe("https://example.com/avatar.jpg");
});

test("Поддерживает относительный адрес аватара", () => {
    expect(
        getChatAvatarUrl(
            { avatar: "/uploads/avatar.jpg" },
            "https://api.example.com"
        )
    ).toBe(
        "https://api.example.com/uploads/avatar.jpg"
    );
});

test.each([
    null,
    123,
    {},
    [],
    "",
    "javascript:alert(1)",
    "//example.com/avatar.jpg",
])("Отклоняет некорректный аватар: %p", avatar => {
    expect(
        getChatAvatarUrl({ avatar })
    ).toBeNull();
});

test("Сохраняет текст сообщения", () => {
    expect(
        getChatMessageContent({
            content: "Здравствуйте!",
        })
    ).toBe("Здравствуйте!");
});

test("Некорректный объект сообщения не вызывает падение", () => {
    expect(
        getChatMessageContent({
            content: { text: "Invalid" },
        })
    ).toBe("Сообщение недоступно");
});

test("Фильтрует повреждённые записи истории", () => {
    const valid = {
        id: 1,
        content: "Сообщение",
    };

    expect(
        filterChatMessages([
            null,
            undefined,
            {},
            "invalid",
            { id: -1 },
            { id: "invalid" },
            valid,
        ])
    ).toEqual([valid]);
});

test("Обрабатывает историю неправильного формата", () => {
    expect(
        filterChatMessages(null)
    ).toEqual([]);

    expect(
        filterChatMessages({})
    ).toEqual([]);
});

test("Не изменяет корректные записи истории", () => {
    const messages = [
        {
            id: 1,
            content: "Первое",
        },
        {
            id: "2",
            content: "Второе",
            readAt: "2026-12-02T10:00:00Z",
        },
    ];

    expect(
        filterChatMessages(messages)
    ).toEqual(messages);
});
