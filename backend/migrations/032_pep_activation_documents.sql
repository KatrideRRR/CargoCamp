ALTER TABLE contracts
    MODIFY COLUMN order_id INT NULL,
    ADD COLUMN owner_user_id INT NULL AFTER order_id,
    ADD KEY idx_contracts_owner_type (owner_user_id, type),
    ADD CONSTRAINT fk_contracts_owner
        FOREIGN KEY (owner_user_id)
        REFERENCES users (id)
        ON DELETE RESTRICT
        ON UPDATE CASCADE;
