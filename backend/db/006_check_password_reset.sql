-- 只读检查：在 Flyway V3 或手动 V3 升级成功后运行，不输出验证码摘要或任何凭据。
USE stellatalk;

SHOW CREATE TABLE password_reset_codes;

SELECT COUNT(*) AS active_reset_codes
FROM password_reset_codes
WHERE consumed_at IS NULL AND expires_at > UTC_TIMESTAMP(3);
