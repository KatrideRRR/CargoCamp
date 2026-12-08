const {
    nextBindingGeneration,
    isCurrentBindingGeneration,
} = require("./tbankBindingGenerationService");

const { QueryTypes } = require("sequelize");
const { sequelize, User } = require("../models");
const { requestTBank } = require("../config/tbankClient");

const {
    normalizeCardMask,
    saveConfirmedCard,
    assertCardStorageReady,
} = require("./tbankSavedCardService");


function customerKey(userId) {
    return `cargocamp_${userId}`;
}

const CARD_BINDING_AGREEMENT_VERSION = "card-binding-v2";

function normalizeBindingConsent(input = {}) {
    const email = typeof input.notificationEmail === "string"
        ? input.notificationEmail.trim()
        : "";

    if (
        input.agreementConfirmed !== true ||
        input.agreementVersion !== CARD_BINDING_AGREEMENT_VERSION
    ) {
        throw Object.assign(
            new Error("Подтвердите актуальное соглашение о списаниях"),
            { httpStatus: 400 }
        );
    }

    if (
        email.length > 254 ||
        !/^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(email)
    ) {
        throw Object.assign(
            new Error("Укажите корректный email для уведомлений"),
            { httpStatus: 400 }
        );
    }

    return {
        notificationEmail: email,
        agreementVersion: CARD_BINDING_AGREEMENT_VERSION,
        agreementAcceptedAt: new Date(),
    };
}

async function getPaymentNotificationEmail(userId) {
    const rows = await sequelize.query(`
        SELECT notification_email
        FROM (
            SELECT
                notification_email,
                agreement_accepted_at AS accepted_at,
                0 AS source_priority

            FROM tbank_card_bind_attempts

            WHERE user_id = :userId
              AND confirmed = 1
              AND binding_source = 'add_card'
              AND card_id IS NOT NULL
              AND card_id <> ''
              AND rebill_id IS NOT NULL
              AND rebill_id <> ''
              AND agreement_version = :version
              AND notification_email IS NOT NULL

            UNION ALL

            SELECT
                notification_email,
                agreement_accepted_at AS accepted_at,
                1 AS source_priority

            FROM payment_notification_preferences

            WHERE user_id = :userId
              AND agreement_version = :version

        ) AS email_choices

        ORDER BY accepted_at DESC, source_priority DESC
        LIMIT 1
    `, {
        replacements: {
            userId,
            version: CARD_BINDING_AGREEMENT_VERSION,
        },
        type: QueryTypes.SELECT,
    });

    return rows[0]?.notification_email || null;
}

async function savePaymentNotificationEmail(userId, input) {
    const consent = normalizeBindingConsent(input);

    const user = await User.findByPk(userId);

    if (!user) {
        throw Object.assign(
            new Error("Пользователь не найден"),
            { httpStatus: 404 }
        );
    }

    await sequelize.query(`
        INSERT INTO payment_notification_preferences (
            user_id,
            notification_email,
            agreement_version,
            agreement_accepted_at
        )
        VALUES (
            :userId,
            :notificationEmail,
            :agreementVersion,
            :agreementAcceptedAt
        )
        ON DUPLICATE KEY UPDATE
            notification_email = VALUES(notification_email),
            agreement_version = VALUES(agreement_version),
            agreement_accepted_at = VALUES(agreement_accepted_at)
    `, {
        replacements: {
            userId: user.id,
            ...consent,
        },
    });

    return {
        success: true,
        notificationEmail: consent.notificationEmail,
    };
}

async function createTBankCardBinding(userId, input) {
    const consent = normalizeBindingConsent(input);

    const user = await User.findByPk(userId);

    if (!user) {
        throw new Error("Пользователь не найден");
    }

    assertCardStorageReady(userId);

    const generation =
        await nextBindingGeneration(userId);

    const payment = await requestTBank("AddCard", {
        CustomerKey: customerKey(user.id),
        CheckType: "3DSHOLD",
    });

    const paymentId = String(payment.PaymentId || "");
    const requestKey = String(payment.RequestKey || "");

    if (
        !paymentId ||
        paymentId.length > 128 ||
        !requestKey ||
        requestKey.length > 128 ||
        !payment.PaymentURL
    ) {
        throw new Error(
            "Т-Банк не вернул данные для привязки карты"
        );
    }

    await sequelize.query(
        `
        INSERT INTO tbank_card_bind_attempts
            (
                payment_id,
                user_id,
                binding_generation,
                request_key,
                agreement_version,
                agreement_accepted_at,
                notification_email
            )
        VALUES
            (
                :paymentId,
                :userId,
                :generation,
                :requestKey,
                :agreementVersion,
                :agreementAcceptedAt,
                :notificationEmail
            )
        `,
        {
            replacements: {
                paymentId,
                userId: user.id,
                generation,
                requestKey,
                ...consent,
            },
        }
    );

    return {
        success: true,
        paymentId,
        confirmationUrl: payment.PaymentURL,
    };
}

async function processTBankCardNotification(
    body,
    { reportOutcome = false } = {}
) {
    if (body.NotificationType !== "LINKCARD") {
        return false;
    }

    const paymentId = String(body.PaymentId || "");
    const status = String(body.Status || "");

    if (!paymentId || paymentId.length > 128) {
        throw new Error("Некорректный PaymentId привязки");
    }

    const owners = await sequelize.query(
        `
        SELECT user_id
        FROM tbank_card_bind_attempts
        WHERE payment_id = :paymentId
          AND binding_source = 'add_card'
        `,
        {
            replacements: { paymentId },
            type: QueryTypes.SELECT,
        }
    );

    if (owners.length !== 1) {
        throw new Error("Запрос привязки карты не найден");
    }

    return sequelize.transaction(async (transaction) => {
        const user = await User.findByPk(
            owners[0].user_id,
            {
                transaction,
                lock: transaction.LOCK.UPDATE,
            }
        );

        if (!user) {
            throw new Error("Пользователь не найден");
        }

        const attempts = await sequelize.query(
            `
            SELECT
                payment_id,
                user_id,
                confirmed,
                created_at,
                agreement_version,
                agreement_accepted_at,
                binding_generation,
                card_id,
                rebill_id
            FROM tbank_card_bind_attempts
            WHERE payment_id = :paymentId
              AND binding_source = 'add_card'
            FOR UPDATE
            `,
            {
                replacements: { paymentId },
                transaction,
                type: QueryTypes.SELECT,
            }
        );

        const attempt = attempts[0];

        if (!attempt) {
            throw new Error(
                "Запрос привязки карты не найден"
            );
        }

        if (String(attempt.user_id) !== String(user.id)) {
            throw new Error("Некорректный владелец привязки");
        }

        if (
            String(body.CustomerKey) !==
            customerKey(user.id)
        ) {
            throw new Error(
                "CustomerKey не соответствует пользователю"
            );
        }

        if (
            !await isCurrentBindingGeneration({
                userId: user.id,
                generation: attempt.binding_generation,
                transaction,
            })
        ) {
            return reportOutcome ? "superseded" : true;
        }

        if (Number(attempt.confirmed) === 1) {
            const matches =
                Boolean(attempt.card_id) &&
                Boolean(attempt.rebill_id) &&
                String(attempt.card_id) ===
                    String(body.CardId || "") &&
                String(attempt.rebill_id) ===
                    String(body.RebillId || "");

            return reportOutcome
                ? (matches ? "reconciled" : "superseded")
                : true;
        }

        if (status === "REJECTED") {
            return true;
        }

        if (
            status !== "COMPLETED" ||
            body.Success !== true
        ) {
            return true;
        }

        const rebillId = String(body.RebillId || "");
        const cardId = String(body.CardId || "");

        if (
            !rebillId ||
            !cardId ||
            rebillId.length > 128 ||
            cardId.length > 128
        ) {
            throw new Error(
                "Т-Банк не предоставил RebillId или CardId"
            );
        }

        const cardMask = await saveConfirmedCard({
            user,
            transaction,
            cardId,
            rebillId,
            cardMask: normalizeCardMask(body.Pan || body.PAN),
            consentAt:
                attempt.agreement_accepted_at ||
                attempt.created_at,

            consentVersion:
                attempt.agreement_version ||
                "card-binding-v1",
        });

        await sequelize.query(
            `
            UPDATE tbank_card_bind_attempts
            SET
                rebill_id = :rebillId,
                card_id = :cardId,
                card_mask = :cardMask,
                confirmed = 1
            WHERE payment_id = :paymentId
            `,
            {
                replacements: {
                    rebillId,
                    cardId,
                    cardMask,
                    paymentId,
                },
                transaction,
            }
        );

        return reportOutcome
            ? "reconciled"
            : true;
    });
}


async function reconcileTBankCardBinding(userId) {
    const attempts = await sequelize.query(
        `
        SELECT
            a.payment_id,
            a.request_key,
            a.binding_generation
        FROM tbank_card_bind_attempts a
        JOIN users u ON u.id = a.user_id
        WHERE a.user_id = :userId
          AND a.confirmed = 0
          AND a.request_key IS NOT NULL
          AND a.binding_generation = u.tbank_binding_generation
        ORDER BY a.created_at DESC
        LIMIT 1
        `,
        {
            replacements: { userId },
            type: QueryTypes.SELECT,
        }
    );

    const attempt = attempts[0];

    if (!attempt) {
        return {
            success: true,
            status: "no_pending_binding",
        };
    }

    let state;

    try {
        state = await requestTBank(
            "GetAddCardState",
            {
                RequestKey: attempt.request_key,
            }
        );
    } catch (error) {
        if (error.bankErrorCode !== "510") {
            throw error;
        }

        return {
            success: true,
            status: "already_bound",
        };
    }

    if (
        String(state.RequestKey || "") !==
        String(attempt.request_key)
    ) {
        throw new Error(
            "TBank binding request identity mismatch"
        );
    }

    if (
        state.CustomerKey != null &&
        String(state.CustomerKey) !== customerKey(userId)
    ) {
        throw new Error(
            "TBank binding customer identity mismatch"
        );
    }

    if (
        state.PaymentId != null &&
        String(state.PaymentId) !== String(attempt.payment_id)
    ) {
        throw new Error(
            "TBank binding payment identity mismatch"
        );
    }

    if (
        state.Success !== true ||
        state.Status !== "COMPLETED"
    ) {
        return {
            success: true,
            status: "pending",
        };
    }

    const cardId = String(state.CardId || "");

    if (!cardId || cardId.length > 128) {
        throw new Error(
            "TBank completed binding has no CardId"
        );
    }

    const cards = await requestTBank(
        "GetCardList",
        {
            CustomerKey: customerKey(userId),
        }
    );

    const matchingCards = cards.filter(card =>
        String(card.CardId) === cardId &&
        card.Status === "A"
    );

    if (matchingCards.length !== 1) {
        return {
            success: true,
            status: "pending",
        };
    }

    const card = matchingCards[0];

    if (!card.RebillId) {
        return {
            success: true,
            status: "pending",
        };
    }

    if (
        state.RebillId != null &&
        String(state.RebillId) !== String(card.RebillId)
    ) {
        throw new Error(
            "TBank binding RebillId mismatch"
        );
    }

    const outcome = await processTBankCardNotification({
        NotificationType: "LINKCARD",
        PaymentId: attempt.payment_id,
        CustomerKey: customerKey(userId),
        RequestKey: attempt.request_key,
        Success: true,
        Status: "COMPLETED",
        CardId: cardId,
        RebillId: card.RebillId,
        Pan: card.Pan,
    }, { reportOutcome: true });

    return {
        success: true,
        status: outcome,
    };
}

module.exports = {
    normalizeBindingConsent,
    getPaymentNotificationEmail,
    savePaymentNotificationEmail,
    createTBankCardBinding,
    reconcileTBankCardBinding,
    processTBankCardNotification,
    customerKey,
};