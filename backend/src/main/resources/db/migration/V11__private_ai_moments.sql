-- Account-private AI timelines. Text, context, comments and media are encrypted.
CREATE TABLE moments_account_settings (
    owner_id VARCHAR(36) NOT NULL,
    timezone VARCHAR(100) NOT NULL DEFAULT 'UTC',
    updated_at BIGINT NOT NULL,
    PRIMARY KEY (owner_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE moments_policies (
    owner_id VARCHAR(36) NOT NULL,
    persona_id VARCHAR(200) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    config_version BIGINT NOT NULL,
    context_revision BIGINT NOT NULL DEFAULT 0,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    timezone_custom BOOLEAN NOT NULL DEFAULT FALSE,
    ciphertext MEDIUMTEXT CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    next_publish_at BIGINT NOT NULL,
    last_published_at BIGINT NOT NULL DEFAULT 0,
    last_manual_at BIGINT NOT NULL DEFAULT 0,
    lease_id VARCHAR(36) NULL,
    lease_until BIGINT NOT NULL DEFAULT 0,
    attempts INT NOT NULL DEFAULT 0,
    attempt_date VARCHAR(10) NOT NULL DEFAULT '',
    last_outcome VARCHAR(32) NOT NULL DEFAULT 'scheduled',
    error_message VARCHAR(300) NOT NULL DEFAULT '',
    media_status VARCHAR(32) NOT NULL DEFAULT 'text_only',
    updated_at BIGINT NOT NULL,
    PRIMARY KEY (owner_id, persona_id),
    INDEX moments_due (enabled, next_publish_at, lease_until)
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE moments_posts (
    owner_id VARCHAR(36) NOT NULL,
    id VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    persona_id VARCHAR(200) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    payload_version BIGINT NOT NULL,
    ciphertext MEDIUMTEXT CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    local_date VARCHAR(10) NOT NULL,
    slot_index INT NOT NULL,
    created_at BIGINT NOT NULL,
    read_at BIGINT NULL,
    liked BOOLEAN NOT NULL DEFAULT FALSE,
    comment_count INT NOT NULL DEFAULT 0,
    media_count INT NOT NULL DEFAULT 0,
    deleted BOOLEAN NOT NULL DEFAULT FALSE,
    PRIMARY KEY (owner_id, id),
    UNIQUE KEY moments_unique_slot (owner_id, persona_id, local_date, slot_index),
    INDEX moments_feed (owner_id, deleted, created_at, id),
    INDEX moments_persona_feed (owner_id, persona_id, deleted, created_at, id),
    INDEX moments_budget (owner_id, persona_id, created_at),
    INDEX moments_notifications (owner_id, deleted, created_at)
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
