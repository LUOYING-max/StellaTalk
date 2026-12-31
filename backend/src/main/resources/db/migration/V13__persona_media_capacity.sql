-- A 200-item partner library can contain 37.5 MiB of inline data URLs.
-- AES-GCM plus Base64 exceeds MEDIUMTEXT's 16 MiB capacity; account quotas
-- and the route-scoped request filter continue to bound accepted data.
ALTER TABLE user_vault_entries
    MODIFY ciphertext LONGTEXT CHARACTER SET ascii COLLATE ascii_bin NULL;
