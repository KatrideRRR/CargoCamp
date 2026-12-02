CREATE TABLE IF NOT EXISTS premium_payment_intents (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,

    user_id BIGINT UNSIGNED NOT NULL,

    provider ENUM(
        'yookassa',
        'tbank'
    ) NOT NULL,

    duration ENUM(
        '7d',
        '30d'
    ) NOT NULL,

    payment_mode ENUM(
        'redirect',
        'saved_card',
        'redirect_bind'
    ) NOT NULL,

    amount_kopecks INT UNSIGNED NOT NULL,

    agreement_confirmed TINYINT(1)
        NOT NULL DEFAULT 0,

    request_key CHAR(36) NOT NULL,

    idempotency_key CHAR(36) NOT NULL,

    provider_payment_id VARCHAR(128) NULL,

    provider_order_id VARCHAR(64) NULL,

    confirmation_url TEXT NULL,

    provider_status VARCHAR(64) NULL,

    payment_status ENUM(
        'creating',
        'pending',
        'unknown',
        'succeeded',
        'failed'
    ) NOT NULL DEFAULT 'creating',

    active_slot TINYINT GENERATED ALWAYS AS (
        CASE
            WHEN payment_status IN (
                'creating',
                'pending',
                'unknown'
            )
            THEN 1
            ELSE NULL
        END
    ) STORED,

    created_at DATETIME(3) NOT NULL
        DEFAULT CURRENT_TIMESTAMP(3),

    updated_at DATETIME(3) NOT NULL
        DEFAULT CURRENT_TIMESTAMP(3)
        ON UPDATE CURRENT_TIMESTAMP(3),

    PRIMARY KEY (id),

    UNIQUE KEY uq_premium_user_request (
        user_id,
        request_key
    ),

    UNIQUE KEY uq_premium_active_user (
        user_id,
        active_slot
    ),

    UNIQUE KEY uq_premium_idempotency (
        idempotency_key
    ),

    UNIQUE KEY uq_premium_provider_payment (
        provider,
        provider_payment_id
    ),

    UNIQUE KEY uq_premium_provider_order (
        provider,
        provider_order_id
    ),

    KEY idx_premium_user_status (
        user_id,
        payment_status
    )

) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_unicode_ci;
