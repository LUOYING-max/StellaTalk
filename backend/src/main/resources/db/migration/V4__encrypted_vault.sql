-- Cloud vault for account-scoped encrypted persona/connection data.
-- utf8mb4_unicode_ci is supported by both MySQL 5.7 and 8.0 and matches the
-- production `users` table; utf8mb4_0900_ai_ci is MySQL 8.0-only.
-- No foreign key here: existing installations may have `users.id` with either
-- collation (production is utf8mb4_unicode_ci, local MySQL 8 is
-- utf8mb4_0900_ai_ci), and a foreign key requires an exact collation match.
-- VaultService verifies the owner exists before every read/write, so orphaned
-- rows cannot be created through the API.
CREATE TABLE user_vault_entries (
    owner_id VARCHAR(36) NOT NULL,
    kind VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    entry_id VARCHAR(200) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    version BIGINT NOT NULL,
    deleted BOOLEAN NOT NULL DEFAULT FALSE,
    ciphertext MEDIUMTEXT CHARACTER SET ascii COLLATE ascii_bin NULL,
    updated_at DATETIME(3) NOT NULL,
    PRIMARY KEY (owner_id, kind, entry_id)
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
