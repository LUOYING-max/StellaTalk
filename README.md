# <img src="public/favicon.png" width="42" alt=""> 樱绊 · StellaTalk

**简体中文** · [English](README.en.md)　|　[快速开始](#快速开始) · [界面截图](#界面截图) · [使用指南](docs/USER_GUIDE.md) · [支持平台](#支持平台) · [Apache 2.0](LICENSE)

**樱绊是一款可自托管、本地优先的 AI 伙伴聊天应用。** 你可以为每个角色设定性格和长期记忆，和一位伙伴私聊，拉上几位伙伴一起群聊，也可以在仅自己可见的动态里分享照片。

自带 API Key，支持 **OpenAI 兼容接口、Anthropic Messages 和 Gemini**。完整聊天记录保存在当前设备上，生成回复时会将所需的上下文发送给你选择的模型服务。

## 界面截图

| 私聊与会话宠物 | 伙伴主页 | 私密动态 |
| :---: | :---: | :---: |
| <a href="docs/media/readme/chat.jpg"><img src="docs/media/readme/chat.jpg" width="224" alt="樱绊私聊界面，消息区显示会话宠物"></a> | <a href="docs/media/readme/companion-profile.jpg"><img src="docs/media/readme/companion-profile.jpg" width="224" alt="樱绊 AI 伙伴主页"></a> | <a href="docs/media/readme/moments.jpg"><img src="docs/media/readme/moments.jpg" width="224" alt="樱绊私密动态时间线"></a> |

移动端界面使用虚构账号和对话演示。点击图片查看大图。

<details>
<summary>查看更多界面，包括群聊、长期记忆、角色素材和 MCP 商店</summary>

| 消息列表 | 角色群聊 | 个人资料 |
| :---: | :---: | :---: |
| [![消息列表](docs/media/readme/messages.jpg)](docs/media/readme/messages.jpg) | [![角色群聊](docs/media/readme/contacts.jpg)](docs/media/readme/contacts.jpg) | [![个人资料](docs/media/readme/profile.jpg)](docs/media/readme/profile.jpg) |
| **编辑性格** | **长期记忆** | **伙伴能力** |
| [![编辑性格](docs/media/readme/companion-editor.jpg)](docs/media/readme/companion-editor.jpg) | [![长期记忆](docs/media/readme/companion-memory.jpg)](docs/media/readme/companion-memory.jpg) | [![伙伴能力](docs/media/readme/companion-tools.jpg)](docs/media/readme/companion-tools.jpg) |
| **角色图片库** | **角色表情包** | **挑选宠物** |
| [![角色图片库](docs/media/readme/image-library.jpg)](docs/media/readme/image-library.jpg) | [![角色表情包](docs/media/readme/stickers.jpg)](docs/media/readme/stickers.jpg) | [![挑选宠物](docs/media/readme/pet-picker.jpg)](docs/media/readme/pet-picker.jpg) |
| **远程主机** | **MCP 商店** | **应用设置** |
| [![远程主机](docs/media/readme/remote-host.jpg)](docs/media/readme/remote-host.jpg) | [![MCP 商店](docs/media/readme/mcp-store.jpg)](docs/media/readme/mcp-store.jpg) | [![应用设置](docs/media/readme/settings.jpg)](docs/media/readme/settings.jpg) |

[聊天信息与会话宠物开关](docs/media/readme/chat-settings.jpg) · [聊天记录、总结与导出](docs/media/readme/chat-history-actions.jpg)

</details>

## 快速开始

准备 Git、Node.js 22.22.2+（22.x）或 24.15+（24.x）和 Docker Compose。聊天需要你自己的模型 API Key。开源版使用独立空库，请勿直接连接商业版数据库。

```bash
git clone https://github.com/LUOYING-max/StellaTalk.git
cd StellaTalk
node scripts/init-local.mjs
docker compose up -d --build
npm ci
npm run dev
```

1. 打开[本地应用](http://127.0.0.1:4173)注册账号。本地验证码会输出到 API 日志，在项目目录另开终端运行 `docker compose logs -f api` 即可查看。完成验证后登录。
2. 打开头像菜单中的「AI 连接」，选择服务商，填写 API Base URL、模型和自己的 API Key。[连接配置](docs/USER_GUIDE.md#配置-ai-服务)
3. 在「AI 伙伴」中创建角色并选择刚配置的连接和模型，保存后在伙伴列表点击聊天按钮。

聊天和自动生成功能使用你所选服务的额度。账号功能、自建后端与数据备份的细节见[使用与部署指南](docs/USER_GUIDE.md)。

## 主要功能

- **设定自己的 AI 伙伴**。为每位伙伴设置名字、头像、性格、OC 标签、记忆和模型。从 PDF、Word 或 Markdown 导入角色设定与记忆，也可按天整理已保存的互动。
- **私聊与群聊**。支持流式回复、引用、历史搜索、发送图片与表情。群聊可选择轮流发言或用 `@` 点名伙伴。[回复节奏](docs/REPLY_PACING.md)
- **私密动态**。发布图文，在仅当前账号可见的动态中和伙伴点赞、评论。伙伴的自动动态由账号后端生成。[私密 AI 动态](docs/private-ai-moments.md)
- **自定义聊天空间**。更换主题、聊天背景和气泡样式，添加可互动的会话宠物。[自定义主题](docs/CUSTOM_THEMES.md) · [会话宠物](docs/CONVERSATION_PET.md)
- **提醒与主动来信**。从对话中创建提醒，安排单次或重复任务，也可为私聊设置主动来信和免打扰时段。[后台执行](docs/BACKGROUND_EXECUTION.md) · [主动来信](docs/PROACTIVE_MESSAGES.md)
- **工具与电脑连接**。为伙伴启用网页读取、记忆搜索与远程 MCP 工具，也可连接自己的 DeepSeek Harness，在支持的客户端提交电脑任务并查看结果。[伙伴能力](docs/AGENT_CAPABILITIES.md) · [DSH 主机](docs/DSH_HOSTS.md)

## 支持平台

| 平台 | 当前状态 |
| --- | --- |
| Web | 支持桌面和手机浏览器 |
| Android | Capacitor 应用，支持系统通知与原生后台任务。[构建文档](docs/ANDROID.md) |
| iOS | 提供 Capacitor 工程和 GitHub Actions 构建。[构建文档](docs/IOS.md) |
| Windows | Electron 默认加载本机网页。[桌面开发](docs/DESKTOP.md) |

## 本地开发

前端使用 Vue 3、TypeScript、Vite 和 Dexie。Docker Compose 启动 Java 21 / Spring Boot 后端和 MySQL，数据库迁移由 Flyway 管理。

默认 API 地址为 `http://127.0.0.1:8080/api/v1`。连接其他后端时，在 `.env.local` 设置 `VITE_API_BASE_URL` 后重启前端。模型密钥在应用内填写。[后端配置](backend/README.md)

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

## 参与贡献

欢迎[提交 Issue](https://github.com/LUOYING-max/StellaTalk/issues)，请附上使用平台、复现步骤和预期结果。上传日志或截图前请移除密钥和私人对话。提交代码时，请先 Fork 仓库，再向 `stella` 分支发起 Pull Request。

## 数据与许可

完整聊天记录存储在当前设备。账号服务可加密同步伙伴与连接配置，参与自动动态、主动来信的伙伴可同步生成所需的有限近期上下文。完整备份用于迁移本地工作区，导出内容会排除 API Key 和设备凭据。[数据与隐私](docs/USER_GUIDE.md#数据同步与隐私)

项目代码采用 [Apache License 2.0](LICENSE)。第三方组件和素材按各自许可使用。[宠物素材来源](src/assets/pets/SOURCES.md) · [WindowPet 素材说明](public/third-party/windowpet/NOTICE.md)

主机功能与交互参考 DSH Go，电脑任务由用户连接的 DeepSeek Harness 执行。[DSH Go](https://github.com/ccch1mneyyy/dsh-go) · [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)

## 部署与发布

本版已移除会员、支付、私人联系方式与赞赏码，默认关闭账号活跃度统计。

初始化脚本仅在 `.env` 不存在时生成独立随机凭据。请妥善备份，切勿上传。公开部署前请配置 `VITE_LEGAL_OPERATOR` 和 `VITE_LEGAL_CONTACT_EMAIL`，核对[隐私说明](docs/legal-consent.md)和[签名配置](docs/ANDROID_RELEASE_SIGNING.md)。桌面端 TLS 测试需要本机安装 OpenSSL，测试运行时临时生成证书。

开源版不含 [Pusheen](public/third-party/windowpet/NOTICE.md) 和[蓝汐](docs/DSH_ORIGIN_REVIEW.md)的图片及表情包。保留链接供追溯素材来源。
