ALTER TABLE debt_payment_intents
    ADD COLUMN nspk_bank_id VARCHAR(32) NULL,

    ADD COLUMN saved_payment_method_id
        BIGINT UNSIGNED NULL,

    ADD COLUMN agreement_confirmed
        TINYINT(1) NOT NULL DEFAULT 0,

    ADD COLUMN sbp_charge_started_at
        DATETIME(3) NULL;
