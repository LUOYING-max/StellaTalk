CREATE TABLE announcements (
    id VARCHAR(36) NOT NULL,
    title VARCHAR(100) NOT NULL,
    content TEXT NOT NULL,
    level VARCHAR(16) NOT NULL,
    action_label VARCHAR(30) NULL,
    action_url VARCHAR(2048) NULL,
    published BOOLEAN NOT NULL DEFAULT FALSE,
    publication_version BIGINT NOT NULL DEFAULT 0,
    published_at DATETIME(3) NULL,
    created_at DATETIME(3) NOT NULL,
    updated_at DATETIME(3) NOT NULL,
    created_by VARCHAR(36) NOT NULL,
    updated_by VARCHAR(36) NOT NULL,
    PRIMARY KEY (id),
    INDEX ix_announcements_published (published, published_at, id),
    INDEX ix_announcements_created (created_at, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE announcement_reads (
    user_id VARCHAR(36) NOT NULL,
    announcement_id VARCHAR(36) NOT NULL,
    publication_version BIGINT NOT NULL,
    read_at DATETIME(3) NOT NULL,
    PRIMARY KEY (user_id, announcement_id),
    INDEX ix_announcement_reads_announcement (announcement_id),
    CONSTRAINT fk_announcement_reads_announcement FOREIGN KEY (announcement_id)
        REFERENCES announcements (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
