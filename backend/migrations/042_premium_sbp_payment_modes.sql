ALTER TABLE premium_payment_intents
    MODIFY COLUMN payment_mode ENUM(
        'redirect',
        'saved_card',
        'redirect_bind',
        'sbp',
        'sbp_bind',
        'saved_sbp'
    ) NOT NULL,

    ADD COLUMN nspk_bank_id VARCHAR(32) NULL,

    ADD COLUMN saved_payment_method_id
        BIGINT UNSIGNED NULL;
