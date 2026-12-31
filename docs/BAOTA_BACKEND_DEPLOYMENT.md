# 自建后端

请从[本地运行](../README.md)和[服务端配置](../backend/README.md)开始。开源版使用独立空库，不应连接已有商业版数据库。商业版的订阅迁移不随源码分发，已有库的 Flyway 历史可能不匹配。

1. 为 MySQL 创建独立数据库与服务账号。设置 `DB_URL`、`DB_USERNAME`、`DB_PASSWORD`。仅允许 API 访问数据库。
2. 使用 Java 21 构建后端，生产环境设置 `SPRING_PROFILES_ACTIVE=prod`。将独立随机的 `AUTH_CODE_PEPPER`、`VAULT_ENCRYPTION_KEY` 存入服务端秘密管理系统。后者需要 32 字节随机值的标准 Base64 编码，请单独备份。
3. 配置 `MAIL_MODE=smtp`、`SMTP_HOST`、`SMTP_PORT`、`SMTP_USERNAME`、`SMTP_PASSWORD`、`SMTP_AUTH=true`、`SMTP_STARTTLS=true` 和 `MAIL_FROM`。开发模式的验证码只可在本机日志查看。
4. 通过 HTTPS 反向代理 API。用 `CORS_ALLOWED_ORIGINS` 明确允许实际客户端来源。公开素材见[素材管理](ADMIN_MEDIA.md)。按需配置[管理员权限](ADMIN_SYSTEM.md)。
5. 前端构建时指定公开的 `VITE_API_BASE_URL`，例如 `https://api.example.org/api/v1`。配置[运营信息](legal-consent.md)，验证注册、登录、跨账号隔离与备份恢复。
