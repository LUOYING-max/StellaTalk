-- Explicit posts and durable, account-owned background interactions.
ALTER TABLE moments_posts
    ADD COLUMN author VARCHAR(8) NOT NULL DEFAULT 'ai',
    ADD COLUMN origin VARCHAR(16) NOT NULL DEFAULT 'automatic',
    ADD COLUMN body_version BIGINT NOT NULL DEFAULT 1,
    ADD COLUMN updated_at BIGINT NOT NULL DEFAULT 0;

CREATE TABLE moments_write_requests (
    owner_id VARCHAR(36) NOT NULL,
    request_id VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    post_id VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    operation VARCHAR(16) NOT NULL,
    ciphertext MEDIUMTEXT CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    created_at BIGINT NOT NULL,
    PRIMARY KEY (owner_id, request_id)
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE moments_interactions (
    owner_id VARCHAR(36) NOT NULL,
    id VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    post_id VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    persona_id VARCHAR(200) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    comment_id VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT '',
    kind VARCHAR(16) NOT NULL,
    body_version BIGINT NOT NULL,
    state VARCHAR(16) NOT NULL DEFAULT 'pending',
    attempts INT NOT NULL DEFAULT 0,
    next_attempt_at BIGINT NOT NULL,
    lease_id VARCHAR(36) NULL,
    lease_until BIGINT NOT NULL DEFAULT 0,
    created_at BIGINT NOT NULL,
    PRIMARY KEY (owner_id, id),
    UNIQUE KEY moments_interaction_trigger (owner_id, post_id, persona_id, kind, comment_id),
    INDEX moments_interaction_due (state, next_attempt_at, lease_until)
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
