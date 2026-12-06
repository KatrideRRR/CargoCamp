"use strict";

const { QueryTypes } = require("sequelize");

const { sequelize } = require("../models");

const {
    requestTBank,
} = require("../config/tbankClient");

const {
    verifyPremiumPayment,
} = require("./premiumPaymentVerification");

const {
    validateBindingRequestKey,
} = require("./tbankSbpBindingRules");

const {
    recordPremiumSbpBindingIdentifiers,
} = require("./tbankSbpBindingService");

async function recoverPremiumSbpRequestKey({
    userId,
    paymentIntentId,
} = {}) {
    const uid = Number(userId);
    const intentId = Number(paymentIntentId);

    if (
        !Number.isSafeInteger(uid) ||
        uid <= 0 ||
        !Number.isSafeInteger(intentId) ||
        intentId <= 0
    ) {
        throw new Error(
            "Invalid SBP recovery identifiers"
        );
    }

    if (
        process.env.TBANK_SBP_BINDING_ENABLED !== "true"
    ) {
        return {
            recovered: false,
            status: "disabled",
        };
    }

    const rows = await sequelize.query(
        `
        SELECT
            p.*,
            b.id AS binding_id,
            b.status AS binding_status,
            b.provider_request_key
                AS binding_request_key
        FROM premium_payment_intents p
        INNER JOIN tbank_sbp_binding_intents b
            ON b.payment_intent_id = p.id
            AND b.user_id = p.user_id
            AND b.provider_order_id =
                p.provider_order_id
            AND b.expected_amount_kopecks =
                p.amount_kopecks
            AND b.nspk_bank_id =
                p.nspk_bank_id
            AND (
                b.provider_payment_id IS NULL
                OR b.provider_payment_id =
                    p.provider_payment_id
            )
        WHERE p.id = :intentId
          AND p.user_id = :userId
          AND p.provider = 'tbank'
          AND p.payment_mode = 'sbp_bind'
          AND p.agreement_confirmed = 1
          AND b.purpose = 'premium'
        LIMIT 1
        `,
        {
            replacements: {
                userId: uid,
                intentId,
            },
            type: QueryTypes.SELECT,
        }
    );

    const intent = rows[0];

    if (!intent) {
        throw new Error(
            "SBP recovery purchase not found"
        );
    }

    if (
        !["creating", "pending"]
            .includes(intent.binding_status)
    ) {
        return {
            recovered: false,
            status: intent.binding_status,
        };
    }

    if (
        intent.payment_status !== "succeeded" ||
        intent.provider_status !== "CONFIRMED"
    ) {
        return {
            recovered: false,
            status: "waiting_for_payment",
        };
    }

    const paymentId = String(
        intent.provider_payment_id || ""
    );

    if (
        !/^[0-9]{1,128}(?![\s\S])/
            .test(paymentId)
    ) {
        throw new Error(
            "Invalid SBP payment identifier"
        );
    }

    if (intent.binding_request_key) {
        const requestKey =
            validateBindingRequestKey(
                intent.binding_request_key
            );

        if (intent.binding_status === "creating") {
            const result =
                await recordPremiumSbpBindingIdentifiers({
                    userId: uid,
                    paymentIntentId: intentId,
                    paymentId,
                    requestKey,
                });

            return {
                recovered:
                    result.status === "pending",
                status: result.status,
            };
        }

        return {
            recovered: true,
            status: "already_registered",
        };
    }

    const payment = await requestTBank(
        "GetState",
        {
            PaymentId: paymentId,
        }
    );

    const verified = verifyPremiumPayment({
        intent,
        payment,
        terminalKey:
            process.env.TBANK_TERMINAL_KEY,
    });

    if (
        verified.paymentStatus !== "succeeded" ||
        verified.paymentId !== paymentId
    ) {
        throw new Error(
            "SBP recovery payment verification failed"
        );
    }

    // Не создаём новый платёж.
    // Запрашиваем QR исходной оплаченной операции.
    const result = await requestTBank(
        "GetQr",
        {
            PaymentId: paymentId,
            DataType: "PAYLOAD",
            PaymentMethod: "SBP",
        }
    );

    if (
        result?.Success !== true ||
        result.TerminalKey !==
            process.env.TBANK_TERMINAL_KEY ||
        String(result.PaymentId) !== paymentId ||
        String(result.OrderId) !==
            intent.provider_order_id
    ) {
        throw new Error(
            "SBP recovery bank response mismatch"
        );
    }

    const rawKey = result.RequestKey;

    if (rawKey == null || rawKey === "") {
        return {
            recovered: false,
            status: "waiting_for_request_key",
        };
    }

    if (
        typeof rawKey !== "string" &&
        (
            typeof rawKey !== "number" ||
            !Number.isSafeInteger(rawKey)
        )
    ) {
        throw new Error(
            "Invalid SBP recovery RequestKey"
        );
    }

    const requestKey =
        validateBindingRequestKey(
            String(rawKey)
        );

    const binding =
        await recordPremiumSbpBindingIdentifiers({
            userId: uid,
            paymentIntentId: intentId,
            paymentId,
            requestKey,
        });

    return {
        recovered: binding.status === "pending",
        status: binding.status,
    };
}

module.exports = {
    recoverPremiumSbpRequestKey,
};
