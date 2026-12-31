-- Overrides are stored separately: regenerating the disk catalog never erases moderation.
CREATE TABLE builtin_media_overrides (
    pack_id VARCHAR(100) NOT NULL,
    item_id VARCHAR(120) NOT NULL,
    active BOOLEAN NOT NULL,
    hidden BOOLEAN NOT NULL,
    revision BIGINT NOT NULL,
    name VARCHAR(100),
    category VARCHAR(40),
    tags_json VARCHAR(2048),
    image_sha256 VARCHAR(64),
    updated_at TIMESTAMP(6) NOT NULL,
    updated_by VARCHAR(36) NOT NULL,
    PRIMARY KEY (pack_id, item_id)
);

-- Immutable replacements preserve already-shared image URLs after editing or hiding.
CREATE TABLE builtin_media_images (
    pack_id VARCHAR(100) NOT NULL,
    kind VARCHAR(10) NOT NULL,
    sha256 VARCHAR(64) NOT NULL,
    mime_type VARCHAR(32) NOT NULL,
    byte_size INT NOT NULL,
    width INT NOT NULL,
    height INT NOT NULL,
    content MEDIUMBLOB NOT NULL,
    PRIMARY KEY (pack_id, kind, sha256)
);

CREATE TABLE administrator_pets (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    name VARCHAR(60) NOT NULL,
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
    INDEX ix_administrator_pets_listing (status, updated_at)
);
CREATE TABLE administrator_pet_images (
    pet_id VARCHAR(36) NOT NULL,
    sha256 VARCHAR(64) NOT NULL,
    mime_type VARCHAR(32) NOT NULL,
    content MEDIUMBLOB NOT NULL,
    PRIMARY KEY (pet_id, sha256)
);
INSERT INTO administrator_media_pack_locks (pack_id) VALUES ('__pets__');
