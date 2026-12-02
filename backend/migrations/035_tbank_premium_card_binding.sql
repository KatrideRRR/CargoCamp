ALTER TABLE tbank_card_bind_attempts
    ADD COLUMN binding_source
        ENUM('add_card', 'premium')
        NOT NULL DEFAULT 'add_card',
    ADD COLUMN bank_order_id VARCHAR(128) NULL,
    ADD COLUMN expected_amount_kopecks INT NULL,
    ADD COLUMN payment_confirmed
        TINYINT(1) NOT NULL DEFAULT 0,
    ADD UNIQUE KEY uq_tbank_binding_order (
        bank_order_id
    );
