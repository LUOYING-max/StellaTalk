CREATE TABLE user_activity_daily (
    user_id VARCHAR(36) NOT NULL,
    activity_date DATE NOT NULL,
    last_seen_at DATETIME(3) NOT NULL,
    PRIMARY KEY (user_id, activity_date),
    INDEX ix_user_activity_date_user (activity_date, user_id),
    INDEX ix_user_activity_last_seen (last_seen_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE INDEX ix_users_created_at ON users (created_at);
