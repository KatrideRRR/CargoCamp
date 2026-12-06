const {
    nextBindingGeneration,
    isCurrentBindingGeneration,
} = require("./tbankBindingGenerationService");

const { QueryTypes } = require("sequelize");
const { sequelize, User } = require("../models");
const { requestTBank } = require("../config/tbankClient");

function customerKey(userId) {
    return `cargocamp_${userId}`;
}

async function createTBankCardBinding(userId) {
    const user = await User.findByPk(userId);

    if (!user) {
        throw new Error("Пользователь не найден");
    }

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
            (payment_id, user_id, binding_generation, request_key)
        VALUES
            (:paymentId, :userId, :generation, :requestKey)
        `,
        {
            replacements: {
                paymentId,
                userId: user.id,
                generation,
                requestKey,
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

    return sequelize.transaction(async (transaction) => {
        const attempts = await sequelize.query(
            `
            SELECT
                payment_id,
                user_id,
                confirmed,
                created_at,
                binding_generation
            FROM tbank_card_bind_attempts
            WHERE payment_id = :paymentId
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

        const user = await User.findByPk(
            attempt.user_id,
            {
                transaction,
                lock: transaction.LOCK.UPDATE,
            }
        );

        if (!user) {
            throw new Error("Пользователь не найден");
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
                String(user.tbankCardId || "") ===
                    String(body.CardId || "") &&
                String(user.tbankRebillId || "") ===
                    String(body.RebillId || "") &&
                Boolean(user.tbankCardId) &&
                Boolean(user.tbankRebillId);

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

        const pan = String(body.Pan || "");
        const lastFour = pan.replace(/\D/g, "").slice(-4);
        const cardMask = lastFour
            ? `•••• ${lastFour}`
            : null;

        const previousBindAt = user.tbankCardBoundAt
            ? new Date(user.tbankCardBoundAt)
            : null;

        const isOlderAttempt =
            previousBindAt &&
            new Date(attempt.created_at) <= previousBindAt;

        if (!isOlderAttempt) {
            await user.update(
                {
                    tbankRebillId: rebillId,
                    tbankCardId: cardId,
                    tbankCardMask: cardMask,
                    tbankCardBoundAt: new Date(),
                },
                { transaction }
            );
        }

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
            ? (isOlderAttempt ? "superseded" : "reconciled")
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
    createTBankCardBinding,
    reconcileTBankCardBinding,
    processTBankCardNotification,
    customerKey,
};