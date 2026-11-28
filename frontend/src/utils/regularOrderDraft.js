const PREFIX =
    "cargocamp:regular-order-draft:v1:";

const MAX_AGE =
    7 * 24 * 60 * 60 * 1000;

function getKey(userId) {
    if (
        !Number.isSafeInteger(Number(userId)) ||
        Number(userId) <= 0
    ) {
        return null;
    }

    return PREFIX + Number(userId);
}

export function readRegularOrderDraft(userId) {
    const key = getKey(userId);

    if (!key) {
        return null;
    }

    try {
        const raw =
            localStorage.getItem(key);

        if (!raw) {
            return null;
        }

        const draft = JSON.parse(raw);

        const savedAt =
            Number(draft?.savedAt);

        if (
            draft?.version !== 1 ||
            Number(draft?.userId) !== Number(userId) ||
            !Number.isFinite(savedAt) ||
            savedAt > Date.now() ||
            Date.now() - savedAt > MAX_AGE
        ) {
            localStorage.removeItem(key);

            return null;
        }

        return draft.data || null;

    } catch {
        return null;
    }
}

export function saveRegularOrderDraft(
    userId,
    data
) {
    const key = getKey(userId);

    if (!key || !data) {
        return false;
    }

    try {
        localStorage.setItem(
            key,
            JSON.stringify({
                version: 1,

                userId:
                    Number(userId),

                savedAt:
                    Date.now(),

                data,
            })
        );

        return true;

    } catch {
        return false;
    }
}

export function clearRegularOrderDraft(userId) {
    const key = getKey(userId);

    if (!key) {
        return;
    }

    try {
        localStorage.removeItem(key);
    } catch {
        // Хранилище может быть недоступно.
    }
}