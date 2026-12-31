CREATE TABLE admin_memberships (
    user_id VARCHAR(36) NOT NULL,
    access_key_hash VARCHAR(100) NOT NULL,
    credential_version VARCHAR(36) NOT NULL,
    granted_by VARCHAR(36) NOT NULL,
    granted_at DATETIME(3) NOT NULL,
    PRIMARY KEY (user_id),
    CONSTRAINT fk_admin_memberships_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT fk_admin_memberships_granted_by FOREIGN KEY (granted_by) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
