CREATE TABLE tbank_rejected_charge_recovery (
    payment_id VARCHAR(128) NOT NULL,
    bank_order_id VARCHAR(128) NOT NULL,
    terminal_key VARCHAR(128) NOT NULL,
    amount_kopecks INT UNSIGNED NOT NULL,

    attempts INT UNSIGNED NOT NULL DEFAULT 0,

    next_attempt_at DATETIME(3) NOT NULL
        DEFAULT CURRENT_TIMESTAMP(3),

    finished_at DATETIME(3) NULL,
    last_status VARCHAR(64) NULL,

    created_at DATETIME(3) NOT NULL
        DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (payment_id),

    KEY idx_rejected_charge_recovery (
        finished_at,
        next_attempt_at
    )
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_unicode_ci;
