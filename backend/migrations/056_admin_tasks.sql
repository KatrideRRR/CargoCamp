CREATE TABLE IF NOT EXISTS admin_tasks (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,

    task_type VARCHAR(40) NOT NULL,

    resource_type VARCHAR(40) NOT NULL,
    resource_id VARCHAR(191) NOT NULL,

    title VARCHAR(200) NOT NULL,

    priority ENUM(
        'normal',
        'high',
        'critical'
    ) NOT NULL DEFAULT 'normal',

    status ENUM(
        'open',
        'in_progress',
        'completed',
        'cancelled'
    ) NOT NULL DEFAULT 'open',

    owner_admin_id INT NULL,

    claimed_at DATETIME(3) NULL,
    completed_at DATETIME(3) NULL,
    completed_by_admin_id INT NULL,

    resolution VARCHAR(1000) NULL,

    active_resource_key VARCHAR(273)
        GENERATED ALWAYS AS (
            CASE
                WHEN status IN ('open', 'in_progress')
                THEN CONCAT(
                    task_type, ':',
                    resource_type, ':',
                    resource_id
                )
                ELSE NULL
            END
        ) STORED,

    version BIGINT UNSIGNED NOT NULL DEFAULT 1,

    created_at DATETIME(3)
        NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    updated_at DATETIME(3)
        NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
        ON UPDATE CURRENT_TIMESTAMP(3),

    PRIMARY KEY (id),

    UNIQUE KEY uq_admin_task_active_resource
        (active_resource_key),

    KEY idx_admin_tasks_status
        (status, priority, id),

    KEY idx_admin_tasks_owner
        (owner_admin_id, status, id),

    KEY idx_admin_tasks_resource
        (resource_type, resource_id),

    CONSTRAINT fk_admin_task_owner
        FOREIGN KEY (owner_admin_id)
        REFERENCES users (id)
        ON DELETE RESTRICT,

    CONSTRAINT fk_admin_task_completed_by
        FOREIGN KEY (completed_by_admin_id)
        REFERENCES users (id)
        ON DELETE RESTRICT

) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_unicode_ci;


CREATE TABLE IF NOT EXISTS admin_task_participants (
    task_id BIGINT UNSIGNED NOT NULL,
    admin_id INT NOT NULL,
    added_by_admin_id INT NOT NULL,

    created_at DATETIME(3)
        NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (task_id, admin_id),

    KEY idx_admin_task_participant_admin
        (admin_id, task_id),

    CONSTRAINT fk_admin_task_participant_task
        FOREIGN KEY (task_id)
        REFERENCES admin_tasks (id)
        ON DELETE RESTRICT,

    CONSTRAINT fk_admin_task_participant_admin
        FOREIGN KEY (admin_id)
        REFERENCES users (id)
        ON DELETE RESTRICT,

    CONSTRAINT fk_admin_task_participant_added_by
        FOREIGN KEY (added_by_admin_id)
        REFERENCES users (id)
        ON DELETE RESTRICT

) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_unicode_ci;


CREATE TABLE IF NOT EXISTS admin_task_events (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,

    task_id BIGINT UNSIGNED NOT NULL,

    actor_admin_id INT NULL,

    event_type VARCHAR(40) NOT NULL,

    previous_owner_admin_id INT NULL,
    next_owner_admin_id INT NULL,

    previous_status VARCHAR(32) NULL,
    next_status VARCHAR(32) NULL,

    details JSON NULL,

    created_at DATETIME(3)
        NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (id),

    KEY idx_admin_task_events_history
        (task_id, id),

    CONSTRAINT fk_admin_task_event_task
        FOREIGN KEY (task_id)
        REFERENCES admin_tasks (id)
        ON DELETE RESTRICT,

    CONSTRAINT fk_admin_task_event_actor
        FOREIGN KEY (actor_admin_id)
        REFERENCES users (id)
        ON DELETE RESTRICT

) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_unicode_ci;


ALTER TABLE admin_notifications
    ADD COLUMN task_id BIGINT UNSIGNED NULL,

    ADD KEY idx_admin_notification_task
        (task_id, id),

    ADD CONSTRAINT fk_admin_notification_task
        FOREIGN KEY (task_id)
        REFERENCES admin_tasks (id)
        ON DELETE RESTRICT;
