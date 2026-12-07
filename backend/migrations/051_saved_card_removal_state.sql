ALTER TABLE user_payment_methods
    MODIFY COLUMN status ENUM(
        'active',
        'revoked',
        'invalid',
        'removing'
    ) NOT NULL DEFAULT 'active';
