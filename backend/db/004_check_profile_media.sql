-- 只读检查：在 Flyway V2 或手动 V2 升级成功后运行，不输出图片内容或密钥。
USE stellatalk;

SHOW CREATE TABLE user_companion_profiles;

SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLLATION_NAME
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = DATABASE()
  AND (TABLE_NAME = 'user_companion_profiles'
       OR (TABLE_NAME = 'user_profiles' AND COLUMN_NAME IN ('avatar', 'cover', 'bio')))
ORDER BY TABLE_NAME, ORDINAL_POSITION;

SELECT user_id, display_name, CHAR_LENGTH(bio) AS signature_length,
       OCTET_LENGTH(avatar) AS avatar_bytes, OCTET_LENGTH(cover) AS cover_bytes, updated_at
FROM user_profiles
ORDER BY updated_at DESC
LIMIT 20;

SELECT owner_id, companion_id, display_name, OCTET_LENGTH(avatar) AS avatar_bytes, created_at, updated_at
FROM user_companion_profiles
ORDER BY owner_id, created_at, companion_id
LIMIT 50;
