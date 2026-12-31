CREATE TABLE administrator_media (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    pack_id VARCHAR(100) NOT NULL,
    kind VARCHAR(10) NOT NULL,
    name VARCHAR(100) NOT NULL,
    category VARCHAR(40) NOT NULL,
    tags_json VARCHAR(2048) NOT NULL,
    status VARCHAR(16) NOT NULL,
    revision BIGINT NOT NULL,
    mime_type VARCHAR(32) NOT NULL,
    byte_size INT NOT NULL,
    width INT NOT NULL,
    height INT NOT NULL,
    sha256 VARCHAR(64) NOT NULL,
    content MEDIUMBLOB NOT NULL,
    created_at TIMESTAMP(6) NOT NULL,
    updated_at TIMESTAMP(6) NOT NULL,
    created_by VARCHAR(36) NOT NULL,
    updated_by VARCHAR(36) NOT NULL,
    CONSTRAINT uq_administrator_media_hash UNIQUE (pack_id, kind, sha256),
    INDEX ix_administrator_media_listing (updated_at, id),
    INDEX ix_administrator_media_public (status, pack_id)
);

-- Serializes per-pack quotas/publication, including first inserts, across instances.
CREATE TABLE administrator_media_pack_locks (
    pack_id VARCHAR(100) NOT NULL PRIMARY KEY
);
INSERT INTO administrator_media_pack_locks (pack_id) VALUES
('__catalog__'),
('character-dusk-star'), ('character-crystal-cat'),
('character-frost-dragon'), ('character-crimson-moon'), ('character-snowbell'),
('character-silver-cross'), ('character-jade-rose'), ('character-amber-bloom'),
('character-ruby-hood'), ('character-maple-witch'), ('character-neon-chime'),
('character-violet-aria'), ('character-midnight-paw');
