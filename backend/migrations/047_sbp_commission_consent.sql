CREATE TABLE user_sbp_commission_consents (
    user_id BIGINT UNSIGNED NOT NULL,

    payment_method_id BIGINT UNSIGNED NOT NULL,

    enabled TINYINT(1) NOT NULL DEFAULT 0,

    consent_version VARCHAR(32) NOT NULL,

    consent_at DATETIME(3) NOT NULL,

    revoked_at DATETIME(3) NULL,

    updated_at DATETIME(3) NOT NULL
        DEFAULT CURRENT_TIMESTAMP(3)
        ON UPDATE CURRENT_TIMESTAMP(3),

    PRIMARY KEY (user_id),

    KEY idx_sbp_commission_method (
        payment_method_id
    )
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_unicode_ci;
