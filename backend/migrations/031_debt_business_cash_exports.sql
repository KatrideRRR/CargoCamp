CREATE TABLE IF NOT EXISTS debt_business_cash_exports (
                                                          intent_id BIGINT UNSIGNED NOT NULL,

                                                          attempts INT UNSIGNED NOT NULL DEFAULT 0,

                                                          next_attempt_at DATETIME(3) NOT NULL
    DEFAULT CURRENT_TIMESTAMP(3),

    exported_at DATETIME(3) NULL,

    last_error VARCHAR(255) NULL,

    created_at DATETIME(3) NOT NULL
    DEFAULT CURRENT_TIMESTAMP(3),

    updated_at DATETIME(3) NOT NULL
    DEFAULT CURRENT_TIMESTAMP(3)
    ON UPDATE CURRENT_TIMESTAMP(3),

    PRIMARY KEY (intent_id),

    KEY idx_debt_business_cash_pending (
                                           exported_at,
                                           next_attempt_at
                                       )
    ) ENGINE=InnoDB
    DEFAULT CHARSET=utf8mb4
    COLLATE=utf8mb4_unicode_ci;