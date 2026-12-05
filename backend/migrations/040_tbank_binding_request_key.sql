ALTER TABLE tbank_card_bind_attempts
    ADD COLUMN request_key VARCHAR(128) NULL,
    ADD UNIQUE KEY uq_tbank_binding_request_key (request_key);
