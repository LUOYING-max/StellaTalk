-- 星语庭账号数据库初始化：在 MySQL 8.0 / 8.4 中手动执行。
-- 建议在全新的 stellatalk 数据库中执行；不删除、不覆盖已有表。
-- 表结构与 src/main/resources/db/migration/V1__identity.sql 一致。
-- 不要手动插入明文密码；注册接口负责生成 BCrypt 哈希。

CREATE DATABASE IF NOT EXISTS stellatalk
    CHARACTER SET utf8mb4
    COLLATE utf8mb4_0900_ai_ci;

USE stellatalk;

CREATE TABLE users (
    id VARCHAR(36) NOT NULL,
    username VARCHAR(32) NOT NULL,
    username_normalized VARCHAR(32) NOT NULL,
    email VARCHAR(254) NOT NULL,
    email_normalized VARCHAR(254) NOT NULL,
    password_hash VARCHAR(100) NOT NULL,
    email_verified_at DATETIME(3) NULL,
    created_at DATETIME(3) NOT NULL,
    updated_at DATETIME(3) NOT NULL,
    PRIMARY KEY (id),
    CONSTRAINT uq_users_username_normalized UNIQUE (username_normalized),
    CONSTRAINT uq_users_email_normalized UNIQUE (email_normalized)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE user_profiles (
    user_id VARCHAR(36) NOT NULL,
    display_name VARCHAR(40) NOT NULL,
    avatar MEDIUMTEXT NULL,
    bio VARCHAR(500) NOT NULL DEFAULT '',
    locale VARCHAR(35) NOT NULL DEFAULT 'zh-CN',
    time_zone VARCHAR(64) NOT NULL DEFAULT 'Asia/Shanghai',
    created_at DATETIME(3) NOT NULL,
    updated_at DATETIME(3) NOT NULL,
    PRIMARY KEY (user_id),
    CONSTRAINT fk_user_profiles_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE email_verification_codes (
    id VARCHAR(36) NOT NULL,
    user_id VARCHAR(36) NOT NULL,
    code_hash VARCHAR(64) NOT NULL,
    attempts INT NOT NULL DEFAULT 0,
    created_at DATETIME(3) NOT NULL,
    expires_at DATETIME(3) NOT NULL,
    consumed_at DATETIME(3) NULL,
    PRIMARY KEY (id),
    CONSTRAINT fk_email_verification_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
    INDEX ix_email_verification_user_created (user_id, created_at),
    INDEX ix_email_verification_expiry (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE auth_sessions (
    id VARCHAR(36) NOT NULL,
    user_id VARCHAR(36) NOT NULL,
    token_hash VARCHAR(64) NOT NULL,
    created_at DATETIME(3) NOT NULL,
    expires_at DATETIME(3) NOT NULL,
    revoked_at DATETIME(3) NULL,
    PRIMARY KEY (id),
    CONSTRAINT uq_auth_sessions_token_hash UNIQUE (token_hash),
    CONSTRAINT fk_auth_sessions_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
    INDEX ix_auth_sessions_user_expiry (user_id, expires_at),
    INDEX ix_auth_sessions_expiry (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE auth_rate_limits (
    key_hash VARCHAR(64) NOT NULL,
    operation VARCHAR(32) NOT NULL,
    window_started_at DATETIME(3) NOT NULL,
    request_count INT NOT NULL,
    PRIMARY KEY (key_hash, operation),
    INDEX ix_auth_rate_limits_window (window_started_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
