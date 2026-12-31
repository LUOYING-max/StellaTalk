CREATE TABLE administrator_content_catalog (
    kind VARCHAR(20) NOT NULL,
    id VARCHAR(64) NOT NULL,
    status VARCHAR(16) NOT NULL,
    revision BIGINT NOT NULL,
    payload_json MEDIUMTEXT NOT NULL,
    published_json MEDIUMTEXT,
    updated_at TIMESTAMP(6) NOT NULL,
    updated_by VARCHAR(36) NOT NULL,
    PRIMARY KEY (kind, id)
);
CREATE TABLE administrator_content_locks (
    kind VARCHAR(20) NOT NULL PRIMARY KEY
);
INSERT INTO administrator_content_locks (kind) VALUES ('personalities'), ('themes');
