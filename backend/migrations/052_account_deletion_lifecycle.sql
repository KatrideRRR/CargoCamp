ALTER TABLE users
    MODIFY COLUMN phone VARCHAR(255) NULL,
    ADD COLUMN account_deletion_state
        ENUM('active', 'deleting', 'deleted')
        NOT NULL DEFAULT 'active',
    ADD COLUMN account_deleted_at
        DATETIME(3) NULL,
    ADD INDEX idx_users_account_deletion_state
        (account_deletion_state);

ALTER TABLE account_deletion_requests
    ADD COLUMN processing_started_at
        DATETIME(3) NULL,
    ADD COLUMN processing_admin_id
        INT NULL,
    ADD COLUMN processed_by_admin_id INT NULL,
    ADD COLUMN payment_cleanup_at DATETIME(3) NULL,
    ADD COLUMN profile_cleanup_at DATETIME(3) NULL,
    ADD COLUMN file_cleanup_at DATETIME(3) NULL;
