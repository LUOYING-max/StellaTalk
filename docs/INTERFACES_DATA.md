# 数据模型、本地仓库与工作区接口

本文面向后端对接工程师，按当前源码记录本地数据契约。核对日期：2026-10-26。

总览见[项目结构与交接说明](PROJECT_HANDOFF.md)；尚未实现的 HTTP / SSE 方案见[后端对接草案](BACKEND_INTEGRATION.md)。

## 1. 范围与调用边界

- **本文的 `repository.*`、`useWorkspaceStore()`、Dexie 表和校验器都是前端进程内 TypeScript 接口，不是已经部署的 HTTP API。** 当前数据保存在本机 IndexedDB；不能把以下方法名直接当作服务端路由。
- 模型定义：`src/data/models/index.ts`。持久化与索引：`src/data/db/index.ts`。业务读写：`src/data/repositories/index.ts`。校验/备份：`src/data/repositories/validation.ts`。旧版转换：`src/data/repositories/migration.ts`。Pinia 工作区：`src/stores/workspace.ts`。
- 若增加服务端，需另行设计登录、所有权、鉴权、网络请求/响应、分页游标编码、并发版本/幂等策略。本地模型当前没有 `userId`、`tenantId`、删除标记或服务端版本字段；本说明不虚构这些字段或接口。
- 默认数据库名 `stellatalk`，当前 **Dexie schema version = 4**；业务 JSON **备份 version = 3**（兼容导入 v2），二者独立，不能混用。
- `number` 时间字段使用 Unix 毫秒。通常业务校验接受有限非负整数 `0..8.64e15`；分页/认领参数另要求安全整数。时间没有统一转为 ISO 字符串。`uid()` 调用 `crypto.randomUUID()`；外部传入 ID 的业务校验并不强制 UUID 格式。
- `?` 表示 TS 可省略；JSON 应省略未设置字段，不用 `null` 代替。校验拒绝大部分 `null`。`Persona.memory?` 在 TS 中可选，但经过仓库/备份校验后缺省会补 `""`。
- 各 `save*` 是完整实体的新增/覆盖（`put`），除 `setSettings(Partial<AppSettings>)` 等专用方法外，不是 PATCH。调用者通常负责 `createdAt`/`updatedAt`；仓库没有统一自动更新时间。

## 2. 完整共享类型

以下代码直接摘录 `src/data/models/index.ts`，包含所有当前字段、枚举、运行时传输类型与导出辅助函数。`CredentialRecord` 是本机凭据存储格式；`TokenUsage`、`CompletionChunk`、`ChatRequest`、`ProviderHealth`、`SafeError` 不是 IndexedDB 表。

```ts
export type ProviderType = "openai" | "anthropic" | "gemini";
export interface AiConnection {
  id: string;
  providerType: ProviderType;
  displayName: string;
  baseUrl: string;
  apiKeyRef: string;
  defaultModel: string;
  enabled: boolean;
  requestTimeoutMs: number;
  maxRetries: number;
  allowLocalHttp?: boolean;
  supportsImages?: boolean;
  createdAt: number;
  updatedAt: number;
}
export interface CredentialRecord {
  id: string;
  ciphertext: string;
  salt: string;
  iv: string;
  kdfParams: { iterations: number; hash: string };
  algorithmVersion: number;
}
export interface Persona {
  id: string;
  name: string;
  avatar: string;
  description: string;
  systemPrompt: string;
  // 独立于会话历史的长期记忆，兼容尚未包含此字段的本地角色。
  memory?: string;
  connectionId: string;
  model: string;
  temperature: number;
  maxOutputTokens: number;
  memoryEnabled: boolean;
  voice?: {
    enabled: boolean;
    connectionId: string;
    model: string;
    voice: string;
    speed: number;
  };
  createdAt: number;
  updatedAt: number;
}
export type ConversationKind = "private" | "group";
export interface Conversation {
  id: string;
  kind: ConversationKind;
  title: string;
  personaId?: string;
  spaceId?: string;
  summary?: string;
  chatBackground?: string;
  pinnedAt?: number;
  unread?: boolean;
  lastMessageAt: number;
  createdAt: number;
}
export interface Space {
  id: string;
  name: string;
  description: string;
  icon: string;
  color: string;
  groupPrompt: string;
  turnPolicy: "round_robin" | "moderator" | "mention";
  maxRounds: number;
  maxCalls: number;
  maxOutputTokens?: number; // 仅兼容旧数据；执行时忽略，保存和备份时移除
  createdAt: number;
  updatedAt: number;
}
export interface SpaceMember {
  spaceId: string;
  personaId: string;
  sortOrder: number;
  isModerator: boolean;
}
export type MessageStatus =
  "sending" | "streaming" | "sent" | "failed" | "cancelled";
export interface MessageReplyReference {
  messageId: string;
  senderName: string;
  content: string;
}
export interface MessageAttachment {
  id: string;
  kind: "image" | "sticker" | "audio";
  name: string;
  mimeType: string;
  size: number;
  width?: number;
  height?: number;
  durationMs?: number;
}
export interface MediaRecord {
  id: string;
  blob: Blob;
  mimeType: string;
  size: number;
  name: string;
  width?: number;
  height?: number;
  durationMs?: number;
  sha256?: string;
  createdAt: number;
}
export interface Sticker {
  id: string;
  mediaId: string;
  name: string;
  createdAt: number;
  lastUsedAt?: number;
}
export interface Message {
  id: string;
  conversationId: string;
  senderType: "user" | "assistant" | "system";
  senderPersonaId?: string;
  // 助理回复对应的原始用户消息，独立于展示用的引用快照。
  promptMessageId?: string;
  content: string;
  attachments?: MessageAttachment[];
  replyTo?: MessageReplyReference;
  // 提及用稳定角色 ID 保存，展示仍使用消息中的 @姓名。
  mentionPersonaIds?: string[];
  status: MessageStatus;
  providerType?: string;
  model?: string;
  promptTokens?: number;
  completionTokens?: number;
  createdAt: number;
  completedAt?: number;
  errorCode?: string;
  errorMessage?: string;
  durationMs?: number;
}
export interface Schedule {
  id: string;
  name: string;
  enabled: boolean;
  scheduleType: "once" | "daily" | "weekly";
  localTime: string;
  weekdays: number[];
  nextRunAt: number;
  timezone: string;
  targetType: "persona" | "space";
  targetId: string;
  prompt: string;
  notificationEnabled: boolean;
  missedPolicy: "skip" | "latest";
  createdAt: number;
  updatedAt: number;
}
export interface ScheduleRun {
  id: string;
  scheduleId: string;
  scheduledFor: number;
  startedAt: number;
  finishedAt?: number;
  status: "pending" | "running" | "success" | "failed" | "skipped";
  conversationId?: string;
  errorCode?: string;
  errorMessage?: string;
  leaseExpiresAt: number;
  retryOf?: string;
}
export interface Setting {
  key: string;
  value: unknown;
}
// 统一主题值，供设置、备份校验与旧数据迁移共用。
export const APP_THEMES = [
  "light",
  "dark",
  "starry",
  "sakura",
  "system",
] as const;
export type AppTheme = (typeof APP_THEMES)[number];
export function isAppTheme(value: unknown): value is AppTheme {
  return (
    typeof value === "string" && APP_THEMES.some((theme) => theme === value)
  );
}
export interface AppSettings {
  theme: AppTheme;
  userAvatar: string;
  userCover: string;
  userName: string;
  userSignature: string;
  historyEnabled: boolean;
  enterToSend: boolean;
  cancelWhenHidden: boolean;
}
export const DEFAULT_USER_SIGNATURE = "云间灵玉宇，千念筑一城";
export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
}
export interface CompletionChunk {
  content: string;
  usage?: TokenUsage;
  done?: boolean;
}
export interface ChatRequest {
  model: string;
  messages: {
    role: "system" | "user" | "assistant";
    content:
      | string
      | (
          | { type: "text"; text: string }
          | { type: "image_url"; image_url: { url: string } }
        )[];
  }[];
  temperature: number;
  maxOutputTokens: number;
}
export interface ProviderHealth {
  ok: boolean;
  latencyMs: number;
  models: string[];
  message: string;
}
export interface SafeError {
  code: string;
  safeMessage: string;
  retryable: boolean;
  httpStatus?: number;
  diagnosticId?: string;
  providerRequestId?: string;
}
export const uid = () => crypto.randomUUID();
```

## 3. 数据库、字段校验与关联

### 3.1 表、主键与全部索引

来源：`src/data/db/index.ts`，`StellaDatabase extends Dexie`；构造签名 `constructor(name = "stellatalk")`，导出单例 `db = new StellaDatabase()`。

| 表属性 | 实体 | 主键 | v4 有效二级索引 |
| --- | --- | --- | --- |
| `ai_connections` | `AiConnection` | `id` | 无 |
| `credentials` | `CredentialRecord` | `id` | 无 |
| `personas` | `Persona` | `id` | `connectionId` |
| `conversations` | `Conversation` | `id` | `lastMessageAt`、`personaId`、`spaceId` |
| `spaces` | `Space` | `id` | 无 |
| `space_members` | `SpaceMember` | 复合 `[spaceId+personaId]`，键类型 `[string, string]` | `spaceId`、`personaId` |
| `messages` | `Message` | `id` | `[conversationId+createdAt]`、`[conversationId+createdAt+id]`、`conversationId`、`senderPersonaId`、`status` |
| `schedules` | `Schedule` | `id` | `nextRunAt`、`[targetType+targetId]` |
| `schedule_runs` | `ScheduleRun` | `id` | **唯一** `[scheduleId+scheduledFor]`（Dexie `&`）、`scheduleId`、`conversationId`、`status`、`leaseExpiresAt` |
| `settings` | `Setting` | `key` | 无 |
| `media` | `MediaRecord` | `id` | `sha256`、`createdAt`、`mimeType` |
| `stickers` | `Sticker` | `id` | `mediaId`、`createdAt`、`lastUsedAt` |

所有主键均无自增；除表中标明的运行时点索引外，二级索引没有数据库唯一约束。`personaId`/`spaceId` 的单会话规则由事务与初始化合并实现，不能等同于已经存在唯一 SQL 约束。v2 升级为旧会话补 `lastMessageAt = createdAt`（仅当原值不是有限数）；v3 增加稳定消息复合索引；v4 新增独立 Blob 媒体表和表情收藏表，不改写旧消息。

### 3.2 校验基本语义

来源：`src/data/repositories/validation.ts`，`shapes` / `validateRecord<T>()`。

- 字符串长度使用 JS `string.length`，不是字节数、Unicode 字符数或 token 数；除用户名、URL 等特殊逻辑外，不自动 trim。
- 通用 ID：字符串 1..200；通用时间/计数 `number()`：有限整数 0..8.64e15。下表未单列的 `createdAt`/`updatedAt` 均采用该规则，且无 `updatedAt >= createdAt` 的附加约束。
- `validateRecord(name, input, strict = true)` 只接受普通对象（原型必须为 `Object.prototype`，拒绝数组/null）。`strict=true` 拒绝未知字段；`false` 忽略未知字段并按 `shapes` 白名单重建对象，**不会**把未知属性写回。
- 普通仓库实体保存使用 `strict=false`；备份导入逐条使用默认严格模式；设置合并也严格。TS 类型泛型本身不参与运行时验证，实际规则由 `name` 决定。
- 兼容补值：缺少 `settings.userSignature` → `DEFAULT_USER_SIGNATURE`；缺少 `settings.userName` → `"我"`；缺少 `settings.userAvatar`/`userCover` → `""`；缺少 `personas.memory` → `""`；缺少 `personas.memoryEnabled` → `true`。其余必填字段不会通用补默认值。
- 旧 `Conversation.kind = "task_run"` 仅在恰好存在 `personaId` 或 `spaceId` 之一时转换成 `private` / `group`，不是当前 `ConversationKind` 枚举成员。
- `invalid(message): never` 抛普通 `Error("本地数据校验失败：" + message)`；数据库异常/唯一冲突也会 reject。不是 HTTP 状态码或统一后端响应对象。

### 3.3 各实体字段约束

完整类型见第 2 节，下表补充实际运行时约束。分组字段具有同一约束，不表示字段被省略。

| 实体 | 字段 | 当前约束/含义 |
| --- | --- | --- |
| `AiConnection` | `id`, `apiKeyRef` | ID 1..200；不同连接不能共享 `apiKeyRef`，已有连接不能更换其 `apiKeyRef` |
| | `providerType` | `openai` / `anthropic` / `gemini`，是协议分类，不是供应商品牌枚举 |
| | `displayName`, `baseUrl`, `defaultModel` | 长度分别 1..100、1..2048、0..200；允许空默认模型保存，但聊天配置检查要求最终模型非空 |
| | `enabled`, `allowLocalHttp?`, `supportsImages?` | boolean；allowLocalHttp 缺省不放行 HTTP；supportsImages 新连接及缺字段的旧配置默认 true，明确保存的 false 保持关闭 |
| | `requestTimeoutMs`, `maxRetries` | 整数 1000..3,600,000 毫秒；整数 0..5 |
| | `createdAt`, `updatedAt` | 通用非负整数时间 |
| `CredentialRecord` | `id`, `ciphertext`, `salt`, `iv`, `kdfParams.iterations`, `kdfParams.hash`, `algorithmVersion` | 全部必填，精确 TS 类型见第 2 节；不在业务 `shapes` 中、不由备份校验/导出。当前 Web 持久化写 `algorithmVersion: 2`、`salt: ""`、`kdfParams: { iterations: 0, hash: "device-key" }`，`ciphertext`/`iv` 为 base64；`id = apiKeyRef` |
| `Persona` | `id`, `name` | ID；名称 1..100 |
| | `avatar`, `description`, `systemPrompt`, `memory?` | 头像规则见下；描述 0..2000；提示词/长期记忆各 0..100,000；缺失 memory 补空字符串 |
| | `connectionId`, `model` | 各 0..200；空连接允许保存，非空必须存在；模型空时聊天回退连接 `defaultModel` |
| | `temperature`, `maxOutputTokens` | 有限数 0..2（可小数）；整数 1..1,000,000 |
| | `memoryEnabled`, `createdAt`, `updatedAt` | boolean（旧数据缺省 true）；两个通用时间 |
| | `voice?` | 可选语音配置对象，enabled 为 boolean，connectionId/model/voice 各最多200字符，speed 为0.25..4有限数；非空语音连接必须存在。当前预留数据契约，不代表语音服务已经启用 |
| `Conversation` | `id`, `kind`, `title` | ID；`private` / `group`；标题 1..500 |
| | `personaId?`, `spaceId?` | ID；私聊必须且仅引用角色，群聊必须且仅引用空间 |
| | `summary?`, `chatBackground?` | 摘要 0..100,000；背景用封面规则，空字符串表示无自定义图 |
| | `pinnedAt?`, `unread?`, `lastMessageAt`, `createdAt` | 置顶时间为通用数；未读 boolean；最近消息时间/创建时间为通用数；没有 `updatedAt` 字段 |
| `Space` | `id`, `name`, `description`, `icon`, `color`, `groupPrompt` | ID；名称 1..100；描述 0..2000；icon 用头像规则；color 0..100（当前不强制 hex）；群规则 0..100,000 |
| | `turnPolicy` | `round_robin` / `moderator` / `mention` |
| | `maxRounds`, `maxCalls` | 整数 1..20、1..100；不限制群聊总输出 Token，单次输出沿用角色设置；旧 `maxOutputTokens` 可读取但会在保存和备份时移除 |
| | `createdAt`, `updatedAt` | 通用时间 |
| `SpaceMember` | `spaceId`, `personaId`, `sortOrder`, `isModerator` | 两个 ID；排序整数 0..1000；主持人 boolean；同空间角色不能重复，同空间最多一位主持人，允许零成员/零主持人保存 |
| `Message` | `id`, `conversationId`, `senderType` | 两个 ID；发送者 `user` / `assistant` / `system` |
| | `senderPersonaId?`, `promptMessageId?` | ID；前者角色必须存在；后者仅 assistant 可用，指向原始用户提问，不是引用展示快照 |
| | `content`, `replyTo?`, `mentionPersonaIds?` | 正文 0..2,000,000；replyTo 见下；提及数组最多 100 个，元素为 ID，不能重复 |
| | `attachments?` | 最多10个附件元数据，id 不重复，kind 为 image/sticker/audio，name 1..255，mimeType 与实际媒体一致，size 为实际字节数；UI/发送层当前最多4张图片或表情 |
| | `status` | `sending` / `streaming` / `sent` / `failed` / `cancelled` |
| | `providerType?`, `model?` | 普通字符串 0..100、0..200；消息的 providerType **没有**连接协议枚举限制 |
| | `promptTokens?`, `completionTokens?`, `createdAt`, `completedAt?`, `durationMs?` | 通用非负整数；没有强制 `completedAt >= createdAt` 或 duration 差值一致的校验 |
| | `errorCode?`, `errorMessage?` | 字符串 0..100、0..1000 |
| `MessageReplyReference` | `messageId`, `senderName`, `content` | 对象必须恰好这三个属性；ID、姓名 1..100、快照正文 0..4000；源消息允许不存在，快照不依赖源消息实时内容 |
| `Schedule` | `id`, `name`, `enabled`, `scheduleType` | ID；名称 1..100；boolean；`once` / `daily` / `weekly` |
| | `localTime`, `weekdays` | 严格 `HH:mm`，00:00..23:59；数组最多7项且唯一，整数0..6（周日=0）；weekly 至少一项；非 weekly 不要求空数组 |
| | `nextRunAt`, `timezone` | 通用时间；时区字符串 1..100 且必须被 `Intl.DateTimeFormat` 接受，不要求与当前系统时区相同 |
| | `targetType`, `targetId`, `prompt` | `persona` / `space`；目标 ID 必须存在；提示词 1..100,000（仅长度校验，不拒绝纯空格） |
| | `notificationEnabled`, `missedPolicy`, `createdAt`, `updatedAt` | boolean；`skip` / `latest`；通用时间 |
| `ScheduleRun` | `id`, `scheduleId`, `scheduledFor`, `startedAt` | 两个 ID；两个通用时间；同一 `(scheduleId, scheduledFor)` 唯一 |
| | `finishedAt?`, `leaseExpiresAt` | 通用时间，后者必填；0 表示无活动租约 |
| | `status`, `conversationId?`, `retryOf?` | `pending` / `running` / `success` / `failed` / `skipped`；可选会话 ID；可选运行 ID，不能引用自身 |
| | `errorCode?`, `errorMessage?` | 0..100、0..1000 |
| `Setting` | `key`, `value` | `string` / `unknown`；这是底层 KV 表，业务校验器验证其中 preferences 的 `AppSettings`，不是任意 Setting |
| `AppSettings` | `theme`, `userAvatar`, `userCover` | 主题 `light` / `dark` / `starry` / `sakura` / `system`；头像规则；封面规则 |
| | `userName`, `userSignature` | 原始字符串长度最多40且 trim 后非空（保存原值）；签名 0..120 |
| | `historyEnabled`, `enterToSend`, `cancelWhenHidden` | 全部 boolean，具体历史语义见第 7 节 |

头像验证来源 `src/core/media/avatar.ts::validateAvatar`：接受校验过文件头的 JPEG/PNG/WebP base64 data URL（整个字符串最多 `200 * 1024`）；或最多1000字符的文字/emoji（trim 后不能以协议标识开头，不能含 `/` 或 `\\`）。允许空字符串，不接受远程 URL、文件路径或 SVG。

封面/聊天背景验证来源 `src/core/media/cover.ts::validateCover`：只接受 `""` 或校验过文件头的 JPEG/PNG/WebP base64 data URL（整个字符串最多 `2 * 1024 * 1024`）。选择 GIF 文件时 UI 预处理会转静态位图，存储值不能是 GIF data URL。上述上限是字符串长度；图片上传处理的源文件大小另有独立限制。

凭据实现参考 `src/core/security/credentials.ts::persist`：Web 使用不可导出的本机 AES-GCM device key，保存于 `settings["security:device-key:v1"]`；Android 走 `SecureCredentials` 原生插件，不能把 `apiKeyRef` 当作明文 Key 或可跨设备恢复的密钥。实体保存不自动证明凭据可读。

### 3.4 关联与当前约束边界

`validateReferences(data)` 检查连接/角色/会话/空间/消息/任务/运行各自 ID 唯一、连接凭据引用唯一，以及下列关系；ID **不要求跨表全局唯一**。媒体与表情也各自检查 ID 唯一；Message.attachments[].id 和 Sticker.mediaId 必须引用存在的媒体，附件 MIME/size 必须与记录一致，表情只能引用图片。

- `Persona.connectionId` 或 `Persona.voice.connectionId` 非空 → 连接；`Conversation.personaId` → 角色，`spaceId` → 空间，并检查会话 kind 与目标互斥。
- `SpaceMember` → 空间与角色；复合键唯一，每空间最多一位主持人。
- `Message.conversationId` → 会话；`senderPersonaId` 存在时 → 角色。`promptMessageId` 指向的消息若存在，必须是同会话 user；原问题缺失可接受。
- `Schedule.targetId` 按 `targetType` → 角色/空间；`ScheduleRun.scheduleId` → 任务，`conversationId` 存在时 → 会话，`retryOf` 存在时 → 非自身运行，运行时点唯一。
- 当前没有对 `replyTo.messageId`、`mentionPersonaIds` 做引用存在性/当前成员身份约束；聊天发送层另校验提及目标。没有校验发送角色一定属于该会话目标/空间，也未约束 `retryOf` 必须同任务或禁止长度大于1的重试环。后端若新增约束，需明确兼容旧数据。
- Dexie 没有 SQL 外键；以上是 JS 层校验与仓库操作规则，直接 `db.*` 写入可能绕过。`validateReferences` 本身只查关联，不代替逐字段 `validateRecord`。

## 4. Repository 全部公开接口

来源：`src/data/repositories/index.ts::repository`。以下列出公开成员，签名中的返回类型包括源码显式类型与等价推断类型；参数名/可选性/默认值按源码。所有 Promise reject 均由调用者捕获，不封装成 HTTP 响应。

### 4.1 初始化与工作区读取

```ts
repository.initialize(): Promise<void>
repository.all(): Promise<{
  connections: AiConnection[];
  personas: Persona[];
  conversations: Conversation[];
  spaces: Space[];
  members: SpaceMember[];
  schedules: Schedule[];
  runs: ScheduleRun[];
}>
```

- `initialize` 打开数据库；按第 6 节迁移旧 localStorage 数据；在全表读写事务内建立缺省 preferences、迁移空白默认签名、合并同目标重复会话、清理完全未修改且未引用的历史示例角色、写 initialized 标记、过期未完成运行。之后恢复中断消息、调用 `credentials.restore()`。没有自动插入新的示例角色。
- 旧数据合并时再次检查迁移标记，冲突会回滚；默认签名迁移标记为 `migration:default-signature:v1`，示例清理标记为 `unused-demo-personas-removed-v1`。
- 中断消息仅在会话没有活动聊天租约时将 `sending`/`streaming` 改为 `failed`，保留内容、设置 `completedAt`/`INTERRUPTED`；支持 Web Locks 时用会话锁 `ifAvailable`，不打断另一页面仍在生成的消息。
- `all` 并行读取7个业务集合，会话按 `lastMessageAt` 降序；**不包含**消息、settings 或 credentials，也不是包裹在同一读事务中的一致快照。最终 UI 排序由 store 完成。

### 4.2 连接、角色、空间、任务

```ts
repository.saveConnection(connection: AiConnection): Promise<void>
repository.deleteConnection(id: string): Promise<void>
repository.savePersona(persona: Persona): Promise<void>
repository.deletePersona(id: string): Promise<void>
repository.saveSpace(space: Space, members: SpaceMember[]): Promise<void>
repository.deleteSpace(id: string): Promise<void>
repository.saveSchedule(schedule: Schedule): Promise<void>
repository.deleteSchedule(id: string): Promise<void>
```

| 方法 | 校验、返回与副作用 | 事务表 |
| --- | --- | --- |
| `saveConnection` | 实体白名单；拒绝与其他连接共享 apiKeyRef；已有连接不允许改 apiKeyRef；put 连接。**不**在此保存明文/密文 Key | `ai_connections`, `credentials` |
| `deleteConnection` | 若有角色引用则拒绝；否则删除连接及该 ref 的本地密文。事务提交后调用 `credentials.remove(ref)` 清除内存/原生存储；后者失败不能回滚已提交数据库 | `ai_connections`, `personas`, `credentials` |
| `savePersona` | 实体白名单；非空 connectionId 必须存在；put 角色 | `personas`, `ai_connections` |
| `deletePersona` | 级联删除：删除该角色的私聊会话及消息；从群聊移除成员（主持角色转给下一位成员）；删除以角色为目标的定时任务及运行记录；保留群聊历史消息但清除 senderPersonaId / mentionPersonaIds 引用；最后删除角色 | `personas`, `conversations`, `space_members`, `schedules`, `schedule_runs`, `messages`, `media`, `stickers` |
| `saveSpace` | 空间和所有成员白名单；成员必须属于本空间、personaId 不重复、最多一主持人、角色全部存在。put 空间，**全量替换**该空间成员；成员列表可为空 | `spaces`, `space_members`, `personas` |
| `deleteSpace` | 若有任务以空间为目标则拒绝；否则删除该空间全部会话和消息，解除这些会话的运行记录 conversationId，删除成员与空间；不删角色 | `spaces`, `space_members`, `schedules`, `conversations`, `messages`, `schedule_runs` |
| `saveSchedule` | 白名单；目标角色/空间必须存在；put 任务；不在该方法自动计算 nextRunAt 或执行任务 | `schedules`, `personas`, `spaces` |
| `deleteSchedule` | 查出其全部运行；清除**任何运行记录**中指向这些运行的 retryOf；删除所属运行及任务。会话/消息保留 | `schedules`, `schedule_runs` |

以上 save 均新增/覆盖完整实体，返回 void；删除不存在记录通常是成功空操作，只有明确的引用检查会拒绝。普通 save 不通用检查数据替换标记，不能推断所有仓库写方法都自动持有全局锁。

### 4.3 会话

```ts
repository.createConversation(conversation: Conversation): Promise<Conversation>
repository.setConversationBackground(id: string, chatBackground: string): Promise<void>
repository.deleteConversation(id: string): Promise<void>
repository.setConversationPinned(id: string, pinned: boolean): Promise<void>
repository.markConversationUnread(id: string, unread: boolean): Promise<void>
repository.conversationPreviews(conversationIds: readonly string[]): Promise<Record<string, string>>
```

- `createConversation`：白名单、检查数据替换屏障、检查 kind 与唯一目标和目标存在性。在 `conversations/personas/spaces/settings` 读写事务内，先按 personaId 或 spaceId 查首个现有会话；存在则返回它，且仅当传了 `chatBackground !== undefined` 时更新背景，不覆盖已有标题/摘要/时间；不存在用 `add` 新建。调用者必须使用返回的 canonical ID，不能假定传入的新 UUID 被采用。
- `setConversationBackground`：`conversations/settings` 读写事务，屏障检查，要求会话存在，对合并后的完整实体重新白名单校验；`""` 清空背景。
- `deleteConversation`：`conversations/messages/schedule_runs/media/stickers` 读写事务，删除所属消息并清理其不再引用的媒体；其他消息、表情收藏或本进程临时保留的文件继续存在。运行记录仅解除 conversationId；再删会话，角色/空间/任务保留。
- `setConversationPinned`：必须为 boolean，`conversations/settings` 事务+屏障；会话必须存在。true 时 `pinnedAt ||= Date.now()`（已有有效置顶时间保留）；false 删除 pinnedAt 属性。
- `markConversationUnread`：必须为 boolean，同上事务+屏障；要求会话存在，相同 Boolean 状态直接返回，否则写 unread。false 不一定删除属性。
- `conversationPreviews`：对输入去重，每会话按稳定三字段复合索引倒序只取**最新一条**；返回 readableMessage 正文；正文空时优先显示附件标识 [图片]/[表情：名称]/[语音]，再回退 failed 的 errorMessage，否则空字符串。不会查更早非空消息，也不包含仅在内存的新消息；无需加载全部历史，无显式多会话一致读事务。

### 4.4 消息读取、搜索与保存

```ts
export type MessageCursor = Pick<Message, "createdAt" | "id">;

repository.messages(
  conversationId: string,
  before?: number | MessageCursor,
  limit = 50,
): Promise<Message[]>

repository.searchMessages(
  conversationId: string,
  keyword: string,
  before?: MessageCursor,
  limit = 50,
): Promise<Message[]>

repository.messagesAround(
  conversationId: string,
  messageId: string,
  radius = 25,
): Promise<Message[]>

repository.saveMessage(message: Message): Promise<void>
repository.saveMessages(messages: Message[]): Promise<void>
repository.deleteMessage(conversationId: string, messageId: string): Promise<boolean>
```

**稳定分页契约**：

1. 数据库排序为 `(conversationId, createdAt, id)`，在同一会话内按时间、再按 ID。查询先倒序取最近 limit 条，再反转为**升序返回**。第一页省略 before；下一页传上页 `page[0]` 的 `{ createdAt, id }`，上界排除锚点，避免同毫秒消息丢失/重复。
2. `messages.before` 的 number 兼容旧调用：上界 `(time, "")`，排除该时间的全部消息；需要完整历史必须使用对象游标。limit 必须整数1..1000；时间若存在必须非负安全整数；对象 ID 必须非空字符串。有效 TS 输入不包括 null。没有单独会话存在性检查，不存在会话通常返回空数组。
3. 无游标范围为 `[conversationId, 0, ""]` 到 `[conversationId, 8.64e15, "\uffff"]`，两端包含；对象游标上界排除。没有 opaque cursor、总数或 hasMore 字段，数组长度等于 limit 只是“可能还有”的判断。
4. `searchMessages` keyword 必须字符串且原始长度≤2000；trim 后 `toLocaleLowerCase()` 做正文子串匹配；空白查询委托 messages。只搜索该会话 readableMessage 正文，不搜角色名/引用快照/errorMessage。先在索引倒序集合上 filter 再 limit，不是全文索引；before 必须有效对象游标（含拒绝 null），无 number 兼容。
5. `messagesAround` radius 整数1..200；`messages` 表只读事务。目标不存在或属于别的会话返回 `[]`；否则取严格早于目标的最近 radius 条、目标、严格晚于目标的 radius 条，升序返回，最多 `2*radius+1`。目标本身不需要处于 sent 状态。
6. 所有这些读取投影以及会话预览经过 `src/data/message-content.ts::readableMessage`：assistant 正文移除应用内部开头 `[角色: ID]`/`【角色：ID】` 标识（匹配当前 personaId 或 UUID），流式未完成标识暂隐藏；普通角色文字不任意删除。这是读取投影，不回写旧消息。

**保存语义**：`saveMessage` 仅委托 `saveMessages([message])`。`saveMessages` 先逐条白名单校验，在 `messages/conversations/personas/settings/media/stickers` 单个读写事务中逐条处理：

- `assertRuntimeCurrent("chat", conversationId)` 防止已被替换的本进程运行任务复活旧写入；它不是服务端版本锁，也不等于通用屏障检查。
- 同消息 ID 已存在时，不允许换 conversationId；会话必须存在；senderPersonaId 非空必须存在。附件必须引用现有媒体且 MIME/size 一致；整批写入后统一清理被替换附件的无引用媒体，避免批内转移附件时提前删除。
- promptMessageId 若找到数据库消息或同批消息，必须是同会话 user；找不到允许保留关联。它只属于 assistant 的字段，普通引用使用 replyTo。
- 每条 put 后更新所属会话 `lastMessageAt = max(旧值, message.createdAt)`；不自动更新 unread/pinnedAt/updatedAt，不计算 token 或补 completedAt。
- 整批原子提交，任一校验/存储失败全批回滚。没有额外拒绝同批重复消息 ID，后续 put 可覆盖前项；状态转移没有在仓库强制状态机。
- `saveMessages` **不读取 historyEnabled**；是否调用它由聊天执行层决定。后端不能只看该方法就认为关闭历史后禁止任何写入。

删除单条消息通过核心运行时 `deleteMessage(conversationId, messageId)` 同时处理持久化与本页临时消息，仓库方法本身只处理持久化记录。仓库事务检查数据替换屏障及该会话活动聊天/调度租约，活动写入时拒绝 BUSY；缺失或属于其他会话的消息返回 false。删除后重算 lastMessageAt（无消息时回退会话 createdAt），保留引用快照与 promptMessageId，避免重试错用其他问题。

### 4.5 运行记录与租约

```ts
repository.saveRun(run: ScheduleRun): Promise<void>
repository.claimRun(
  scheduleId: string,
  scheduledFor: number,
  retryOf?: string,
): Promise<ScheduleRun | null>
repository.expireRunningRuns(): Promise<void>
```

- `saveRun` 白名单；在 `schedule_runs/schedules/conversations/settings` 读写事务检查 `assertRuntimeCurrent("schedule", scheduleId)`；任务及可选会话/重试来源必须存在，retryOf 不能等于自身。更新已有运行时不可改 scheduleId 或 scheduledFor，put 受唯一运行时点索引保护。不校验通用运行状态迁移或重试来源同任务。
- `claimRun` 要求 scheduledFor 非负安全整数；在 `schedules/schedule_runs/settings` 读写事务检查替换屏障、任务存在、可选 retryOf 存在；相同时点已有任意运行（包括 failed/skipped）返回 **null**，不自动复用/重跑。否则生成 UUID，`startedAt=now`、`status="running"`、`leaseExpiresAt=now+120000`，add 后返回完整运行。它只认领，不调用模型，也不要求任务 enabled 或当前已到期。
- `expireRunningRuns` 将 pending/running 且 `leaseExpiresAt <= now` 的运行批量改 failed、finishedAt=now、leaseExpiresAt=0、errorCode=INTERRUPTED，保留结果/关联，提示用户手动重试；不自动再请求供应商。该成员来自同文件函数简写，无显式外层多表事务；initialize 已在全表事务内调用它。
- 调度执行层 `src/core/scheduler/index.ts::performRun` 每30秒续租到 `now+120000`，最终完成时置0；这些时长是当前本地实现常量，不是分布式服务端保证。

### 4.6 设置、备份与清空

```ts
repository.getSettings(): Promise<AppSettings>
repository.setSettings(partial: Partial<AppSettings>): Promise<void>
repository.exportData(): Promise<string>
repository.importData(text: string): Promise<void>
repository.clearAll(): Promise<void>
```

- `getSettings` 读取 `settings["preferences"].value` 并严格校验；无记录则返回新的 DEFAULT_SETTINGS 拷贝，**不写库**。
- `setSettings` 只在 settings 读写事务内先读现值再合并 partial，完整严格校验后 put；未知字段会拒绝。未自动通知其他 store/页面，不触发数据清空、历史擦除或已运行请求取消。
- 默认设置：`theme="light"`、userAvatar/userCover 空、userName `"我"`、userSignature `"云间灵玉宇，千念筑一城"`、historyEnabled=true、enterToSend=true、cancelWhenHidden=false。
- `exportData` 全表只读事务取得业务快照，所有业务实体按白名单重建，再 validateReferences；返回缩进2空格 JSON 字符串，格式见第 5 节。事务虽然覆盖所有表，但不会读取凭据内容。Blob 在只读事务提交后逐个转为 base64；最终 JSON 同样受25MiB文本/UTF-8限制，超限明确报错并保留全部本地文件，不静默省略附件。没有输出文件下载/HTTP 请求副作用。
- `importData` **先完整解析校验、后全量替换**，不是追加/按 ID 合并。`withDataReplacement` 包裹全表读写事务，先 lock 内存凭据，再清表（暂保留 runtime:replacement），写入所有业务记录/preferences和迁移标记；将导入的所有 sending/streaming 消息、pending/running 运行无条件标 failed+INTERRUPTED（运行租约归0），合并同目标会话。数据库成功提交后 `credentials.clear()` 清本机/原生凭据。数据库事务失败则回滚并尝试 restore 旧凭据；提交后的原生清理失败不会复活旧 Key，调用仍可能 reject。
- `clearAll` 使用同一替换屏障/全表事务/凭据清理；删除全部业务、settings 和 credentials，事务内仅保留替换标记并写 initialized=true、migration:legacy:v1=true；事务后清凭据及旧 localStorage 来源。不会重建示例角色。preferences 被删除后 getSettings 会返回默认值。

**数据替换屏障**（来源 `src/core/security/runtime.ts`）：

- `withDataReplacement` 检查未过期 runtime job、pending/running 的未过期调度租约及已有替换租约；任一存在抛 `AppError("DATA_BUSY")`。支持 Web Locks 时尝试独占 `stellatalk:data`（ifAvailable），拿不到同样失败，不无限等待。
- 通过 `settings["runtime:replacement"] = now+120000` 持有租约，每30秒续期，finally 删除；普通 runtime job 使用共享 Web Lock 与 `runtime:job:*` 标记，按 kind/resourceId 防同目标并发，冲突 `JOB_BUSY`。`assertNotReplacing` 检查有效替换标记，抛 DATA_REPLACING。
- `assertRuntimeCurrent` 检查当前本进程已登记任务的租约键、owner、任务类型与资源 ID、有效期和本地撤销位；无效则抛 DATA_REPLACING，避免替换 / 过期后旧请求落库。未登记任务不会由此函数自动获得锁。`renewRuntimeJobs()` 允许原生 pulse 主动续本进程仍有效的运行，不重新插入被删除记录；详见[后台运行接口](BACKGROUND_EXECUTION.md)。请勿把本地 Web Locks、跨页租约直接等同后端数据库隔离协议。

### 4.7 媒体、表情与图片准备

```ts
repository.saveMedia(blob: Blob, metadata: {
  kind: "image" | "sticker" | "audio";
  name?: string; width?: number; height?: number; durationMs?: number;
}): Promise<MessageAttachment>
repository.getMedia(id: string): Promise<MediaRecord | undefined>
repository.addSticker(attachment: MessageAttachment, name?: string): Promise<Sticker>
repository.stickers(): Promise<Sticker[]>
repository.touchSticker(id: string): Promise<void>
repository.removeSticker(id: string): Promise<void>
repository.cleanupMedia(ids: readonly string[]): Promise<void>
```

- 消息只存附件元数据，不将二进制/base64混入 content；MessageAttachment.id 就是 MediaRecord.id。getMedia 返回包含 Blob 的完整记录；组件创建 ObjectURL 后必须在切换/销毁时回收 URL。
- saveMedia 检查 MIME、文件头、大小与元数据；可用时计算 SHA-256，事务内按相同摘要复用文件。addSticker 事务内按 mediaId 去重；stickers 按 lastUsedAt、createdAt 倒序，最后按 ID；touchSticker 更新最近使用时间。
- media 支持 JPEG/PNG/WebP（存储单文件≤2MiB）、GIF（≤5MiB），以及预留音频 MIME（≤10MiB）。禁止 SVG、远程 URL 和文件系统路径。name 为1..255字符；宽高各1..16384且总像素≤4000万；durationMs 为0..86400000整数。
- `src/core/media/attachments.ts::prepareImageAttachment(file: Blob, kind = "image")` 先本地验证/解码；静态源图≤20MiB，超1600像素或2MiB会保持比例缩小、重编码，输出最长边≤1600、≤2MiB。GIF 校验后保留原始字节与动画，最大5MiB，不经 canvas 覆盖原文件。
- `mediaDataUrl(id)` 返回原文件 data URL；`mediaVisionDataUrl(id)` 仅为模型请求将 GIF 首帧转成≤1600像素、≤2MiB PNG，原GIF继续用于展示。`blobDataUrl(blob)`、`readBlobBytes(blob)` 用于受控读取。
- 删除消息/会话、替换附件、移除收藏或显式 cleanupMedia 只回收没有消息和收藏引用的候选媒体。`retainAttachmentMedia(ownerId, attachments)` / `releaseAttachmentMedia(ownerId)` 保护本进程草稿、发送中附件和关闭历史后的临时消息；保留者必须成对释放，随后调用 cleanupMedia 回收弃用文件。
- 媒体表中的持久化文件会进入备份，包括当前还未发送的草稿资源；关闭消息历史不等于文件不写盘。临时消息文本仍按原规则在刷新后消失。clearAll 与导入替换会同时清理/替换 media 和 stickers。
- 系统 Unicode 表情配置在 `src/core/media/system-stickers.ts`，`system-default` 表情包及常用、心情、手势、生活分类均有稳定 ID；它们不写入 `media` / `stickers`，点击后只插入正文。`stickers` 表保存用户导入的图片/GIF 收藏。当前没有在线表情商店、下载接口或额外的下载包持久化表，未来扩展须另行定义数据与迁移契约。

## 5. JSON 备份 v3 契约（兼容 v2）

来源：`src/data/repositories/validation.ts::BackupData / BACKUP_VERSION / parseBackup`。

```ts
// 以下外壳用于说明实际 JSON；BackupData 是源码导出接口。
type BackupDocumentV3 = {
  version: 3;
  exportedAt: number;
  data: {
    connections: AiConnection[];
    personas: Persona[];
    conversations: Conversation[];
    spaces: Space[];
    members: SpaceMember[];
    messages: Message[];
    schedules: Schedule[];
    runs: ScheduleRun[];
    media: (Omit<MediaRecord, "blob"> & { data: string })[]; // 纯 base64，无 data URL 前缀
    stickers: Sticker[];
    settings: AppSettings;
  };
};
```

`BackupDocumentV3` 是本文说明性别名，源码未导出此名称。真实公开接口为：

```ts
export type EntityName = keyof typeof shapes;
export const BACKUP_VERSION = 3;
export const MAX_BACKUP_BYTES = 25 * 1024 * 1024;
export const DEFAULT_SETTINGS: AppSettings;
export function plain(value: unknown): value is Record<string, unknown>;
export function invalid(message: string): never;
export function validateRecord<T>(name: EntityName, input: unknown, strict = true): T;
export function validateReferences(data: BackupData): void;
export function parseBackup(text: string, legacyConversationIds?: Set<string>): BackupData;
```

- `shapes` 同样是导出常量，值为第3节的实体→字段→`{ validate(value: unknown): boolean; optional?: boolean }` 规则对象；`EntityName` 精确为 `connections | personas | conversations | spaces | members | messages | schedules | runs | settings | media | stickers`；没有 credentials。
- 导出 version 为数字3；导入接受2和3。外壳只允许 version/exportedAt/data；exportedAt 必须有限 number。v3 data 必须含原有9个键及 media/stickers；v2缺少media/stickers时补空数组，原有字段继续严格校验。
- 文本同时检查 JS 字符串长度和 UTF-8 字节数，都不能超过25MiB；非法 JSON/不支持版本/未知表或字段拒绝，先校验完再修改原数据。
- messages 最多100,000条；其余每个数组最多10,000条（包括 members/media/stickers）；逐条严格校验后再检验关联/唯一性。媒体 base64 必须规范、文件头/MIME/实际字节数一致；恢复时重建 Blob，可用时核对/计算 SHA-256，错误在替换原数据之前拒绝。备份的 settings 是 AppSettings 对象，**不是 Setting[]**。
- 不含 credentials 表、明文 Key、salt/iv/ciphertext、device key、初始化/迁移标记、runtime租约等 KV。连接中仍保留 apiKeyRef 以维持结构，导入后应重新输入 API Key，不具备跨设备自动恢复密钥能力。
- `parseBackup` 的可选 Set 参数用于收集原始 `kind="task_run"` 的会话 ID，供导入后 canonical 合并时保留正常会话优先级；返回对象已将旧 kind 转换。

**重复会话归并**（`src/data/repositories/index.ts::mergeDuplicateConversations`，内部函数）：按 personaId 或 spaceId 分组；优先普通会话，再最早 createdAt、再 ID；保留 canonical ID，createdAt 取最小、lastMessageAt 取最大；kind 按目标修正。canonical 原为旧任务会话时根据目标重建标题；缺 summary/chatBackground 时，从最近活动会话中取可用值。迁移 messages/run.conversationId 到 canonical，删除重复会话。归并前按各原会话时间+ID回填缺失 assistant.promptMessageId，避免历史交错导致重试错题。存在活动聊天或未过期运行租约的重复组延后合并；pinnedAt/unread 沿用 canonical，没有跨组聚合规则。

## 6. 旧版 localStorage 迁移

来源：`src/data/repositories/migration.ts`；公开签名/常量：

```ts
export const LEGACY_KEY = "stellatalk:mvp:v1";
export const MIGRATION_MARKER = "migration:legacy:v1";
export function migrateLegacy(source: string, now = Date.now()): BackupData;
```

`migrateLegacy` 只转换/校验并返回 BackupData，本身不写库、不删来源。`repository.initialize` 检查标记后将转换结果与现有业务数据组合校验，再于全表事务写 incoming 与标记；主键、成员键、运行时点冲突会中止，数据库成功提交后才删除原 localStorage 项。原数据无修改地保留到成功，已标记时也会移除残留来源。

| 旧数据 | 转换规则 |
| --- | --- |
| 文本/集合 | 25MiB双限；JSON根必须普通对象；缺少集合视空；各集合最多10,000条，messages最多100,000条；元素必须普通对象 |
| 时间 | number 原样、string 用 Date.parse、缺省用 now/指定回退；必须有限非负；最终实体规则进一步要求整数/上界 |
| connections | provider 归小写并将空白/连字符变下划线；跳过 mock；deepseek/openai/openai_compatible → openai，另支持 anthropic/gemini，其他拒绝；name→displayName、endpoint→baseUrl、model→defaultModel；默认 enabled=true、timeout=120000、maxRetries=0；apiKeyRef 回退 `legacy-key-${id}`，不迁移明文凭据 |
| personas | instructions→systemPrompt；memory保留或空；connectionId/model先空，temperature=.7、maxOutputTokens=2048、memoryEnabled=true；按旧会话的连接和角色组合必要时派生 `legacy-persona`（冲突加数字后缀），不丢弃已有独立角色 |
| spaces/members | icon=◈、color=#8b7dbe、groupPrompt空、round_robin、maxRounds=1、maxCalls=12；旧 space.conversationIds 汇总参与角色去重；首个成员为主持人，sortOrder自0递增 |
| conversations | type=group 转 group，其余 private；群聊映射已有容器空间或生成 legacy-space；私聊映射角色；title/创建/最近时间回退；无效角色/连接/会话引用拒绝 |
| messages | role→senderType；assistant 按 authorName 匹配角色；complete/completed→sent，sending/streaming→failed+INTERRUPTED并设置completedAt；其他状态继续实体校验；按消息时间提高会话lastMessageAt；旧数据没有引用快照/提及的自动构造 |
| schedules | 目标统一 space/旧spaceId；scheduleType默认daily；localTime由nextRunAt的本机时间提取；weekly用该本机星期，其余[]；timezone用当前Intl时区或UTC；通知false、missedPolicy=skip；空白prompt回退中文任务提示 |
| runs | scheduledFor从startedAt开始，同任务冲突逐毫秒+1；completed→success，pending/running→failed+INTERRUPTED，旧failed→LEGACY_ERROR；leaseExpiresAt=0；finishedAt缺失回退now；不自动重放 |
| media/stickers | 旧 localStorage 版本没有媒体，迁移结果初始化为空数组，不伪造附件 |
| settings | 从默认值开始，仅迁移存在的userName/userSignature/userAvatar/userCover、合法theme和boolean enterToSend；historyEnabled/cancelWhenHidden沿用当前默认值 |

最后 `validateReferences` 确认所有关联。`removeUnusedDemoPersonas(): Promise<void>` 来自 `src/data/repositories/demo-cleanup.ts`：只清除精确匹配旧示例配置、未自定义且没有会话/成员/消息发送者/任务引用的旧示例，写一次性标记；不是通用角色删除 API。

## 7. Pinia 工作区与历史规则

### 7.1 Store 全部公开状态与方法

来源：`src/stores/workspace.ts::useWorkspaceStore = defineStore("workspace", ...)`。以下为 setup store 返回的完整业务接口；Pinia组件中按解包后的值访问，`storeToRefs` 可保留响应性。

| 公开状态 | 类型 / 初值 |
| --- | --- |
| `connections` | `AiConnection[]` / [] |
| `personas` | `Persona[]` / [] |
| `conversations` | `Conversation[]` / [] |
| `conversationPreviews` | `Record<string, string>` / {} |
| `spaces` | `Space[]` / [] |
| `members` | `SpaceMember[]` / [] |
| `schedules` | `Schedule[]` / [] |
| `runs` | `ScheduleRun[]` / [] |
| `ready` | boolean / false |
| `storageError` | string / `""` |
| `settings` | `AppSettings` / 与DEFAULT_SETTINGS相同初值 |
| `toast` | reactive `{ message: string; type: "success" \| "error" \| "info" }` / 空消息+info |

```ts
store.notify(message: string, type: "success" | "error" | "info" = "info"): void
store.refresh(): Promise<void>
store.init(): Promise<void>
store.setSettings(value: Partial<AppSettings>): Promise<void>
store.createChat(personaId: string, chatBackground?: string): Promise<Conversation>
store.createGroupChat(spaceId: string, chatBackground?: string): Promise<Conversation>
```

- `notify` 替换toast并重置4800ms定时器，到时清空message。不是系统通知/消息持久化接口。
- `refresh` 读 repository.all，再按会话ID获取预览；会话排序：置顶与否优先（并非按pinnedAt时间）、lastMessageAt降序、ID localeCompare升序；runs按startedAt降序，其余集合不额外排序；再读getSettings并清空storageError。失败记录错误并继续抛出，可能已有部分响应式状态更新，不是前端原子快照。
- `init` 依次initialize/refresh，失败写storageError但**捕获不再抛出**；finally把ready=true。因此ready只表示初始化结束，不能证明存储可用。
- `setSettings` 先仓库保存，再将传入partial合并到当前内存settings；不是重新读取全部设置。
- `createChat` 要求store.personas中有角色，否则报“请先创建一位 AI 伙伴。”；构造UUID、private、标题“与${name}的对话”、当前创建/最近时间和可选背景，调用createConversation，refresh后返回实际canonical会话。
- `createGroupChat` 要求store.spaces存在目标，否则报“这个空间已不存在。”；构造group、标题space.name、当前时间/背景，后续同上。
- Store **不公开消息数组或消息CRUD方法**；聊天页直接调用repository/network运行时。没有自动订阅数据库liveQuery，业务操作后应显式refresh或使用现有 `stellatalk:changed` 事件调用链。

### 7.2 三种“历史/记忆”必须区分

来源：`src/core/network/chat.ts::recentHistory / execute / persist / summarize / generate`。

1. `AppSettings.historyEnabled` 决定**新一轮消息是否落库**：execute开始读取一次设置，固定到control.persist。false时用户新消息、流式回复、最终结果只进入本页模块内的ephemeral Map；仍可在当前页显示和搜索。刷新/进程重启即丢失。不会删除、隐藏或拒读以前保存的历史，也不把已有数据库清空。运行中改开关不追溯改变已开始一轮的persist值。
2. `Persona.memoryEnabled` 仅作为**旧数据兼容字段**保留：伙伴界面不提供开关，保存时写为true。Web与Android原生聊天忽略旧值false，始终携带符合状态、排除和预算条件的当前会话上下文。该字段不决定本地写入，也不会删除消息。
3. `Persona.memory` 是独立长期记忆文本；只要trim后非空就拼入system，**不受旧memoryEnabled值或historyEnabled设置影响**。persona.systemPrompt同样始终参与。Conversation.summary是摘要字段，不等同自动替代完整历史的记忆存储。

recentHistory每次从库读取最近200条并合并当前ephemeral；重试原问题时以原user游标读取之前200条并限制上下文，assistant.promptMessageId确保对应提问。historyEnabled关闭后旧持久化历史仍可能参与模型上下文；memoryEnabled不再用于关闭多轮上下文。

总结只有persist=true、生成sent且内容非空才更新Conversation.summary；关闭历史时总结也仅留内存。定时任务调用同一sendMessage路径，遵守当前historyEnabled，但其ScheduleRun元数据仍持久化，不能把“新消息不落库”理解为“所有操作无痕”。内存消息正文不进入repository.exportData；媒体Blob是独立持久化资源，仍进入备份。调用cancelAll会清ephemeral并释放其媒体保留，未被其他消息/收藏使用的资源可回收。

### 7.3 聊天记录窗口、搜索与定位

来源：`src/views/chat/ChatHistoryDialog.vue::search`、`src/views/chat/ConversationView.vue::loadMessages / closeHistory / locateMessage / returnToLatest`。

- 主聊天页首次/补历史每页50条；补页用当前最早消息对象游标。history弹窗打开或已定位旧消息时，运行时更新只合并消息，不用最新50条覆盖当前历史窗口。
- 弹窗search每页50条，合并相同会话的库结果、ephemeral与live，按ID去重（内存/live可覆盖库旧版本），内部升序、展示倒序。分页cursor只来自数据库page[0]，hasMore只看数据库页长===50；临时消息数量不改变持久化游标。
- 搜索范围实际是**当前会话**，即使placeholder写“搜索所有聊天记录中的关键词”，也不是跨所有会话的全局搜索。搜索不依赖historyEnabled=true才可用。
- 选择结果用messagesAround(radius25)定位；目标若只在内存，则从ephemeral/live补入；错误会提示“这条消息已不存在，请重新搜索。”。历史定位后可继续往前加载；返回最新显式取消定位状态、重新加载最新页并跟随底部。
- 关闭聊天记录弹窗仅清弹窗/定位请求状态并合并运行时消息，不取消生成、不删除数据、不改变historyEnabled。关闭时只有当前消息数组为空才补读消息。请求sequence和conversationId快照防止旧搜索/定位结果覆盖切换后的会话。

## 8. 后端接入时需保持的可观察行为

- 明确把本地完整实体保存映射为服务端新增/覆盖或显式PATCH，不默默丢弃字段；保留promptMessageId、replyTo、mentionPersonaIds、头像/背景、置顶/未读和运行租约等当前属性。
- 服务端消息分页应保持时间+ID的稳定顺序、游标排除锚点和升序返回；同毫秒记录不能只用时间戳分页。若采用opaque cursor，应由适配层保持现有组件契约。
- 角色/连接的受引用删除限制、空间/会话/任务的不同级联规则不能统一成“删父级全部删”或“全部禁止”。数据替换与运行任务需有服务端对应的并发/取消策略。
- 密钥与业务备份分开；不要把本机CredentialRecord或device key视为可上传恢复的账号凭据。后端管理供应商Key属于另一个需明确设计的安全接口。
- 本文描述现状，未定义任何新的HTTP URL、鉴权头或状态码；后续API设计应单独标识“计划接口”，避免与这里的本地TS契约混淆。

