ALTER TABLE user_profiles ADD COLUMN cover MEDIUMTEXT NULL AFTER avatar;

CREATE TABLE user_companion_profiles (
    owner_id VARCHAR(36) NOT NULL,
    companion_id VARCHAR(200) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    display_name VARCHAR(100) NOT NULL,
    avatar MEDIUMTEXT NULL,
    created_at DATETIME(3) NOT NULL,
    updated_at DATETIME(3) NOT NULL,
    PRIMARY KEY (owner_id, companion_id),
    CONSTRAINT fk_user_companion_profiles_owner FOREIGN KEY (owner_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
