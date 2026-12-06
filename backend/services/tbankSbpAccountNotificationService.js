"use strict";

const { QueryTypes } = require("sequelize");

const { sequelize } = require("../models");

const {
    verifyNotificationToken,
} = require("../config/tbankClient");

const {
    isSbpAccountNotification,
    normalizeSbpAccountNotification,
} = require("./tbankSbpAccountNotificationRules");

const {
    saveConfirmedSbpAccount,
} = require("./tbankSbpAccountService");

const {
    revokeBankSbpBinding,
} = require("./tbankSbpBankRevocationService");

const {
    getSbpBindingState,
} = require("./tbankSbpService");

async function processSbpAccountNotification(body) {
    if (!verifyNotificationToken(body)) {
        throw new Error(
            "Invalid SBP notification signature"
        );
    }

    const {
        requestKey,
        accountToken,
        status,
    } = normalizeSbpAccountNotification(body);

    const rows = await sequelize.query(
        `
        SELECT
            b.purpose,
            b.user_id,
            b.payment_intent_id,
            b.provider_payment_id,
            b.status AS binding_status,
            p.payment_status,
            p.provider_status
        FROM tbank_sbp_binding_intents b
        INNER JOIN premium_payment_intents p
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
        WHERE b.provider_request_key = :requestKey
          AND b.purpose = 'premium'
          AND p.provider = 'tbank'
          AND p.payment_mode = 'sbp_bind'
          AND p.agreement_confirmed = 1

        UNION ALL

        SELECT
            b.purpose,
            b.user_id,
            b.payment_intent_id,
            b.provider_payment_id,
            b.status AS binding_status,
            p.payment_status,
            NULL AS provider_status
        FROM tbank_sbp_binding_intents b
        INNER JOIN debt_payment_intents p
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
        WHERE b.provider_request_key = :requestKey
          AND b.purpose = 'debt'
          AND p.provider = 'tbank'
          AND p.payment_mode = 'sbp_bind'
          AND p.agreement_confirmed = 1

        LIMIT 2
        `,
        {
            replacements: { requestKey },
            type: QueryTypes.SELECT,
        }
    );

    if (rows.length > 1) {
        throw new Error(
            "Ambiguous SBP binding identity"
        );
    }

    const binding = rows[0];

    // Уведомления могли поступить раньше
    // регистрации RequestKey.
    if (!binding) {
        throw new Error(
            "SBP binding is not registered yet"
        );
    }

    if (
        binding.binding_status === "revoked" ||
        binding.binding_status === "failed"
    ) {
        return {
            handled: true,
            status: binding.binding_status,
        };
    }

    const purpose = binding.purpose || "premium";

    if (!["premium", "debt"].includes(purpose)) {
        throw new Error(
            "Unsupported SBP binding purpose"
        );
    }

    const userId =
        Number(binding.user_id);

    const paymentIntentId =
        Number(binding.payment_intent_id);

    if (status === "INACTIVE") {
        await revokeBankSbpBinding({
            ...(purpose === "debt" ? { purpose } : {}),
            userId,
            paymentIntentId,
            requestKey,
            accountToken,
        });

        return {
            handled: true,
            status: "revoked",
        };
    }

    if (
        binding.payment_status !== "succeeded" ||
        (
            purpose === "premium" &&
            binding.provider_status !== "CONFIRMED"
        )
    ) {
        throw new Error(
            "SBP parent payment is not confirmed"
        );
    }

    const bankState = await getSbpBindingState({
        requestKey,
    });

    // Консервативная проверка.
    // Реальные поля успешного ответа
    // уточняются при контролируемой оплате.
    if (
        bankState?.Success !== true ||
        bankState?.Status !== "ACTIVE"
    ) {
        throw new Error(
            "Bank has not confirmed active SBP binding"
        );
    }

    if (
        bankState.AccountToken != null &&
        bankState.AccountToken !== accountToken
    ) {
        throw new Error(
            "SBP account token mismatch"
        );
    }

    const result =
        await saveConfirmedSbpAccount({
            ...(purpose === "debt" ? { purpose } : {}),
            userId,
            paymentIntentId,
            paymentId: String(
                binding.provider_payment_id
            ),
            requestKey,
            accountToken,
        });

    return {
        handled: true,
        saved: result.saved,
        status: result.status,
    };
}

module.exports = {
    isSbpAccountNotification,
    processSbpAccountNotification,
};
