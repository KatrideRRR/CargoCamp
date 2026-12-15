ALTER TABLE admin_notifications
    ADD COLUMN event_key VARCHAR(191) NULL,
    ADD UNIQUE KEY uq_admin_notification_event_key (event_key);
