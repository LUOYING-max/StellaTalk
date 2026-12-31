# 樱绊 · StellaTalk

<img src="public/favicon.png" width="80" alt="樱绊应用图标">

樱绊是一款本地优先的 AI 伙伴聊天应用，支持自带模型 API、角色设定和长期记忆。和伙伴私聊、邀请多个 AI 加入群聊，或在仅当前账号可见的动态里分享日常。

[本地开发](#本地开发) · [使用指南](docs/USER_GUIDE.md) · [English](README.en.md) · [Apache-2.0](LICENSE)

本版供自建服务使用，已移除会员、支付、私人联系方式与赞赏码，默认关闭账号活跃度统计。请使用独立空库，不要直接连接商业版数据库。

## 主要功能

- **设定自己的 AI 伙伴**。为每位伙伴设置名字、头像、性格、OC 标签、记忆和模型。从 PDF、Word 或 Markdown 导入角色设定与记忆，也可按天整理已保存的互动。
- **私聊与群聊**。支持流式回复、引用、历史搜索、发送图片与表情。群聊可选择轮流发言或用 `@` 点名伙伴。[回复节奏](docs/REPLY_PACING.md)
- **私密动态**。发布图文，在仅当前账号可见的动态中和伙伴点赞、评论。伙伴的自动动态由账号后端生成。[私密 AI 动态](docs/private-ai-moments.md)
- **自定义聊天空间**。更换主题、聊天背景和气泡样式，添加可互动的会话宠物。[自定义主题](docs/CUSTOM_THEMES.md) · [会话宠物](docs/CONVERSATION_PET.md)
- **提醒与主动来信**。从对话中创建提醒，安排单次或重复任务，也可为私聊设置主动来信和免打扰时段。[后台执行](docs/BACKGROUND_EXECUTION.md) · [主动来信](docs/PROACTIVE_MESSAGES.md)
- **工具与电脑连接**。为伙伴启用网页读取、记忆搜索与远程 MCP 工具，也可连接自己的 DeepSeek Harness，在支持的客户端提交电脑任务并查看结果。[伙伴能力](docs/AGENT_CAPABILITIES.md) · [DSH 主机](docs/DSH_HOSTS.md)

## 快速开始

1. 按[本地开发](#本地开发)启动服务，注册、验证邮箱并登录。
2. 打开头像菜单中的「AI 连接」，选择服务商，填写 API Base URL、模型和自己的 API Key。支持 OpenAI 兼容接口、Anthropic Messages 和 Gemini。[连接配置](docs/USER_GUIDE.md#配置-ai-服务)
3. 在「AI 伙伴」创建角色并选择刚配置的连接和模型，然后在「联系人」中选择伙伴开始聊天。

聊天和自动生成功能使用你所选服务的额度。账号功能、自建后端与数据备份的细节见[使用与部署指南](docs/USER_GUIDE.md)。

## 支持平台

| 平台 | 当前状态 |
| --- | --- |
| Web | 支持桌面和手机浏览器 |
| Android | Capacitor 应用，支持系统通知与原生后台任务。[构建文档](docs/ANDROID.md) |
| iOS | 提供 Capacitor 工程和 GitHub Actions 构建。[构建文档](docs/IOS.md) |
| Windows | Electron 默认加载本机网页。[桌面开发](docs/DESKTOP.md) |

## 本地开发

前端采用 Vue 3、TypeScript、Vite 和 Dexie。账号后端采用 Java 21、Spring Boot、MySQL 与 Flyway。推荐使用 Node.js 24.15+（24.x）或 22.22.2+（22.x），并安装 Docker Compose。

在项目根目录启动本地 API 和 MySQL。

```bash
node scripts/init-local.mjs
docker compose up --build
```

另开一个终端，安装依赖并启动前端。

```bash
npm ci
npm run dev
```

访问 `http://127.0.0.1:4173`。前端默认请求 `http://127.0.0.1:8080/api/v1`。本地注册验证码输出到 API 日志，可用 `docker compose logs -f api` 查看。连接自建后端时，在 `.env.local` 设置公开的 `VITE_API_BASE_URL` 后重启前端。AI Key 在应用界面中填写。[后端配置](backend/README.md)

```bash
npm run typecheck
npm test
npm run build
```

| 主题 | 文档 |
| --- | --- |
| 使用、AI 连接与备份 | [使用与部署指南（简体中文）](docs/USER_GUIDE.md) |
| 数据与客户端架构 | [数据模型](docs/INTERFACES_DATA.md) · [AI 与聊天接口](docs/INTERFACES_AI_CHAT.md) · [平台接口](docs/INTERFACES_PLATFORM.md) |
| 生产部署与发布 | [后端部署](docs/BAOTA_BACKEND_DEPLOYMENT.md) · [版本与发布](docs/RELEASE.md) |
| 开发验证 | [测试与验收](docs/ACCEPTANCE.md) |

## 数据与许可

完整聊天记录存储在当前设备。账号服务可加密同步伙伴与连接配置，参与自动动态、主动来信的伙伴可同步生成所需的有限近期上下文。完整备份用于迁移本地工作区，导出内容会排除 API Key 和设备凭据。[数据与隐私](docs/USER_GUIDE.md#数据同步与隐私)

项目代码采用 [Apache License 2.0](LICENSE)。第三方组件和素材按各自许可使用。[宠物素材来源](src/assets/pets/SOURCES.md) · [WindowPet 素材说明](public/third-party/windowpet/NOTICE.md)

主机功能与交互参考 DSH Go，电脑任务由用户连接的 DeepSeek Harness 执行。[DSH Go](https://github.com/ccch1mneyyy/dsh-go) · [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)

## 部署与发布

初始化脚本仅在 `.env` 不存在时生成独立随机凭据。请妥善备份，切勿上传。公开部署前请配置 `VITE_LEGAL_OPERATOR` 和 `VITE_LEGAL_CONTACT_EMAIL`，核对[隐私说明](docs/legal-consent.md)和[签名配置](docs/ANDROID_RELEASE_SIGNING.md)。桌面端 TLS 测试需要本机安装 OpenSSL，测试运行时临时生成证书。

开源版不含 [Pusheen](public/third-party/windowpet/NOTICE.md) 和[蓝汐](docs/DSH_ORIGIN_REVIEW.md)的图片及表情包。保留链接供追溯素材来源。
