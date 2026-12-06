"use strict";

const { QueryTypes } = require("sequelize");

const { sequelize } = require("../models");

const {
    getSbpBindingState,
} = require("./tbankSbpService");

const {
    validateBindingRequestKey,
} = require("./tbankSbpBindingRules");

const {
    saveConfirmedSbpAccount,
} = require("./tbankSbpAccountService");

const {
    getSbpPaymentPurpose,
} = require("./tbankSbpPaymentPurposeRules");

function fail() {
    return Object.assign(
        new Error(
            "Не удалось проверить привязку банковского счёта"
        ),
        { httpStatus: 409 }
    );
}

// Внутренний сервис.
// Не возвращать результат напрямую пользователю.

async function fetchSbpBindingState({
    purpose,
    userId,
    paymentIntentId,
} = {}) {
    const config = getSbpPaymentPurpose(purpose);

    const uid = Number(userId);
    const intentId = Number(paymentIntentId);

    if (
        !Number.isSafeInteger(uid) ||
        uid <= 0 ||
        !Number.isSafeInteger(intentId) ||
        intentId <= 0
    ) {
        throw fail();
    }

    const rows = await sequelize.query(
        `
        SELECT
            b.id AS binding_id,
            b.user_id,
            b.payment_intent_id,
            b.provider_request_key,
            b.provider_payment_id,
            b.status AS binding_status,
            p.payment_status,
            ${config.requiresProviderStatus
                ? "p.provider_status"
                : "NULL AS provider_status"}
        FROM tbank_sbp_binding_intents b
        INNER JOIN ${config.table} p
            ON p.id = b.payment_intent_id
            AND p.user_id = b.user_id
            AND p.provider_order_id =
                b.provider_order_id
            AND p.provider_payment_id =
                b.provider_payment_id
            AND p.amount_kopecks =
                b.expected_amount_kopecks
            AND p.nspk_bank_id =
                b.nspk_bank_id
        WHERE b.purpose = :purpose
          AND b.user_id = :userId
          AND b.payment_intent_id = :intentId
          AND p.provider = 'tbank'
          AND p.payment_mode = 'sbp_bind'
          AND p.agreement_confirmed = 1
        LIMIT 1
        `,
        {
            replacements: {
                purpose,
                userId: uid,
                intentId,
            },
            type: QueryTypes.SELECT,
        }
    );

    const binding = rows[0];

    if (!binding) {
        throw fail();
    }

    if (binding.binding_status !== "pending") {
        return {
            checked: false,
            status: binding.binding_status,
        };
    }

    if (binding.payment_status === "failed") {
        return {
            checked: false,
            status: "payment_failed",
        };
    }

    if (
        binding.payment_status !== "succeeded" ||
        (
            config.requiresProviderStatus &&
            binding.provider_status !== "CONFIRMED"
        )
    ) {
        return {
            checked: false,
            status: "waiting_for_payment",
        };
    }

    if (!binding.provider_request_key) {
        return {
            checked: false,
            status: "waiting_for_request_key",
        };
    }

    const requestKey =
        validateBindingRequestKey(
            binding.provider_request_key
        );

    let state;

    try {
        state = await getSbpBindingState({
            requestKey,
        });

    } catch (error) {
        if (error?.bankErrorCode === "3012") {
            return {
                checked: false,
                status: "binding_not_found",
            };
        }

        // Не переносим исходные банковские
        // данные в исключение.
        throw Object.assign(
            new Error(
                "Банковская проверка привязки недоступна"
            ),
            {
                code: "TBANK_SBP_STATE_UNAVAILABLE",
            }
        );
    }

    if (!state || state.Success !== true) {
        throw fail();
    }

    // Не сохраняем счёт на основании одного
    // поля Success. Требуем активный статус,
    // точный RequestKey и банковский токен.
    //
    // Если API не возвращает эти поля,
    // продолжаем ожидать уведомление.

    if (state.Status !== "ACTIVE") {
        return {
            checked: true,
            status: "bank_response_received",
        };
    }

    const rawKey = state.RequestKey;

    if (
        typeof rawKey !== "string" &&
        (
            typeof rawKey !== "number" ||
            !Number.isSafeInteger(rawKey)
        )
    ) {
        return {
            checked: true,
            status: "waiting_for_notification",
        };
    }

    const returnedKey =
        validateBindingRequestKey(
            String(rawKey)
        );

    if (returnedKey !== requestKey) {
        throw fail();
    }

    const accountToken = state.AccountToken;

    if (
        typeof accountToken !== "string" ||
        !accountToken.trim() ||
        Buffer.byteLength(
            accountToken,
            "utf8"
        ) > 8192
    ) {
        return {
            checked: true,
            status: "waiting_for_notification",
        };
    }

    // Существующий сервис повторно проверяет
    // покупку, согласие и состояние привязки
    // внутри транзакции с блокировкой.
    const result =
        await saveConfirmedSbpAccount({
            purpose,
            userId: uid,
            paymentIntentId: intentId,
            paymentId: String(
                binding.provider_payment_id
            ),
            requestKey,
            accountToken,
        });

    return {
        checked: true,
        saved: result.saved,
        status: result.status,
    };
}

function fetchPremiumSbpBindingState(input) {
    return fetchSbpBindingState({
        ...input,
        purpose: "premium",
    });
}

function fetchDebtSbpBindingState(input) {
    return fetchSbpBindingState({
        ...input,
        purpose: "debt",
    });
}

module.exports = {
    fetchPremiumSbpBindingState,
    fetchDebtSbpBindingState,
};
