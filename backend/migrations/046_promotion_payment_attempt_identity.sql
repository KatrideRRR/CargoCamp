ALTER TABLE promotion_payment_intents
    ADD COLUMN attempt_id BIGINT UNSIGNED
        NOT NULL AUTO_INCREMENT,
    ADD UNIQUE KEY uq_promotion_attempt_id (
        attempt_id
    );

ALTER TABLE promotion_payment_retry_history
    ADD COLUMN attempt_id BIGINT UNSIGNED NULL,
    ADD KEY idx_promotion_history_attempt (
        attempt_id
    );
