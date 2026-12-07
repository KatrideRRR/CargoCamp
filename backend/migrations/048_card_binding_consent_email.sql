ALTER TABLE tbank_card_bind_attempts
    ADD COLUMN agreement_version VARCHAR(64) NULL,
    ADD COLUMN agreement_accepted_at DATETIME(3) NULL,
    ADD COLUMN notification_email VARCHAR(254) NULL;
