CREATE TABLE admin_device_sessions (
    token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    user_id VARCHAR(36) NOT NULL,
    auth_session_id VARCHAR(36) NOT NULL,
    bearer_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    administrator_role VARCHAR(20) NOT NULL,
    credential_version VARCHAR(100) NOT NULL,
    account_version CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    created_at DATETIME(3) NOT NULL,
    PRIMARY KEY (token_hash),
    INDEX ix_admin_device_user_bearer (user_id, bearer_hash),
    CONSTRAINT fk_admin_device_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
