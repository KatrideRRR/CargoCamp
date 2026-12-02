export function getChatUserName(user) {
    if (
        typeof user?.username !== "string" ||
        !user.username.trim()
    ) {
        return "Собеседник";
    }

    return user.username.trim();
}

export function getChatAvatarUrl(user, apiUrl) {
    if (
        typeof user?.avatar !== "string" ||
        !user.avatar.trim()
    ) {
        return null;
    }

    const avatar = user.avatar.trim();

    if (/^https?:\/\//i.test(avatar)) {
        return avatar;
    }

    if (
        !avatar.startsWith("/") ||
        avatar.startsWith("//")
    ) {
        return null;
    }

    return `${String(apiUrl || "").replace(/\/$/, "")}${avatar}`;
}

export function getChatUserInitial(user) {
    const username = getChatUserName(user);

    return Array.from(username)[0]
        ?.toUpperCase() || "U";
}

export function getChatMessageContent(message) {
    if (typeof message?.content === "string") {
        return message.content;
    }

    return "Сообщение недоступно";
}

export function filterChatMessages(messages) {
    if (!Array.isArray(messages)) {
        return [];
    }

    return messages.filter(message => {
        if (
            !message ||
            typeof message !== "object" ||
            Array.isArray(message)
        ) {
            return false;
        }

        const id = Number(message.id);

        return (
            Number.isSafeInteger(id) &&
            id > 0
        );
    });
}
