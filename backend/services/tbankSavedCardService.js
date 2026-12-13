"use strict";

const { QueryTypes } = require("sequelize");
const { sequelize, User } = require("../models");

const {
    encryptPaymentToken,
    decryptPaymentToken,
    fingerprintPaymentToken,
} = require("./paymentTokenCrypto");

function fail(message, httpStatus = 409) {
    return Object.assign(
        new Error(message),
        { httpStatus }
    );
}

function normalizeCardMask(value) {
    const source = String(value || "").trim();

    if (
        !/^\d{4}$/.test(source) &&
        !/[*•xX]\s*\d{4}$/.test(source) &&
        !/^\d{12,19}$/.test(source)
    ) {
        return null;
    }

    return `•••• ${source.slice(-4)}`;
}

function tokenContext(userId) {
    return {
        userId: Number(userId),
        methodType: "card",
    };
}

function normalizeCredentials({
    cardId,
    rebillId,
    cardMask,
}) {
    const id = String(cardId || "").trim();
    const token = String(rebillId || "").trim();

    if (
        !id ||
        !token ||
        id.length > 128 ||
        token.length > 128
    ) {
        throw fail("Некорректные данные карты");
    }

    return {
        cardId: id,
        rebillId: token,
        cardMask: normalizeCardMask(cardMask),
    };
}

function assertCardStorageReady(userId) {
    fingerprintPaymentToken(
        "card-storage-readiness",
        tokenContext(userId)
    );
}

function hasLegacyCard(user) {
    return Boolean(
        user?.tbankCardId &&
        user?.tbankRebillId
    );
}

async function withLockedUser(userId, work) {
    return sequelize.transaction(async transaction => {
        const user = await User.findByPk(userId, {
            transaction,
            lock: transaction.LOCK.UPDATE,
        });

        if (!user) {
            throw fail("Пользователь не найден", 404);
        }

        return work(user, transaction);
    });
}

async function readCards(userId, transaction) {
    return sequelize.query(
        `
        SELECT *
        FROM user_payment_methods
        WHERE user_id = :userId
          AND provider = 'tbank'
          AND method_type = 'card'
        ORDER BY id ASC
        FOR UPDATE
        `,
        {
            replacements: { userId },
            transaction,
            type: QueryTypes.SELECT,
        }
    );
}

async function insertCard({
    userId,
    credentials,
    consentVersion,
    consentAt,
    transaction,
}) {
    const card = normalizeCredentials(credentials);
    const context = tokenContext(userId);

    await sequelize.query(
        `
        INSERT INTO user_payment_methods (
            user_id,
            provider,
            method_type,
            card_mask,
            provider_card_id,
            provider_rebill_id_encrypted,
            token_fingerprint,
            status,
            consent_version,
            consent_at
        )
        VALUES (
            :userId,
            'tbank',
            'card',
            :cardMask,
            :cardId,
            :encrypted,
            :fingerprint,
            'active',
            :consentVersion,
            :consentAt
        )
        `,
        {
            replacements: {
                userId,
                cardMask: card.cardMask,
                cardId: card.cardId,
                encrypted: encryptPaymentToken(
                    card.rebillId,
                    context
                ),
                fingerprint: fingerprintPaymentToken(
                    card.cardId,
                    context
                ),
                consentVersion,
                consentAt,
            },
            transaction,
        }
    );
}

// Перенос ранее привязанной карты без
// повторной привязки и изменения автосписания.
async function importLegacyCard(user, transaction) {
    if (!hasLegacyCard(user)) {
        return false;
    }

    const rows = await readCards(
        user.id,
        transaction
    );

    const existing = rows.find(row =>
        String(row.provider_card_id) ===
        String(user.tbankCardId)
    );

    if (existing) {
        return false;
    }

    await insertCard({
        userId: user.id,
        credentials: {
            cardId: user.tbankCardId,
            rebillId: user.tbankRebillId,
            cardMask: user.tbankCardMask,
        },
        consentVersion: "legacy-import",
        consentAt:
            user.tbankCardBoundAt || new Date(),
        transaction,
    });

    return true;
}

function publicCard(row, user) {
    return {
        id: String(row.id),
        mask: normalizeCardMask(row.card_mask),
        ...(row.status === "removing"
            ? { removalPending: true }
            : {}),
        selected:
            row.status === "active" &&
            user.autoCommissionProvider === "tbank" &&
            String(user.tbankCardId) ===
                String(row.provider_card_id),
    };
}

function getActiveCards(rows) {
    return rows.filter(row =>
        row.status === "active" &&
        !row.revoked_at &&
        row.provider_card_id &&
        row.provider_rebill_id_encrypted
    );
}

function getVisibleCards(rows) {
    const active = new Set(getActiveCards(rows));

    return rows.filter(row =>
        active.has(row) ||
        row.status === "removing"
    );
}

async function listSavedCards(userId) {
    await refreshMissingCardMasks(userId);

    return withLockedUser(
        userId,
        async (user, transaction) => {
            await importLegacyCard(
                user,
                transaction
            );

            const rows = await readCards(
                user.id,
                transaction
            );

            return getVisibleCards(rows).map(
                row => publicCard(row, user)
            );
        }
    );
}

async function selectAutoPaymentCard({
    userId,
    paymentMethodId,
}) {
    return withLockedUser(
        userId,
        async (user, transaction) => {
            if (
                user.accountDeletionState === "deleting" ||
                user.accountDeletionState === "deleted"
            ) {
                throw fail(
                    "Изменение платёжного средства недоступно"
                );
            }

            await importLegacyCard(
                user,
                transaction
            );

            const rows = await readCards(
                user.id,
                transaction
            );

            const cards = getActiveCards(rows);

            if (
                paymentMethodId === undefined &&
                cards.length > 1
            ) {
                throw fail(
                    "Обновите приложение для выбора карты"
                );
            }

            if (paymentMethodId === null) {
                await user.update(
                    {
                        autoCommissionProvider: "none",
                    },
                    { transaction }
                );
            } else {
                const id = paymentMethodId === undefined
                    ? String(
                        cards.find(row =>
                            String(row.provider_card_id) ===
                            String(user.tbankCardId)
                        )?.id || ""
                    )
                    : String(paymentMethodId);

                if (!/^[1-9]\d{0,19}$/.test(id)) {
                    throw fail(
                        "Некорректная карта",
                        400
                    );
                }

                const card = cards.find(
                    row => String(row.id) === id
                );

                if (!card) {
                    throw fail(
                        "Сохранённая карта недоступна",
                        404
                    );
                }

                const rebillId = decryptPaymentToken(
                    card.provider_rebill_id_encrypted,
                    tokenContext(user.id)
                );

                await user.update(
                    {
                        autoCommissionProvider: "tbank",
                        tbankCardId:
                            card.provider_card_id,
                        tbankRebillId: rebillId,
                        tbankCardMask:
                            normalizeCardMask(
                                card.card_mask
                            ),
                        tbankCardBoundAt:
                            card.consent_at,
                    },
                    { transaction }
                );
            }

            return getVisibleCards(rows).map(
                row => publicCard(row, user)
            );
        }
    );
}


// Сохранение после проверенного подтверждения банка.
// Пользователь уже заблокирован текущей транзакцией.
async function saveConfirmedCard({
    user,
    transaction,
    cardId,
    rebillId,
    cardMask,
    consentAt,
    consentVersion = "card-binding-v1",
}) {
    if (
        user.accountDeletionState === "deleting" ||
        user.accountDeletionState === "deleted"
    ) {
        throw fail(
            "Привязка карты для удаляемого аккаунта недоступна"
        );
    }

    const card = normalizeCredentials({
        cardId,
        rebillId,
        cardMask,
    });

    await importLegacyCard(user, transaction);

    const rows = await readCards(user.id, transaction);

    const existing = rows.find(row =>
        String(row.provider_card_id) === card.cardId
    );

    if (existing?.status === "removing") {
        throw fail(
            "Сначала необходимо завершить удаление карты"
        );
    }

    const mask = card.cardMask ||
        normalizeCardMask(existing?.card_mask);

    const context = tokenContext(user.id);

    if (existing) {
        await sequelize.query(
            `
            UPDATE user_payment_methods
            SET
                card_mask = :mask,
                provider_rebill_id_encrypted = :encrypted,
                status = 'active',
                revoked_at = NULL,
                consent_version = :consentVersion,
                consent_at = :consentAt
            WHERE id = :id
              AND user_id = :userId
              AND provider = 'tbank'
              AND method_type = 'card'
            `,
            {
                replacements: {
                    id: existing.id,
                    userId: user.id,
                    mask,
                    encrypted: encryptPaymentToken(
                        card.rebillId,
                        context
                    ),
                    consentVersion,
                    consentAt: consentAt || new Date(),
                },
                transaction,
            }
        );
    } else {
        await insertCard({
            userId: user.id,
            credentials: {
                ...card,
                cardMask: mask,
            },
            consentVersion,
            consentAt: consentAt || new Date(),
            transaction,
        });
    }

    // Новая карта не заменяет выбранную.
    // Первую карту сохраняем без включения
    // автоматического списания.
    const hasCard = hasLegacyCard(user);
    const sameCard = hasCard &&
        String(user.tbankCardId) === card.cardId;

    if (!hasCard || sameCard) {
        const sameToken = hasCard &&
            String(user.tbankRebillId) === card.rebillId;

        await user.update(
            {
                tbankCardId: card.cardId,
                tbankRebillId: card.rebillId,
                tbankCardMask: mask,
                tbankCardBoundAt: new Date(),

                autoCommissionProvider:
                    sameCard && sameToken
                        ? user.autoCommissionProvider
                        : "none",
            },
            { transaction }
        );
    }

    return mask;
}

// Восстанавливаем отсутствующие маски по CardId
// исключительно из списка карт данного клиента.
async function refreshMissingCardMasks(userId) {
    const missing = await withLockedUser(
        userId,
        async (user, transaction) => {
            await importLegacyCard(user, transaction);

            return getActiveCards(
                await readCards(user.id, transaction)
            ).filter(row =>
                !normalizeCardMask(row.card_mask)
            ).map(row =>
                String(row.provider_card_id)
            );
        }
    );

    if (!missing.length) {
        return;
    }

    const { requestTBank } =
        require("../config/tbankClient");

    let bankCards;

    try {
        bankCards = await requestTBank(
            "GetCardList",
            {
                CustomerKey: `cargocamp_${userId}`,
            }
        );
    } catch {
        // Ошибка банка не удаляет сохранённые карты.
        return;
    }

    if (!Array.isArray(bankCards)) {
        return;
    }

    await withLockedUser(
        userId,
        async (user, transaction) => {
            const rows = getActiveCards(
                await readCards(user.id, transaction)
            );

            for (const row of rows) {
                if (normalizeCardMask(row.card_mask)) {
                    continue;
                }

                const cardId =
                    String(row.provider_card_id);

                const matches = bankCards.filter(card =>
                    String(card.CardId) === cardId &&
                    card.Status === "A"
                );

                if (matches.length !== 1) {
                    continue;
                }

                const card = matches[0];

                const mask = normalizeCardMask(
                    card.Pan || card.PAN
                );

                if (!mask) continue;

                await sequelize.query(
                    `
                    UPDATE user_payment_methods
                    SET card_mask = :mask
                    WHERE id = :id
                      AND user_id = :userId
                      AND status = 'active'
                      AND method_type = 'card'
                    `,
                    {
                        replacements: {
                            id: row.id,
                            userId,
                            mask,
                        },
                        transaction,
                    }
                );

                if (
                    String(user.tbankCardId) === cardId
                ) {
                    await user.update(
                        { tbankCardMask: mask },
                        { transaction }
                    );
                }
            }
        }
    );
}

async function invalidateCardBindings(userId, transaction) {
    await sequelize.query(`
        UPDATE users
        SET tbank_binding_generation =
            tbank_binding_generation + 1
        WHERE id = :userId
    `, {
        replacements: { userId },
        transaction,
    });

    await sequelize.query(`
        UPDATE tbank_card_bind_attempts
        SET confirmed = 1
        WHERE user_id = :userId
          AND confirmed = 0
    `, {
        replacements: { userId },
        transaction,
    });
}

async function removeSavedCard({
    userId,
    paymentMethodId,
}) {
    const { requestTBank } =
        require("../config/tbankClient");

    // Этап 1. Окончательно сохраняем отключение
    // до любого обращения к банку.
    const prepared = await withLockedUser(
        userId,
        async (user, transaction) => {
            await importLegacyCard(user, transaction);

            const rows =
                await readCards(user.id, transaction);

            if (
                paymentMethodId === undefined &&
                getVisibleCards(rows).length > 1
            ) {
                throw fail(
                    "Обновите приложение для удаления карты"
                );
            }

            const card = paymentMethodId === undefined
                ? rows.find(row =>
                    String(row.provider_card_id) ===
                    String(user.tbankCardId)
                )
                : rows.find(row =>
                    String(row.id) ===
                    String(paymentMethodId)
                );

            if (!card) {
                throw fail("Карта не найдена", 404);
            }

            if (card.status === "revoked") {
                return { completed: true };
            }

            if (
                String(user.tbankCardId) ===
                String(card.provider_card_id)
            ) {
                await user.update({
                    autoCommissionProvider: "none",
                }, { transaction });
            }

            await sequelize.query(`
                UPDATE user_payment_methods
                SET status = 'removing'
                WHERE id = :id
                  AND user_id = :userId
                  AND provider = 'tbank'
                  AND method_type = 'card'
            `, {
                replacements: {
                    id: card.id,
                    userId,
                },
                transaction,
            });

            await invalidateCardBindings(
                userId,
                transaction
            );

            return {
                id: card.id,
                cardId: card.provider_card_id,
            };
        }
    );

    if (prepared.completed) {
        return { success: true };
    }

    // Первая транзакция уже завершена.
    // Отключение видно другим процессам.

    return withLockedUser(
        userId,
        async (user, transaction) => {
            const rows =
                await readCards(user.id, transaction);

            const card = rows.find(row =>
                String(row.id) === String(prepared.id) &&
                String(row.provider_card_id) ===
                    String(prepared.cardId)
            );

            if (!card) {
                throw fail("Карта не найдена", 404);
            }

            if (card.status === "revoked") {
                return { success: true };
            }

            if (card.status !== "removing") {
                throw fail(
                    "Состояние карты изменилось"
                );
            }

            const customerKey =
                `cargocamp_${userId}`;

            let removed = false;

            try {
                await requestTBank("RemoveCard", {
                    CustomerKey: customerKey,
                    CardId: card.provider_card_id,
                });

                removed = true;

            } catch {
                try {
                    const bankCards =
                        await requestTBank("GetCardList", {
                            CustomerKey: customerKey,
                        });

                    removed =
                        Array.isArray(bankCards) &&
                        !bankCards.some(item =>
                            String(item.CardId) ===
                            String(card.provider_card_id) &&
                            item.Status === "A"
                        );

                } catch {
                    removed = false;
                }
            }

            if (!removed) {
                return {
                    success: false,
                    error:
                        "Автосписание с карты отключено. " +
                        "Банк пока не подтвердил удаление. " +
                        "Повторите попытку удаления.",
                };
            }

            await invalidateCardBindings(
                userId,
                transaction
            );

            await sequelize.query(`
                UPDATE user_payment_methods
                SET
                    status = 'revoked',
                    provider_rebill_id_encrypted = NULL,
                    revoked_at = CURRENT_TIMESTAMP(3)
                WHERE id = :id
                  AND user_id = :userId
                  AND provider = 'tbank'
                  AND method_type = 'card'
            `, {
                replacements: {
                    id: card.id,
                    userId,
                },
                transaction,
            });

            // Не затрагиваем другую карту,
            // если пользователь успел её выбрать.
            if (
                String(user.tbankCardId) ===
                String(card.provider_card_id)
            ) {
                await user.update({
                    tbankCardId: null,
                    tbankRebillId: null,
                    tbankCardMask: null,
                    tbankCardBoundAt: null,
                    autoCommissionProvider: "none",
                }, { transaction });
            }

            return { success: true };
        }
    );
}

module.exports = {
    normalizeCardMask,
    normalizeCredentials,
    hasLegacyCard,
    withLockedUser,
    readCards,
    insertCard,
    importLegacyCard,
    publicCard,
    getActiveCards,
    listSavedCards,
    selectAutoPaymentCard,
    saveConfirmedCard,
    refreshMissingCardMasks,
    removeSavedCard,
    assertCardStorageReady,
};
