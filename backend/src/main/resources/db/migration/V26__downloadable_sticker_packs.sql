-- Standalone downloadable packs never modify the existing per-character media catalog.
CREATE TABLE sticker_pack_catalog_lock (id INT NOT NULL PRIMARY KEY);
INSERT INTO sticker_pack_catalog_lock (id) VALUES (1);

CREATE TABLE sticker_packs (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    name VARCHAR(60) NOT NULL,
    description VARCHAR(300) NOT NULL,
    status VARCHAR(16) NOT NULL,
    revision BIGINT NOT NULL,
    created_at TIMESTAMP(6) NOT NULL,
    updated_at TIMESTAMP(6) NOT NULL,
    created_by VARCHAR(36) NOT NULL,
    updated_by VARCHAR(36) NOT NULL,
    INDEX ix_sticker_packs_listing (status, updated_at)
);
CREATE TABLE sticker_pack_items (
    pack_id VARCHAR(36) NOT NULL,
    id VARCHAR(36) NOT NULL,
    client_id VARCHAR(36) NOT NULL,
    name VARCHAR(60) NOT NULL,
    tags_json VARCHAR(2048) NOT NULL,
    sort_index INT NOT NULL,
    mime_type VARCHAR(32) NOT NULL,
    byte_size INT NOT NULL,
    width INT NOT NULL,
    height INT NOT NULL,
    sha256 VARCHAR(64) NOT NULL,
    content MEDIUMBLOB NOT NULL,
    PRIMARY KEY (pack_id, id),
    CONSTRAINT uq_sticker_item_upload UNIQUE (pack_id, client_id),
    CONSTRAINT uq_sticker_item_hash UNIQUE (pack_id, sha256)
);
-- Only images that have actually been published enter this immutable public store.
CREATE TABLE sticker_pack_images (
    pack_id VARCHAR(36) NOT NULL,
    sha256 VARCHAR(64) NOT NULL,
    mime_type VARCHAR(32) NOT NULL,
    content MEDIUMBLOB NOT NULL,
    PRIMARY KEY (pack_id, sha256)
);
