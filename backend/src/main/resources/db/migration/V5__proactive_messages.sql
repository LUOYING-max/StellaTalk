-- Random proactive messages. Private policy/context and message payloads are encrypted.
-- Match the V4 owner convention without a collation-sensitive users foreign key.
CREATE TABLE proactive_policies (
    owner_id VARCHAR(36) NOT NULL,
    conversation_id VARCHAR(200) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    config_version BIGINT NOT NULL,
    activity_revision BIGINT NOT NULL DEFAULT 0,
    enabled BOOLEAN NOT NULL DEFAULT FALSE,
    ciphertext MEDIUMTEXT CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    next_check_at BIGINT NOT NULL,
    last_user_message_at BIGINT NOT NULL DEFAULT 0,
    busy_until BIGINT NOT NULL DEFAULT 0,
    last_sent_at BIGINT NOT NULL DEFAULT 0,
    last_roll INT NULL,
    last_outcome VARCHAR(32) NOT NULL DEFAULT 'disabled',
    last_checked_at BIGINT NOT NULL DEFAULT 0,
    error_message VARCHAR(300) NOT NULL DEFAULT '',
    sent_local_date VARCHAR(10) NOT NULL DEFAULT '',
    sent_today INT NOT NULL DEFAULT 0,
    last_manual_at BIGINT NOT NULL DEFAULT 0,
    lease_id VARCHAR(36) NULL,
    lease_until BIGINT NOT NULL DEFAULT 0,
    updated_at BIGINT NOT NULL,
    PRIMARY KEY (owner_id, conversation_id),
    INDEX proactive_due (enabled, next_check_at, lease_until)
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE proactive_inbox (
    owner_id VARCHAR(36) NOT NULL,
    id VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    conversation_id VARCHAR(200) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    created_at BIGINT NOT NULL,
    read_at BIGINT NULL,
    ciphertext MEDIUMTEXT CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    PRIMARY KEY (owner_id, id),
    INDEX proactive_inbox_order (owner_id, created_at, id),
    INDEX proactive_unread (owner_id, conversation_id, read_at)
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
