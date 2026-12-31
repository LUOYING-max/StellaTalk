-- Manual equivalent of Flyway V4. Execute once only on a database NOT managed by Flyway.
USE stellatalk;
CREATE TABLE user_vault_entries (
    owner_id VARCHAR(36) NOT NULL,
    kind VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    entry_id VARCHAR(200) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    version BIGINT NOT NULL,
    deleted BOOLEAN NOT NULL DEFAULT FALSE,
    ciphertext MEDIUMTEXT CHARACTER SET ascii COLLATE ascii_bin NULL,
    updated_at DATETIME(3) NOT NULL,
    PRIMARY KEY (owner_id, kind, entry_id),
    CONSTRAINT fk_user_vault_entries_owner FOREIGN KEY (owner_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
