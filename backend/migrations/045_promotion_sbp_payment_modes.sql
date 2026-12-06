ALTER TABLE promotion_payment_intents
    MODIFY COLUMN payment_mode ENUM(
        'saved',
        'redirect',
        'sbp',
        'sbp_bind',
        'saved_sbp'
    ) NOT NULL,

    ADD COLUMN nspk_bank_id VARCHAR(32) NULL,

    ADD COLUMN saved_payment_method_id
        BIGINT UNSIGNED NULL,

    ADD COLUMN agreement_confirmed
        TINYINT(1) NOT NULL DEFAULT 0,

    ADD COLUMN sbp_charge_started_at
        DATETIME(3) NULL;
