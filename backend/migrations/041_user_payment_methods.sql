CREATE TABLE IF NOT EXISTS user_payment_methods (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,

    user_id BIGINT UNSIGNED NOT NULL,

    provider ENUM('tbank') NOT NULL DEFAULT 'tbank',

    method_type ENUM(
        'card',
        'sbp'
    ) NOT NULL,

    bank_name VARCHAR(255) NULL,
    nspk_bank_id VARCHAR(32) NULL,

    card_mask VARCHAR(32) NULL,
    provider_card_id VARCHAR(128) NULL,
    provider_rebill_id_encrypted TEXT NULL,

    account_token_encrypted TEXT NULL,

    token_fingerprint CHAR(64) NOT NULL,

    status ENUM(
        'active',
        'revoked',
        'invalid'
    ) NOT NULL DEFAULT 'active',

    consent_version VARCHAR(32) NOT NULL,
    consent_at DATETIME(3) NOT NULL,

    created_at DATETIME(3) NOT NULL
        DEFAULT CURRENT_TIMESTAMP(3),

    updated_at DATETIME(3) NOT NULL
        DEFAULT CURRENT_TIMESTAMP(3)
        ON UPDATE CURRENT_TIMESTAMP(3),

    revoked_at DATETIME(3) NULL,

    PRIMARY KEY (id),

    UNIQUE KEY uq_user_payment_method_token (
        user_id,
        provider,
        method_type,
        token_fingerprint
    ),

    KEY idx_payment_method_user (
        user_id,
        status
    )

) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_unicode_ci;


CREATE TABLE IF NOT EXISTS tbank_sbp_binding_intents (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,

    user_id BIGINT UNSIGNED NOT NULL,

    purpose ENUM(
        'premium',
        'debt',
        'promotion'
    ) NOT NULL,

    payment_intent_id BIGINT UNSIGNED NOT NULL,

    provider_order_id VARCHAR(128) NOT NULL,
    expected_amount_kopecks INT UNSIGNED NOT NULL,

    provider_payment_id VARCHAR(128) NULL,
    provider_request_key VARCHAR(255) NULL,

    nspk_bank_id VARCHAR(32) NULL,
    bank_name VARCHAR(255) NULL,

    status ENUM(
        'creating',
        'pending',
        'bound',
        'failed',
        'revoked'
    ) NOT NULL DEFAULT 'creating',

    consent_version VARCHAR(32) NOT NULL,
    consent_at DATETIME(3) NOT NULL,

    payment_method_id BIGINT UNSIGNED NULL,

    created_at DATETIME(3) NOT NULL
        DEFAULT CURRENT_TIMESTAMP(3),

    updated_at DATETIME(3) NOT NULL
        DEFAULT CURRENT_TIMESTAMP(3)
        ON UPDATE CURRENT_TIMESTAMP(3),

    PRIMARY KEY (id),

    UNIQUE KEY uq_sbp_binding_order (
        provider_order_id
    ),

    UNIQUE KEY uq_sbp_binding_payment (
        provider_payment_id
    ),

    UNIQUE KEY uq_sbp_binding_request (
        provider_request_key
    ),

    UNIQUE KEY uq_sbp_binding_intent (
        purpose,
        payment_intent_id
    ),

    KEY idx_sbp_binding_user (
        user_id,
        status
    )

) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_unicode_ci;
