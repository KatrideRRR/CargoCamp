CREATE TABLE payment_notification_preferences (
    user_id BIGINT UNSIGNED NOT NULL,
    notification_email VARCHAR(254) NOT NULL,
    agreement_version VARCHAR(64) NOT NULL,
    agreement_accepted_at DATETIME(3) NOT NULL,

    PRIMARY KEY (user_id)
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_unicode_ci;

CREATE TABLE payment_email_notifications (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    provider VARCHAR(16) NOT NULL,
    payment_id VARCHAR(128) NOT NULL,
    user_id BIGINT UNSIGNED NOT NULL,

    purpose ENUM(
        'premium',
        'promotion',
        'debt',
        'commission'
    ) NOT NULL,

    amount_kopecks INT UNSIGNED NOT NULL,
    paid_at DATETIME(3) NOT NULL,

    status ENUM(
        'pending',
        'sending',
        'sent',
        'failed',
        'unknown'
    ) NOT NULL DEFAULT 'pending',

    attempts INT UNSIGNED NOT NULL DEFAULT 0,

    next_attempt_at DATETIME(3) NOT NULL
        DEFAULT CURRENT_TIMESTAMP(3),

    claimed_at DATETIME(3) NULL,
    sent_at DATETIME(3) NULL,
    last_error VARCHAR(64) NULL,

    PRIMARY KEY (id),

    UNIQUE KEY uq_payment_email (
        provider,
        payment_id
    ),

    KEY idx_payment_email_pending (
        status,
        next_attempt_at
    )
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_unicode_ci;
