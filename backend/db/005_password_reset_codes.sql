-- 仅供未使用 Flyway 的已有数据库手动升级；已由 Flyway 管理的环境请让 V3 自动执行。
-- 与 src/main/resources/db/migration/V3__password_reset_codes.sql 一致。
USE stellatalk;

CREATE TABLE password_reset_codes (
    id VARCHAR(36) NOT NULL,
    user_id VARCHAR(36) NOT NULL,
    code_hash VARCHAR(64) NOT NULL,
    attempts INT NOT NULL DEFAULT 0,
    created_at DATETIME(3) NOT NULL,
    expires_at DATETIME(3) NOT NULL,
    consumed_at DATETIME(3) NULL,
    PRIMARY KEY (id),
    CONSTRAINT fk_password_reset_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
    INDEX ix_password_reset_user_created (user_id, created_at),
    INDEX ix_password_reset_expiry (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
