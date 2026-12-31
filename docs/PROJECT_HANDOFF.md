# 项目结构

[本地运行](../README.md) · [使用指南](USER_GUIDE.md) · [服务端](../backend/README.md)

- `src/app` 和 `src/views` 包含路由及客户端界面，`src/admin` 是管理端。
- `src/core` 实现账号、AI 请求、媒体、任务和平台适配，`src/data` 包含本地数据模型与仓库。
- `backend/src` 包含 Spring Boot 应用、Flyway 迁移及服务端测试。
- `android`、`android-admin`、`ios` 和 `desktop` 提供原生工程。
- 接口说明见[数据](INTERFACES_DATA.md)、[AI 聊天](INTERFACES_AI_CHAT.md)和[平台接口](INTERFACES_PLATFORM.md)。
