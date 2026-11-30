ALTER TABLE debt_payment_intents
    ADD COLUMN hourly_quote_hash CHAR(64) NULL,
    ADD COLUMN hourly_terms_accepted_at DATETIME(3) NULL;
