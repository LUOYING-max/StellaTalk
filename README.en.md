# <img src="public/favicon.png" width="42" alt=""> StellaTalk · 樱绊

[简体中文](README.md) · **English**　|　[Quick start](#quick-start) · [Screenshots](#screenshots) · [Platforms](#platforms) · [Apache 2.0](LICENSE)

**StellaTalk is a self-hosted, local-first AI companion chat app.** Create characters with their own personalities and long-term memories. Chat one-on-one, bring several characters into a group, or share photos in a private Moments feed.

Bring your own model via an **OpenAI-compatible API, Anthropic Messages, or Gemini**. Full chat history stays on your device. Your chosen provider receives the context it needs to generate replies.

## Screenshots

| Chat and conversation pet | Companion profile | Private Moments |
| :---: | :---: | :---: |
| <a href="docs/media/readme/chat.jpg"><img src="docs/media/readme/chat.jpg" width="224" alt="One-on-one chat with a conversation pet in the message area"></a> | <a href="docs/media/readme/companion-profile.jpg"><img src="docs/media/readme/companion-profile.jpg" width="224" alt="An AI companion's profile in StellaTalk"></a> | <a href="docs/media/readme/moments.jpg"><img src="docs/media/readme/moments.jpg" width="224" alt="Private Moments feed in StellaTalk"></a> |

Mobile views in Simplified Chinese with fictional profiles and conversations. Select an image to enlarge it.

<details>
<summary>More screenshots, including group chat, memory, character art, and the MCP store</summary>

| Messages | Group chats | Personal profile |
| :---: | :---: | :---: |
| [![Messages](docs/media/readme/messages.jpg)](docs/media/readme/messages.jpg) | [![Group chats](docs/media/readme/contacts.jpg)](docs/media/readme/contacts.jpg) | [![Personal profile](docs/media/readme/profile.jpg)](docs/media/readme/profile.jpg) |
| **Personality editor** | **Long-term memory** | **Companion capabilities** |
| [![Personality editor](docs/media/readme/companion-editor.jpg)](docs/media/readme/companion-editor.jpg) | [![Long-term memory](docs/media/readme/companion-memory.jpg)](docs/media/readme/companion-memory.jpg) | [![Companion capabilities](docs/media/readme/companion-tools.jpg)](docs/media/readme/companion-tools.jpg) |
| **Character image library** | **Character stickers** | **Pet picker** |
| [![Character image library](docs/media/readme/image-library.jpg)](docs/media/readme/image-library.jpg) | [![Character stickers](docs/media/readme/stickers.jpg)](docs/media/readme/stickers.jpg) | [![Pet picker](docs/media/readme/pet-picker.jpg)](docs/media/readme/pet-picker.jpg) |
| **Remote hosts** | **MCP store** | **App settings** |
| [![Remote hosts](docs/media/readme/remote-host.jpg)](docs/media/readme/remote-host.jpg) | [![MCP store](docs/media/readme/mcp-store.jpg)](docs/media/readme/mcp-store.jpg) | [![App settings](docs/media/readme/settings.jpg)](docs/media/readme/settings.jpg) |

[Chat details and pet controls](docs/media/readme/chat-settings.jpg) · [Chat history, summaries, and export](docs/media/readme/chat-history-actions.jpg)

</details>

## Quick start

You'll need Git, Node.js 22.22.2+ (22.x) or 24.15+ (24.x), Docker Compose, and a model API key for chat. Use a fresh database for this self-hosted edition.

```bash
git clone https://github.com/LUOYING-max/StellaTalk.git
cd StellaTalk
node scripts/init-local.mjs
docker compose up -d --build
npm ci
npm run dev
```

1. Open [StellaTalk](http://127.0.0.1:4173) and register. The local API prints the verification code to its logs. In another terminal in the project directory, run `docker compose logs -f api` to retrieve it. Verify your email and sign in.
2. Open **AI Connections** (AI 连接) from the avatar menu. Choose a provider and enter its API base URL, a model, and your own API key. [Connection settings (Chinese)](docs/USER_GUIDE.md#配置-ai-服务)
3. Create a character under **AI Companions** (AI 伙伴) and select the connection and model you just set up. Save the character and use the chat button in the companion list.

Chat and automatic generation use your chosen provider's quota. The detailed guide covers accounts, self-hosting, and backups. [User and deployment guide (Chinese)](docs/USER_GUIDE.md)

## Features

- **Create your own companions.** Set each companion's name, avatar, personality, character tags, memory, and model. Import role notes and memories from PDF, Word, or Markdown, and turn saved interactions into daily memories.
- **Chat one-on-one or in groups.** Stream replies, quote messages, search history, and send images and stickers. Let companions take turns in a group chat or address one with `@`. [Reply pacing](docs/REPLY_PACING.md)
- **Share private Moments.** Post text and pictures, then like and comment with your companions in a feed visible only to your account. The account backend generates automatic companion posts. [Private AI Moments](docs/private-ai-moments.md)
- **Customize your chat space.** Change the theme, background, and message bubble style, and add an interactive conversation pet. [Custom themes](docs/CUSTOM_THEMES.md) · [Conversation pets](docs/CONVERSATION_PET.md)
- **Set reminders and receive proactive messages.** Create reminders from chat, schedule one-off or recurring tasks, and set quiet hours for proactive messages in one-on-one chats. [Background execution](docs/BACKGROUND_EXECUTION.md) · [Proactive messages](docs/PROACTIVE_MESSAGES.md)
- **Connect tools and your computer.** Give companions web page reading, memory search, and remote MCP tools. Connect your own DeepSeek Harness to submit computer tasks and see results on supported clients. [Companion capabilities](docs/AGENT_CAPABILITIES.md) · [DSH hosts](docs/DSH_HOSTS.md)

## Platforms

| Platform | Status |
| --- | --- |
| Web | Desktop and mobile browsers |
| Android | Capacitor app with system notifications and native background tasks. [Build guide (Chinese)](docs/ANDROID.md) |
| iOS | Capacitor project with a GitHub Actions build. [Build guide (Chinese)](docs/IOS.md) |
| Windows | Electron shell for the local web app. [Guide](docs/DESKTOP.md) |

## Local development

The frontend uses Vue 3, TypeScript, Vite, and Dexie. Docker Compose starts the Java 21 / Spring Boot API and MySQL. Flyway manages database migrations.

The default API URL is `http://127.0.0.1:8080/api/v1`. To connect to a different backend, set `VITE_API_BASE_URL` in `.env.local` and restart the frontend. Enter model keys in the app. [Backend configuration](backend/README.md)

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

## Contributing

[Report an issue](https://github.com/LUOYING-max/StellaTalk/issues) with your platform, steps to reproduce, and expected behavior. Remove keys and personal conversations from logs and screenshots. For code changes, fork the repository and open a pull request against `stella`.

## Data and licensing

The current device holds your full chat history. The account backend can sync companion and connection settings in encrypted storage. Automatic Moments and proactive messages can sync the limited recent context they use. Full backups transfer the local workspace and exclude API keys and device credentials. [Data and privacy (Chinese)](docs/USER_GUIDE.md#数据同步与隐私)

Project code is licensed under the [Apache License 2.0](LICENSE). Third-party components and artwork are subject to their respective licenses. [Pet asset sources](src/assets/pets/SOURCES.md) · [WindowPet notice](public/third-party/windowpet/NOTICE.md)

DSH Go informed the host integration and interaction design. Computer tasks run on the DeepSeek Harness instance you connect. [DSH Go](https://github.com/ccch1mneyyy/dsh-go) · [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)

## Deployment and releases

This edition excludes membership and payment services. Activity tracking is off by default. The setup script only creates `.env` if it is missing. Keep it private. Set `VITE_LEGAL_OPERATOR` and `VITE_LEGAL_CONTACT_EMAIL` for public deployments. See [deployment](docs/BAOTA_BACKEND_DEPLOYMENT.md) and [signing](docs/ANDROID_RELEASE_SIGNING.md). The desktop TLS test requires OpenSSL.

This edition excludes artwork and sticker packs for [Pusheen](public/third-party/windowpet/NOTICE.md) and [蓝汐](docs/DSH_ORIGIN_REVIEW.md). Source notes are retained for attribution.
