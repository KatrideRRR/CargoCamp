CREATE TABLE admin_push_tokens (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    user_id INT NOT NULL,
    session_id BIGINT UNSIGNED NOT NULL,
    token TEXT NOT NULL,
    token_hash CHAR(64) NOT NULL,
    platform ENUM('ios', 'android') NOT NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    last_seen_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
        ON UPDATE CURRENT_TIMESTAMP(3),

    PRIMARY KEY (id),
    UNIQUE KEY uq_admin_push_token_hash (token_hash),
    KEY idx_admin_push_user (user_id, is_active),
    KEY idx_admin_push_session (session_id, is_active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE admin_notifications (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    topic VARCHAR(40) NOT NULL,
    severity ENUM('info', 'warning', 'critical')
        NOT NULL DEFAULT 'info',
    title VARCHAR(200) NOT NULL,
    message TEXT NOT NULL,
    target_path VARCHAR(500) NULL,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (id),
    KEY idx_admin_notifications_topic (topic, id),
    KEY idx_admin_notifications_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE admin_notification_reads (
    notification_id BIGINT UNSIGNED NOT NULL,
    admin_id INT NOT NULL,
    read_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (notification_id, admin_id),
    KEY idx_admin_reads_user (admin_id, notification_id),

    CONSTRAINT fk_admin_read_notification
        FOREIGN KEY (notification_id)
        REFERENCES admin_notifications(id)
        ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE admin_notification_deliveries (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    notification_id BIGINT UNSIGNED NOT NULL,
    push_token_id BIGINT UNSIGNED NOT NULL,
    status ENUM(
        'pending',
        'processing',
        'sent',
        'failed',
        'cancelled'
    ) NOT NULL DEFAULT 'pending',

    attempts INT UNSIGNED NOT NULL DEFAULT 0,
    next_attempt_at DATETIME(3) NULL
        DEFAULT CURRENT_TIMESTAMP(3),

    locked_at DATETIME(3) NULL,
    sent_at DATETIME(3) NULL,
    last_error VARCHAR(100) NULL,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (id),

    UNIQUE KEY uq_admin_notification_delivery (
        notification_id,
        push_token_id
    ),

    KEY idx_admin_delivery_queue (
        status,
        next_attempt_at
    ),

    CONSTRAINT fk_admin_delivery_notification
        FOREIGN KEY (notification_id)
        REFERENCES admin_notifications(id)
        ON DELETE CASCADE,

    CONSTRAINT fk_admin_delivery_token
        FOREIGN KEY (push_token_id)
        REFERENCES admin_push_tokens(id)
        ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
