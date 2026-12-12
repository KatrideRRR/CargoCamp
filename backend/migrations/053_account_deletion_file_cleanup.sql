CREATE TABLE account_deletion_file_cleanup (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    user_id INT NOT NULL,
    request_id BIGINT UNSIGNED NOT NULL,

    storage_type ENUM('private', 'public') NOT NULL,
    storage_key VARCHAR(500) NOT NULL,
    storage_key_hash CHAR(64) NOT NULL,

    status ENUM('pending', 'completed', 'failed')
        NOT NULL DEFAULT 'pending',

    attempts INT UNSIGNED NOT NULL DEFAULT 0,
    last_error VARCHAR(100) NULL,

    created_at DATETIME(3) NOT NULL
        DEFAULT CURRENT_TIMESTAMP(3),

    completed_at DATETIME(3) NULL,

    PRIMARY KEY (id),

    UNIQUE KEY uq_account_cleanup_file (
        request_id,
        storage_type,
        storage_key_hash
    ),

    KEY idx_account_cleanup_status (
        request_id,
        status
    )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
