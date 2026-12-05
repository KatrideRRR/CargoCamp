ALTER TABLE orders
    ADD COLUMN verified_assignment_eligible
        TINYINT(1) NULL DEFAULT NULL;
