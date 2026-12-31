# 手动创建 MySQL 数据库

在 Navicat、DataGrip、MySQL Workbench 或 MySQL 命令行里执行 [`001_identity.sql`](001_identity.sql) 全部内容。脚本针对 MySQL 8.0 / 8.4，创建 `stellatalk` 数据库及五张表，不包含删库、删表或测试账号写入操作。

| 表名 | 用途 |
| --- | --- |
| `users` | 账号、唯一用户名/邮箱、BCrypt 密码摘要、邮箱验证状态 |
| `user_profiles` | 昵称、头像、简介、语言、时区 |
| `email_verification_codes` | 验证码摘要、过期时间、尝试次数、消费状态 |
| `auth_sessions` | 登录令牌摘要、有效期、撤销状态 |
| `auth_rate_limits` | 注册、登录、验证码请求的限流计数 |
| `password_reset_codes` | V3 新增：密码重置验证码摘要、过期时间、尝试次数、消费状态 |

执行完成后，可运行 [`002_check_identity.sql`](002_check_identity.sql) 只读核对表结构。创建用户请走注册接口，避免手动写入明文密码或无效摘要。

也可将现有 MySQL 账号填入被 Git 忽略的 `.cache/mysql-import.cnf`，通过脚本自动核对版本和目标库状态后导入：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File backend/scripts/import-mysql.ps1
```

脚本通过本地配置文件读取凭据，不把密码放入命令行；目标库已有表时停止，避免覆盖已有结构。

## 手动建表后首次启动

Flyway 默认管理数据库迁移。如果已经手动执行了本目录的完整建表 SQL，首次启动需要明确将现有结构标记为 V1，避免重复执行 V1 建表：

```powershell
$env:DB_URL = "jdbc:mysql://localhost:3306/stellatalk?useUnicode=true&characterEncoding=UTF-8&serverTimezone=UTC"
$env:DB_USERNAME = "你的数据库用户名"
$env:DB_PASSWORD = "你的数据库密码"
$env:SPRING_FLYWAY_BASELINE_ON_MIGRATE = "true"
$env:SPRING_FLYWAY_BASELINE_VERSION = "1"
mvn -f backend/pom.xml spring-boot:run
```

仅当五张表已按 `001_identity.sql` **完整创建且结构一致**时采用上述基线设置；不要用基线跳过部分执行或不兼容的表结构。首次启动成功后会创建 `flyway_schema_history`，后续迁移继续由 Flyway 管理。

首次启动后，停止后端，并在启动终端移除这两个一次性环境变量，再正常启动：

```powershell
Remove-Item Env:SPRING_FLYWAY_BASELINE_ON_MIGRATE
Remove-Item Env:SPRING_FLYWAY_BASELINE_VERSION
mvn -f backend/pom.xml spring-boot:run
```

如果只手动创建空数据库、没有创建业务表，则无需设置基线，直接启动，Flyway 会执行 V1 建表。两种方式选择一种即可。

## V2 资料媒体与伙伴升级

本轮保留 V1 原样，新增 `V2__profile_media_and_companions.sql`：为 `user_profiles` 增加 `cover MEDIUMTEXT NULL`，并创建 `user_companion_profiles`。伙伴表保存所属用户、伙伴本地 ID、显示名、头像和创建/更新时间，以 `(owner_id, companion_id)` 为主键，用户删除时通过外键级联删除。伙伴 ID 使用大小写敏感字符比较，防止本地 ID 被合并。

已有 Flyway V1 或 V1 基线的环境，正常启动新版后端即可自动升级至 V2。新建环境同样由 Flyway 顺序执行 V1、V2。手动完成 `001_identity.sql` 后，仍按上文基线 V1，首次启动再让 Flyway 执行 V2。

[`003_profile_media_and_companions.sql`](003_profile_media_and_companions.sql) 是同一 V2 变更的手动版本，仅供**未使用 Flyway 管理**且已经具备 V1 结构的数据库执行一次。已由 Flyway 管理的数据库不要重复执行该脚本，也不要重新设置基线来跳过迁移。升级后可执行只读脚本 [`004_check_profile_media.sql`](004_check_profile_media.sql) 核对新增结构与媒体长度；脚本不输出图片内容或任何凭据。

## V3 密码重置

`V3__password_reset_codes.sql` 新增 `password_reset_codes`，与邮箱验证码表分开，避免两类验证码互相消费。验证码同样只保存 HMAC-SHA-256 摘要，10 分钟过期、最多尝试 5 次，成功重置后原子撤销该账号的全部登录会话。未使用 Flyway 的数据库可执行手动版本 [`005_password_reset_codes.sql`](005_password_reset_codes.sql)，随后用只读脚本 [`006_check_password_reset.sql`](006_check_password_reset.sql) 核对。

升级到 V3 后共有七张业务表。用户头像、个性签名 (`bio`)、主页封面和伙伴头像保存到账号数据库。

## V4 安全云存储

`V4__encrypted_vault.sql` 新增第八张业务表 `user_vault_entries`，按 `(owner_id, kind, entry_id)` 隔离每位用户的完整伙伴（名字、头像、性格、记忆、配置）和 AI 连接/API Key。所有资料正文使用 AES-256-GCM 密文保存；明文仅存在于经过身份验证的 HTTPS 请求/恢复响应和服务端处理内存中。表里不保存加密主密钥。

已有 Flyway 数据库正常启动新版后端即可自动执行 V4。未使用 Flyway 的数据库可单独执行 [`007_encrypted_vault.sql`](007_encrypted_vault.sql) 一次。不要对已受 Flyway 管理的库重复手动执行，也不要通过重新设置基线跳过历史迁移。

部署必须在服务端配置 `VAULT_ENCRYPTION_KEY`（随机 32 字节的标准 Base64），并与数据库分开受控备份。生产环境缺少有效密钥时拒绝启动；本地环境则仅禁用云存储接口，返回 503。密钥丢失或直接更换后既有密文无法解密。表内版本与删除标记支持冲突检测，避免旧设备覆盖更新或恢复已删除内容；删除立即清除当前行密文。详见 [`../README.md`](../README.md) 的 Private Cloud Vault 配置和限制。

实际迁移与 SMTP 发送需使用你配置的数据库连接和邮箱服务验证；是否已导入以命令输出及数据库检查结果为准。

## 当前工作区导入记录（2026-10-31）

本机 MySQL 8.0.43 中已创建 `stellatalk` 数据库、五张业务表及 `flyway_schema_history`，Flyway 基线为 V1。五张业务表均为 InnoDB / utf8mb4，具有五个主键、三个唯一约束和三个外键；未插入注册用户或个人资料。

后端使用仅授权 `stellatalk.*` 的 `stellatalk_app` 本机账号，连接配置保存在被 Git 忽略的 `backend/.local/application-local.properties`。Spring Boot 已连接该库并通过 Hibernate 结构校验，未登录访问 `/api/v1/me` 返回 401，错误账号登录返回 `INVALID_CREDENTIALS`。SMTP 真实发信尚未验证，本机仍使用开发邮件模式。
