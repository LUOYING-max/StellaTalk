# StellaTalk · 樱绊

<img src="public/favicon.png" width="80" alt="StellaTalk app icon">

StellaTalk is a local-first AI companion chat app. Connect your own model API and give each companion a personality and long-term memory. Chat one-on-one, bring several AI companions into a group, or share everyday updates in a private Moments feed.

[Local development](#local-development) · [中文](README.md) · [Apache-2.0](LICENSE)

This self-hosted edition excludes payment and membership services. Use a fresh database. Configure the public operator name and support address before serving other users.
## Features

- **Create your own companions.** Set each companion's name, avatar, personality, character tags, memory, and model. Import role notes and memories from PDF, Word, or Markdown, and turn saved interactions into daily memories.
- **Chat one-on-one or in groups.** Stream replies, quote messages, search history, and send images and stickers. Let companions take turns in a group chat or address one with `@`. [Reply pacing](docs/REPLY_PACING.md)
- **Share private Moments.** Post text and pictures, then like and comment with your companions in a feed visible only to your account. The account backend generates automatic companion posts. [Private AI Moments](docs/private-ai-moments.md)
- **Customize your chat space.** Change the theme, background, and message bubble style, and add an interactive conversation pet. [Custom themes](docs/CUSTOM_THEMES.md) · [Conversation pets](docs/CONVERSATION_PET.md)
- **Set reminders and receive proactive messages.** Create reminders from chat, schedule one-off or recurring tasks, and set quiet hours for proactive messages in one-on-one chats. [Background execution](docs/BACKGROUND_EXECUTION.md) · [Proactive messages](docs/PROACTIVE_MESSAGES.md)
- **Connect tools and your computer.** Give companions web page reading, memory search, and remote MCP tools. Connect your own DeepSeek Harness to submit computer tasks and see results on supported clients. [Companion capabilities](docs/AGENT_CAPABILITIES.md) · [DSH hosts](docs/DSH_HOSTS.md)

## Quick start

1. Start the [local services](#local-development), register, verify your email and sign in.
2. Open **AI Connections** (AI 连接) from the avatar menu. Choose a provider and enter its API base URL, a model, and your own API key. StellaTalk supports OpenAI-compatible APIs, Anthropic Messages, and Gemini. [Connection settings (Chinese)](docs/USER_GUIDE.md#配置-ai-服务)
3. Create a character under **AI Companions** (AI 伙伴) and select the connection and model you just set up. Choose the companion from **Contacts** (联系人) to start chatting.

Chat and automatic generation use your chosen provider's quota. The detailed guide covers accounts, self-hosting, and backups. [User and deployment guide (Chinese)](docs/USER_GUIDE.md)

## Platforms

| Platform | Status |
| --- | --- |
| Web | Desktop and mobile browsers |
| Android | Capacitor app with system notifications and native background tasks. [Build guide (Chinese)](docs/ANDROID.md) |
| iOS | Capacitor project with a GitHub Actions build. [Build guide (Chinese)](docs/IOS.md) |
| Windows | Electron shell for the local web app. [Guide](docs/DESKTOP.md) |

## Local development

The frontend uses Vue 3, TypeScript, Vite, and Dexie. The account backend uses Java 21, Spring Boot, MySQL, and Flyway. Use Node.js 24.15+ (24.x) or 22.22.2+ (22.x) and Docker Compose.

From the project root, start the local API and MySQL.

```bash
node scripts/init-local.mjs
docker compose up --build
```

In another terminal, install dependencies and start the frontend.

```bash
npm ci
npm run dev
```

Open `http://127.0.0.1:4173`. The frontend uses `http://127.0.0.1:8080/api/v1` by default. To retrieve the local email verification code, run `docker compose logs -f api`. To point the frontend at your own backend, set the public `VITE_API_BASE_URL` in `.env.local` and restart the frontend. Enter AI API keys in the app. [Backend configuration](backend/README.md)

```bash
npm run typecheck
npm test
npm run build
```

| Topic | Documentation |
| --- | --- |
| Usage, AI connections, and backups | [User and deployment guide (Chinese)](docs/USER_GUIDE.md) |
| Data and client architecture | [Data model](docs/INTERFACES_DATA.md) · [Chat and AI interfaces](docs/INTERFACES_AI_CHAT.md) · [Platform interfaces](docs/INTERFACES_PLATFORM.md) |
| Production and releases | [Backend deployment](docs/BAOTA_BACKEND_DEPLOYMENT.md) · [Versioning and releases](docs/RELEASE.md) |
| Development checks | [Tests and acceptance checks](docs/ACCEPTANCE.md) |

## Data and licensing

The current device holds your full chat history. The account backend can sync companion and connection settings in encrypted storage. Automatic Moments and proactive messages can sync the limited recent context they use. Full backups transfer the local workspace and exclude API keys and device credentials. [Data and privacy (Chinese)](docs/USER_GUIDE.md#数据同步与隐私)

Project code is licensed under the [Apache License 2.0](LICENSE). Third-party components and artwork are subject to their respective licenses. [Pet asset sources](src/assets/pets/SOURCES.md) · [WindowPet notice](public/third-party/windowpet/NOTICE.md)

DSH Go informed the host integration and interaction design. Computer tasks run on the DeepSeek Harness instance you connect. [DSH Go](https://github.com/ccch1mneyyy/dsh-go) · [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)

The setup script creates .env only if missing. Keep it private. Set VITE_LEGAL_OPERATOR and VITE_LEGAL_CONTACT_EMAIL for public deployments. See [deployment](docs/BAOTA_BACKEND_DEPLOYMENT.md) and [signing](docs/ANDROID_RELEASE_SIGNING.md). The desktop TLS test requires OpenSSL.

This edition excludes artwork and sticker packs for [Pusheen](public/third-party/windowpet/NOTICE.md) and [蓝汐](docs/DSH_ORIGIN_REVIEW.md). Source notes are retained for attribution.
