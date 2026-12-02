ALTER TABLE users
    ADD COLUMN tbank_binding_generation
        BIGINT UNSIGNED NOT NULL DEFAULT 0;

ALTER TABLE tbank_card_bind_attempts
    ADD COLUMN binding_generation
        BIGINT UNSIGNED NOT NULL DEFAULT 0;
