-- 只读检查：在执行 001_identity.sql 后运行。
USE stellatalk;

-- 应包含五张业务表；后端首次启动后会额外出现 flyway_schema_history。
SHOW TABLES;

-- 核对各表引擎、字符集和字段。
SELECT TABLE_NAME, ENGINE, TABLE_COLLATION
FROM information_schema.TABLES
WHERE TABLE_SCHEMA = DATABASE()
ORDER BY TABLE_NAME;

SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_KEY
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = DATABASE()
ORDER BY TABLE_NAME, ORDINAL_POSITION;

-- 注册后检查用户及资料；不查询密码摘要、验证码摘要或会话摘要。
SELECT u.id, u.username, u.email, u.email_verified_at,
       p.display_name, p.bio, p.locale, p.time_zone,
       u.created_at, p.updated_at
FROM users AS u
LEFT JOIN user_profiles AS p ON p.user_id = u.id
ORDER BY u.created_at DESC
LIMIT 20;
