# AI 与聊天接口说明

核对日期：2026-10-27。总览见[项目结构与交接说明](PROJECT_HANDOFF.md)；尚未实现的业务 HTTP / SSE 方案见[后端对接草案](BACKEND_INTEGRATION.md)。

本文以仓库当前 TypeScript 实现为准，说明供后续后端对接使用的前端内部契约、上游 AI 协议、聊天编排及错误边界。当前项目没有业务后端；下列 TypeScript 函数、响应式状态和 IndexedDB 操作均为客户端内部接口，不是已部署的 HTTP 业务接口。模型名称是当前项目预设，不代表供应商可用性或账号授权保证。

## 1. 源码边界

| 模块 | 相对源码 | 职责 |
| --- | --- | --- |
| 连接预设 | [presets.ts](../src/data/providers/presets.ts) | 九个服务预设、地址匹配、已知模型警告 |
| 协议适配 | [providers/index.ts](../src/data/providers/index.ts) | 三种协议、请求转换、连接探测、响应归一化 |
| 聊天编排 | [chat.ts](../src/core/network/chat.ts) | 私聊、群聊、重试、总结、运行状态及消息写入 |
| 上下文 | [context.ts](../src/core/network/context.ts) | 文本 token 估算、引用格式、历史消息预算 |
| 模型发现 | [models.ts](../src/core/network/models.ts) | 鉴权后的模型列表查询和分页 |
| 传输 | [transport.ts](../src/core/network/transport.ts)、[native-glm.ts](../src/core/network/native-glm.ts) | URL 校验、fetch / Android 智谱原生拉取、取消、超时、SSE/JSON 读取 |
| 安全错误 | [error/index.ts](../src/core/error/index.ts) | 本地文案、HTTP 分类和诊断标识 |
| 数据类型 | [models/index.ts](../src/data/models/index.ts) | 连接、角色、会话、消息、群及归一化类型 |
| 消息展示 | [message-content.ts](../src/data/message-content.ts) | 清理应用内部角色前缀，兼容旧消息 |
| 提及交互 | [useMentions.ts](../src/views/chat/useMentions.ts) | 输入位置与稳定角色 ID 的绑定 |
| 页面调用 | [ConversationView.vue](../src/views/chat/ConversationView.vue) | 发送、引用、人工重试、总结按钮与失败草稿恢复 |
| 图片与表情输入 | [MediaComposer.vue](../src/components/MediaComposer.vue)、[stickers/](../src/views/chat/stickers/)、[system-stickers.ts](../src/core/media/system-stickers.ts) | 本地附件草稿、底部子路由面板、系统分类与我的表情 |
| 本地仓库 | [repositories/index.ts](../src/data/repositories/index.ts) | IndexedDB 分页、关联校验及消息事务 |
| 运行租约 | [security/runtime.ts](../src/core/security/runtime.ts) | 跨页任务、数据替换协调 |
| 本地凭据 | [security/credentials.ts](../src/core/security/credentials.ts) | Key 的本页可用状态与读取 |

调用主线为：聊天页面 → `sendMessage` → 上下文构建和群聊编排 → `getProvider(...).streamChat` → `requestStream` → 上游 AI 服务。AI Key 由客户端凭据模块按 `apiKeyRef` 读取，不放在 `ChatRequest` 中。

聊天请求由模块级运行状态和租约管理，离开 `ConversationView` 不取消请求；`sendMessage` 开始前通过 `prepareChatBackground()` 尝试恢复用户已授权的 Android 后台服务，恢复失败不影响前台请求。Android 页面隐藏不再调用 `cancelAll`；仍可由用户主动停止。后台接口及进程存活边界见[后台运行说明](BACKGROUND_EXECUTION.md)。

`ChatRequest` 支持文本与图片内容块；消息的图片和表情元数据与本地 Blob 分开存储。相册选择、分享导入、预览及收藏仅访问本地媒体库，附件在用户发送消息后才进入所配置 AI 服务的请求；已发送的图片也可随后续聊天上下文发送。当前没有通用文件、工具调用或函数调用字段。浏览器 fetch 仍受上游跨域与浏览器直连支持限制，配置了正确协议不等于可以绕过这些限制。

## 2. 类型与数据契约

以下声明来自 `src/data/models/index.ts`；时间字段为客户端 `Date.now()` 使用的毫秒数。所有这些声明均为 TypeScript 数据结构，不会自动生成网络协议。

```ts
type ProviderType = "openai" | "anthropic" | "gemini";
interface AiConnection {
  id: string; providerType: ProviderType; displayName: string;
  baseUrl: string; apiKeyRef: string; defaultModel: string;
  enabled: boolean; requestTimeoutMs: number; maxRetries: number;
  allowLocalHttp?: boolean; supportsImages?: boolean;
  createdAt: number; updatedAt: number;
}
type ChatContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };
interface ChatRequest {
  model: string;
  messages: {
    role: "system" | "user" | "assistant";
    content: string | ChatContentPart[];
  }[];
  temperature: number;
  maxOutputTokens: number;
}
interface TokenUsage { promptTokens: number; completionTokens: number }
interface CompletionChunk {
  content: string; usage?: TokenUsage; done?: boolean;
}
interface ProviderHealth {
  ok: boolean; latencyMs: number; models: string[]; message: string;
}
interface SafeError {
  code: string; safeMessage: string; retryable: boolean;
  httpStatus?: number; diagnosticId?: string; providerRequestId?: string;
}
```

`maxRetries` 是保存的数据字段；当前 provider 和聊天执行路径没有按它自动重试的循环。`estimateUsage` 也不会调用计费接口，只返回现成 usage 或 `null`。`SafeError.providerRequestId` 目前只在类型中预留，本模块不从上游提取或填充。

### 2.1 角色、会话和群

```ts
interface Persona {
  id: string; name: string; avatar: string; description: string;
  systemPrompt: string; memory?: string;
  connectionId: string; model: string; temperature: number;
  maxOutputTokens: number; memoryEnabled: boolean;
  createdAt: number; updatedAt: number;
}
type ConversationKind = "private" | "group";
interface Conversation {
  id: string; kind: ConversationKind; title: string;
  personaId?: string; spaceId?: string; summary?: string;
  chatBackground?: string; pinnedAt?: number; unread?: boolean;
  lastMessageAt: number; createdAt: number;
}
interface Space {
  id: string; name: string; description: string; icon: string; color: string;
  groupPrompt: string;
  turnPolicy: "round_robin" | "moderator" | "mention";
  maxRounds: number; maxCalls: number;
  createdAt: number; updatedAt: number;
}
interface SpaceMember {
  spaceId: string; personaId: string; sortOrder: number; isModerator: boolean;
}
```

有效模型是 `persona.model || connection.defaultModel`；角色覆盖值优先，最终必须包含非空文本。`memory` 是独立的长期记忆文本；`memoryEnabled` 仅作为旧数据兼容字段，伙伴界面不提供开关，保存为 `true`。Web 与 Android 原生聊天忽略旧值 `false`，始终携带符合状态、排除和预算条件的当前会话上下文，长期记忆语义不变。聊天执行实际按 `spaceId` 能否读取到群配置区分群/私聊；对接方应保持 `kind`、`personaId`、`spaceId` 的一致性。

### 2.2 消息

```ts
type MessageStatus = "sending" | "streaming" | "sent" | "failed" | "cancelled";
interface MessageReplyReference {
  messageId: string; senderName: string; content: string;
}
interface MessageAttachment {
  id: string; kind: "image" | "sticker" | "audio";
  name: string; mimeType: string; size: number;
  width?: number; height?: number; durationMs?: number;
}
interface Message {
  id: string; conversationId: string;
  senderType: "user" | "assistant" | "system";
  senderPersonaId?: string; promptMessageId?: string;
  content: string; attachments?: MessageAttachment[];
  replyTo?: MessageReplyReference; mentionPersonaIds?: string[];
  status: MessageStatus; providerType?: string; model?: string;
  promptTokens?: number; completionTokens?: number;
  createdAt: number; completedAt?: number;
  errorCode?: string; errorMessage?: string; durationMs?: number;
}
```

`promptMessageId` 记录助理回复所对应的原始用户消息，供精确重试使用；`replyTo` 是用户选中引用消息时保存的展示/上下文快照，两者含义不同。`mentionPersonaIds` 使用稳定角色 ID，消息文本中的 `@姓名` 仅供展示。流结束或失败后均保留已接收正文，记录完成时间、耗时和安全错误信息。

附件 `id` 引用 IndexedDB `media` 表，消息中不嵌入 Base64。每条新消息最多四张图片/表情，正文可为空。`retryMessage` 按原始 `promptMessageId` 恢复同一条用户消息及附件，不创建重复用户消息。发送操作在首次异步等待前保留媒体引用，因此切换会话或卸载输入组件不会提前清理正在发送的图片。持久化消息、表情收藏、草稿和关闭历史后的临时消息分别保留媒体；删除最后一个引用后才清理 Blob。备份版本为 3，包含 Base64 编码的媒体；仍可导入无媒体表的版本 2 备份。

## 3. 九个连接预设

来源：`src/data/providers/presets.ts`。`url` 为基地址，程序还会按协议拼接相应路径，用户不应在基地址末尾重复填写 `/chat/completions`。

| id | 显示名称 | 协议 | 基地址 | 默认模型 |
| --- | --- | --- | --- | --- |
| `doubao` | 豆包 | `openai` | `https://ark.cn-beijing.volces.com/api/v3` | `doubao-seed-2-1-pro-260915` |
| `glm` | GLM · 智谱 | `openai` | `https://open.bigmodel.cn/api/paas/v4` | `glm-4.7` |
| `kimi` | Kimi | `openai` | `https://api.moonshot.cn/v1` | `kimi-k2.6` |
| `deepseek` | DeepSeek | `openai` | `https://api.deepseek.com/v1` | `deepseek-chat` |
| `minimax` | MiniMax | `openai` | `https://api.minimax.cn/v1` | `MiniMax-M2.5` |
| `qwen` | Qwen · 通义千问 | `openai` | `https://dashscope.aliyuncs.com/compatible-mode/v1` | `qwen-plus` |
| `openai` | OpenAI | `openai` | `https://api.openai.com/v1` | `gpt-4o-mini` |
| `anthropic` | Anthropic | `anthropic` | `https://api.anthropic.com/v1` | `claude-sonnet-4-5` |
| `gemini` | Google Gemini | `gemini` | `https://generativelanguage.googleapis.com/v1beta` | `gemini-2.5-flash` |

预设还包含 `glyph`、`note`、`consoleUrl`、`hints` 字段，用于 UI 图标、说明、官方密钥管理/控制台地址和提示。预设更新不等于迁移已保存的连接和角色覆盖值。

公开契约：

```ts
interface ProviderPreset {
  id: string; name: string; type: ProviderType;
  url: string; model: string; glyph: string;
  note: string; consoleUrl: string; hints: string;
}
const providerPresets: ProviderPreset[];
function presetForUrl(baseUrl: string): ProviderPreset | undefined;
function connectionModelWarning(
  connection: Pick<AiConnection, "providerType" | "baseUrl" | "defaultModel">
): string | undefined;
```

`presetForUrl` 先识别精确主机 `api.moonshot.cn` / `api.moonshot.ai`；MiniMax 使用 `/^(api\.)?minimaxi?\.(com|cn|io)$/`；Qwen 识别主机名含 `dashscope` 或 `aliyuncs.com` 的情况；其余与预设 URL 主机精确比较。地址无法解析返回 `undefined`。这是 UI 预设提示规则，不能当作可信域名校验。

`connectionModelWarning` 仅对 `openai` 协议、上述两个精确 Moonshot 主机、去空格并转小写后为 `kimi-k2.5` 的默认模型返回警告。当前警告文案指出该型号于 2026-08-31 下线，建议获取模型列表或更新配置；此处是项目内置提示，并未在线验证供应商状态，也不会自动改写保存值。

## 4. Provider 公开 API

来源：`src/data/providers/index.ts`。

```ts
interface AiProvider {
  readonly type: ProviderType;
  testConnection(connection: AiConnection, signal?: AbortSignal): Promise<ProviderHealth>;
  streamChat(connection: AiConnection, request: ChatRequest,
             signal: AbortSignal): AsyncIterable<CompletionChunk>;
  estimateUsage(result: { usage?: TokenUsage }): Promise<TokenUsage | null>;
}
function openAiPayload(base: string, request: ChatRequest): Record<string, unknown>;
function getProvider(type: ProviderType): AiProvider;
```

`getProvider` 返回协议实例；运行时出现未知值时回退到 OpenAI 实例。内部 `Provider` 类不导出；`streamChat` 的实现返回 `AsyncGenerator<CompletionChunk>`，对外接口仅承诺可异步迭代。生成前校验基地址、可用 Key、连接启用状态及模型非空。没有后台队列或自动重试。

### 4.1 上游请求 URL 与鉴权

三个协议均为 `POST` JSON，请求包含 `Content-Type: application/json`。以下 `base` 是校验并移除末尾一个 `/` 后的连接基地址。

| 协议 | URL | 额外请求头 |
| --- | --- | --- |
| `openai` | `${base}/chat/completions` | `Authorization: Bearer ${key}` |
| `anthropic` | `${base}/messages` | `x-api-key: ${key}`；`anthropic-version: 2023-06-01`；`anthropic-dangerous-direct-browser-access: true` |
| `gemini` | `${base}/models/${encodeURIComponent(model.replace(/^models\//, ""))}:streamGenerateContent?alt=sse` | `x-goog-api-key: ${key}` |

Gemini Key 只进请求头，不拼接到查询参数。

OpenAI 基础请求体：

```ts
{ model, messages, max_tokens: maxOutputTokens, stream: true, temperature }
```

`openAiPayload` 根据主机做下列差异化处理。域名判断均为 `hostname === domain || hostname.endsWith("." + domain)`，不会把 `moonshot.cn.example.com` 当作 Moonshot。

| 域名族 | 正常聊天与探测均适用的参数规则 |
| --- | --- |
| `minimax.cn`、`minimax.io`、`minimaxi.com`、`minimax.chat` | 删除 `max_tokens`，使用 `max_completion_tokens`；模型名匹配 `/minimax-m3/i` 时不发温度，其余将温度限制到 `[0.01, 1]` |
| `moonshot.cn`、`moonshot.ai` | 模型名匹配 `/kimi\|thinking\|reasoner/i` 时省略温度；其他模型保留原温度 |
| `bigmodel.cn`、`z.ai` | 温度限制到 `[0, 1]` 并四舍五入到两位小数 |
| 其他 | 保留传入温度 |

仅 `openai.com`、`deepseek.com`、`volces.com`、`aliyuncs.com`、`dashscope-intl.aliyuncs.com` 域名族添加 `stream_options: { include_usage: true }`。

Anthropic 请求体把所有 system 消息用两个换行拼成 `system`，其余消息保留 `user`/`assistant` 和字符串 `content`：

```ts
{ model, system, messages, temperature, max_tokens: maxOutputTokens, stream: true }
```

Gemini 请求体为：

```ts
{
  systemInstruction: { parts: systemMessages.map(m => ({ text: m.content })) },
  contents: nonSystemMessages.map(m => ({
    role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }]
  })),
  generationConfig: { temperature, maxOutputTokens }
}
```

### 4.1.1 图片能力与协议转换

`connection.supportsImages` 是连接设置中的图片理解开关。所有服务的新连接默认开启，旧配置缺少此字段时也使用开启的默认值；明确保存的 `false` 保持关闭。此开关不按模型名称猜测能力，也不代表账户已获服务授权。新发送的普通图片和自定义图片/GIF 表情均要求该次发言涉及的连接全部启用此开关，否则在写入用户消息或发起请求前抛 `IMAGE_UNSUPPORTED`，页面保留草稿供用户更改配置。群聊按本次候选角色或显式提及目标检查，不会将表情退化为名称后继续发送。系统面板插入的 Unicode 表情属于正文，不是图片附件。

开启图片能力时，普通图片和表情均使用本地文件的真实字节。上下文先按完整消息裁剪，再把保留附件解析成内联 Data URL，避免读取已被裁剪的历史媒体。传给模型的文字仅标注 `[图片]` 或 `[表情]`，文件名、数字编号和收藏名称用于本地标识，不能替代图片描述。聊天中保留 GIF 原始动画，发给模型的仅为本地转换并压缩的静态 PNG；不会把远程网址或本地内部引用当作已传送图片。

旧图片或表情进入未开启图片理解的连接历史时，显式标注“当前连接未启用图片理解，无法查看图片内容”或对应的表情提示；这只是历史能力边界，不是新附件发送的降级路径。Android 原生定时任务不读取本地图片字节，其标记规则见平台接口说明。

| 协议 | 图片内容块 |
| --- | --- |
| OpenAI 兼容 | `{type:"image_url",image_url:{url:"data:image/png;base64,..."}}`，保留消息数组 |
| Anthropic | `{type:"image",source:{type:"base64",media_type:"image/png",data:"..."}}` |
| Gemini | `{inlineData:{mimeType:"image/png",data:"..."}}`，放入 `contents[].parts` |

三种协议均接受本地 JPEG、PNG、WebP 内联字节；系统消息保持文字。缺失附件产生 `MEDIA_UNAVAILABLE`，未解析引用、外部图片 URL 或不支持的格式产生 `MEDIA_FORMAT`，不会静默省略图片后继续声称识别成功。连接探测仍只发送文字，不消耗用户附件。

### 4.2 连接探测与精确能力清单

`testConnection` 使用连接的 `defaultModel`，发送唯一用户消息 `Reply with OK.`，温度请求值 `0`、初始输出上限 `128`。它必须完整消费响应、收到非空正文及有效结束标识后才成功；只收到 HTTP 200 或推理内容不算成功。成功返回 `{ ok: true, latencyMs: Math.round(耗时), models: [defaultModel], message: "连接成功，模型已返回响应。" }`；失败直接抛错，不返回 `ok: false`。

仅探测路径启用下列扩展；正常聊天不因探测而被关闭思考或改成探测预算。除 Gemini 所列精确主机外，域名均使用上一节的域名边界规则；模型判断不区分大小写，但不会主动去除模型前后的空格。

| 域名/协议条件 | 模型清单或匹配 | 探测处理 |
| --- | --- | --- |
| OpenAI，`volces.com` | `/^doubao-seed-(?:2\|1-6)(?:-\|$)/i` | `thinking: { type: "disabled" }` |
| OpenAI，`moonshot.cn` / `moonshot.ai` | 精确 `kimi-k2.5`、`kimi-k2.6` | 关闭思考；温度仍按 Kimi 规则省略 |
| OpenAI，`bigmodel.cn` / `z.ai` | 精确 `glm-4.5`、`glm-4.6`、`glm-4.7`、`glm-4.7-flash`、`glm-5`、`glm-5.1`、`glm-5-turbo` | 关闭思考 |
| OpenAI，`deepseek.com` | 精确 `deepseek-flash`、`deepseek-v4-pro`、`deepseek-v4-flash`、`deepseek-v4-flash-vision-exp` | 关闭思考 |
| OpenAI，MiniMax 四个域名族 | 精确 `minimax-m3` | 关闭思考；`max_completion_tokens` 保持 `128` |
| OpenAI，Moonshot 两个域名族 | 精确 `kimi-k3`、`kimi-k2.7-code`、`kimi-k2.7-code-highspeed` | `max_tokens: 4096` |
| OpenAI，GLM 两个域名族 | 精确 `glm-5.3` | `max_tokens: 4096` |
| OpenAI，MiniMax 四个域名族 | 精确 `minimax-m2.5`、`minimax-m3`、`minimax-m3.1-flash` | `reasoning_split: true`；除 M3 外 `max_completion_tokens: 4096` |
| Gemini，主机精确 `generativelanguage.googleapis.com` | 移除 `models/` 后精确 `gemini-2.5-flash` | `generationConfig.thinkingConfig: { thinkingBudget: 0 }` |

清单之外的模型、代理主机不会收到猜测出来的思考参数。探测仍受 `connection.requestTimeoutMs` 及传输层首字节、空闲截止时间约束。

### 4.3 响应、usage 与完成语义

Provider 将 `Content-Type` 去掉分号后的参数并转小写；仅 `text/event-stream` 走 SSE，其余走普通 JSON。普通 JSON 必须具有对应协议结构及非空正文，产出一个 `done: true` 的 chunk。

| 协议 | 正文来源 | 完成判定 | usage 映射 |
| --- | --- | --- | --- |
| OpenAI | SSE：`choices[0].delta.content`；JSON：`choices[0].message.content` | `finish_reason` 不是 `null` / `undefined` | `usage.prompt_tokens` / `usage.completion_tokens` |
| Anthropic | SSE：`delta.text`；JSON：`content[]` 的 `text` 拼接 | `type === "message_stop"`；普通 JSON 直接完成 | `usage` 或 `message.usage` 的 `input_tokens` / `output_tokens` |
| Gemini | `candidates[0].content.parts[]` 的 `text` 拼接 | `candidates[0].finishReason` 为真值 | `usageMetadata.promptTokenCount` / `candidatesTokenCount` |

usage 数值非有限 number 时归为 `0`；SSE 合并 usage 时，当前字段为非零才覆盖此前值。空正文 usage 事件仍可产出 `content: ""` 的 chunk。OpenAI `reasoning_content` 不被当作回答正文。OpenAI `refusal`、Gemini `promptFeedback.blockReason` 或结束原因为 `SAFETY` / `RECITATION` / `PROHIBITED_CONTENT` 时抛 `PROVIDER`。

SSE 的 `[DONE]` 视为结束并停止读取；协议自己的结束事件也会设置结束状态，但循环仍继续消费直至 EOF 或 `[DONE]`。`ping` 被忽略。JSON 解析失败为 `INVALID_RESPONSE`。流内 `error` 或 `type: "error"` 使用机器码调用 `httpError(0, ...)`，不编造 HTTP 400。HTTP 200 的 JSON 错误体同理。

| 实际结果 | 处理 |
| --- | --- |
| 收到非空正文，且有结束标识 | 最后再产出 `{ content: "", usage, done: true }` |
| 有结束标识但从未有非空白正文 | `EMPTY_RESPONSE` |
| 无结束标识且无非空白正文 | `INVALID_RESPONSE` |
| 有正文但到 EOF 仍无结束标识 | 可重试的 `NETWORK`；聊天层保留正文并标记失败 |

无论成功或异常，Provider 均在 `finally` 调用 `session.close()`。

## 5. 传输接口与资源边界

来源：`src/core/network/transport.ts`。

```ts
function validateBaseUrl(raw: string, allowLocalHttp = false): string;
interface ResponseSession {
  response: Response;
  read(): Promise<ReadableStreamReadResult<Uint8Array>>;
  close(): void;
}
function requestStream(url: string, init: RequestInit, signal: AbortSignal,
                       timeoutMs = 120000): Promise<ResponseSession>;
function sseEvents(session: ResponseSession): AsyncGenerator<string>;
function readJson(session: ResponseSession): Promise<unknown>;
```

`validateBaseUrl` 禁止 URL 用户名、密码、查询参数、hash，仅接受 HTTPS。只有 `import.meta.env.DEV`、显式 `allowLocalHttp`、主机为 `localhost` / `127.0.0.1` / `[::1]` 且协议为 HTTP 四者同时满足，才允许本机 HTTP。失败统一为 `INVALID_URL`。函数不限制 HTTPS 必须属于预设域名。

`requestStream` 使用自己的 AbortController，覆盖传入的 signal，并强制 `redirect: "error"`、`credentials: "omit"`、`cache: "no-store"`、`referrerPolicy: "no-referrer"`。不会附带站点 cookie，也不跟随重定向。

### 5.1 Android 官方智谱原生传输

[`native-glm.ts`](../src/core/network/native-glm.ts) 导出 `fetchProviderResponse(url: string, init: RequestInit): Promise<Response>`，由 `requestStream` 统一调用。只有 Android 原生环境、HTTPS 精确主机 `open.bigmodel.cn` / `api.z.ai`、标准或 Coding Plan 的 `/api/(coding/)?paas/v4/chat/completions`（POST）和 `/api/(coding/)?paas/v4/models`（GET）使用原生插件。禁止非 443 端口、userinfo、query 和 hash；网页、iOS、其他厂商及自定义代理继续使用原 `fetch`。失败不回退重发，避免重复计费。

[`GlmHttpPlugin.java`](../android/app/src/main/java/com/stellatalk/app/GlmHttpPlugin.java) 在原生侧再次验证同一范围，使用系统 HTTPS/TLS 校验，禁止重定向，不传递 Cookie，不输出远端正文、凭据或原生异常。

| 原生方法 | 请求 / 响应 |
| --- | --- |
| `start({id,url,method,headers,body?,timeoutMs})` | 响应头可用后返回 `{status:number, headers:Record<string,string>}`；仅返回 Content-Type、Retry-After。请求头仅接收 Authorization、Content-Type、Accept，须带 Bearer |
| `read({id})` | 返回 `{data:string,done:boolean}`，data 为 Base64 字节；每次至多 16 KiB，总响应上限 8 MiB |
| `cancel({id})` | 幂等关闭连接与输入流，并解除未完成的 start/read；插件销毁同样清理全部请求 |

JS 将拉取结果包装为 `Response` / `ReadableStream`，只在下游读取时拉下一块，UTF-8/SSE 解码继续复用原解析器。统一计时与 AbortSignal 仍由 `requestStream` 管理；取消、首包、空闲、整体超时均终止原生连接。原生限制最多 4 个活动请求，使用独立 I/O 与资源清理线程。原生桥日志沿用应用的关闭设置。

多模态请求的 JSON 正文由原生桥原样传递；JS 与 Java 均将请求 UTF-8 大小限制为 16 MiB，响应仍限制为 8 MiB。请求超过上限抛 `MEDIA_TOO_LARGE`，提示减少附件，且不会自动改走浏览器再次发送。原生定时执行器暂不读取图片字节，其历史中会保留图片/表情标识并明确说明无法查看内容。

GLM-5.3 探测保留 4096 token 预算，显式开启思考并使用 `reasoning_effort: "low"`；普通聊天不改变用户输出上限或模型默认思考策略。不能把只返回推理的响应当作连接成功。

### 5.2 共用计时与解析

| 截止时间 | 实现 |
| --- | --- |
| 整体 | `Math.max(100, timeoutMs)`，超时 `TIMEOUT` |
| 首字节 | `Math.min(30000, timeoutMs)`，从调用开始计时，直到读到第一段有字节的数据，超时 `FIRST_BYTE_TIMEOUT` |
| 流空闲 | 首字节后每次读取非结束分片重置，`Math.min(30000, timeoutMs)`，超时 `IDLE_TIMEOUT` |

三个超时错误均可重试。取消不仅依赖 fetch：每次 `reader.read()` 与 abort Promise 竞速，避免底层 reader 卡住时无法退出。`close()` 清理全部计时器和外部监听器、abort 请求并取消 reader；调用者必须完成资源释放。

非 2xx 保留真实 HTTP 状态，仅 400/403/404/429 会尝试在受限错误体中提取 `code`、`type`、`error.code/type/status`。错误体最多按 32768 个解码字符用于解析，等待上限为 `Math.min(5000, timeoutMs)`；损坏、断流或超时仍保留已有 HTTP 分类。外部 signal 已取消时优先返回 `CANCELLED`。成功响应却没有 `response.body` 为 `INVALID_RESPONSE`。

`sseEvents` 支持 UTF-8 跨分片、CR / LF / CRLF、跨分片 CRLF、多行 `data:`、最后未用空行结束的事件。只提取 `data:`，忽略注释及其他字段；多行 data 用 `\n` 合并，移除冒号后至多一个空格。缓冲和单事件上限各为 `4 * 1024 * 1024` 个 JavaScript 字符。`readJson` 解码正文上限为 `8 * 1024 * 1024` 个字符，越限或 JSON 不合法为 `INVALID_RESPONSE`。

## 6. 模型发现

来源：`src/core/network/models.ts`。

```ts
function listConnectionModels(
  connection: AiConnection,
  options: { key?: string; signal: AbortSignal }
): Promise<string[]>;
```

该函数返回经过清洗、去重、`localeCompare` 排序的模型 ID 数组；不直接修改连接默认模型。使用去空格后的显式 `options.key`，否则读取 `connection.apiKeyRef`。GET `${base}/models`，发送 `Accept: application/json`，鉴权头按三种协议对应规则设置；Anthropic 同时保留版本及浏览器直连标志。

| 协议 | 查询参数与分页 | ID 来源 |
| --- | --- | --- |
| OpenAI | 单页 | `data[].id` |
| Anthropic | `limit=100`，后续 `after_id`；仅 `has_more === true` 且 `last_id` 为字符串时继续 | `data[].id` |
| Gemini | `pageSize=100`，后续 `pageToken`，读取 `nextPageToken` | `models[].name`，去掉开头 `models/` |

最多 20 页；游标重复即停止。Gemini 项目如果明确提供 `supportedGenerationMethods` 且不含 `generateContent` 则跳过。ID 须为去空格后非空字符串、长度不超过 200，所有字符码均至少为 32。目标数组结构不合法为 `INVALID_RESPONSE`；JSON 错误体的机器码经 `httpError(0, ...)` 分类；每页 `finally` 关闭 session。

## 7. 上下文与文本估算

来源：`src/core/network/context.ts`。

```ts
const estimateTokens: (text: string) => number;
function buildContext(system: string, messages: Message[], budget = 12000,
                      options: { supportsImages?: boolean } = {})
  : ChatRequest["messages"];
```

`estimateTokens` 按 Unicode 码点遍历，非 ASCII 计 1、ASCII 计 0.28，最后向上取整。它是本地近似预算，不是供应商 tokenizer 或账单依据。

上下文仅保留正文或附件非空、非 system 且 `status === "sent"` 或发送者为 user 的消息；user 映射到 `user`，其他映射到 `assistant`。system 占用估算值加 12，每条消息额外加 6。优先为最新一条用户消息保留预算；system 和最新用户消息连同开销放不下时抛 `CONTEXT_LENGTH`，不会静默截短最新用户输入。

本地压缩图片按每张 3072 的固定保守额度估算，文字部分仍按 `estimateTokens` 计算，不把 Base64 长度当成文本 token。这是上下文选择启发式，不是厂商实际计费；真实 usage 仍取服务返回值。旧图片按整条消息裁剪，最新用户消息中的图片不会为凑预算被悄悄丢弃。附件预算会与用户设置的输出上限共同作用，四张图片加较长提示可能需要减少附件或降低输出上限。

引用快照被格式化为：

```text
引用消息（发送者姓名）：
引用正文

我的回复：
用户消息正文
```

引用正文最多占 1024 的估算预算；最新用户消息可按剩余预算缩小引用，旧消息引用按 1024 上限处理。扣除引用格式与省略号成本后，按码点安全裁剪并追加 `…`。历史从后往前选取整条消息：位于最新用户消息之后且放不下的消息可以跳过，更早历史放不下则停止。返回顺序恢复为正序，非空 system 放最前。

## 8. 聊天编排公开 API

来源：`src/core/network/chat.ts`。所有异步方法都是客户端调用，返回 `Promise<void>` 不代表把助理消息作为返回值交给调用方；UI 通过运行状态、实时消息及仓库刷新读取结果。

```ts
const chatRuntime: {
  active: Record<string, {
    personaId: string; round: number; calls: number; tokens: number; phase: string;
  }>;
  revision: number;
}; // Vue reactive 对象
interface SendOptions {
  attachments?: MessageAttachment[];
  mentionPersonaId?: string;
  mentionPersonaIds?: string[];
  retry?: boolean;
  summary?: boolean;
  retryUserId?: string;
  replyTo?: MessageReplyReference;
}
function getEphemeralMessages(conversationId: string): Message[];
function getLiveMessages(conversationId: string): Message[] | undefined;
function stopGeneration(conversationId: string): void;
function skipCurrent(conversationId: string): void;
function cancelAll(): void;
function sendMessage(conversation: Conversation, text: string,
                     options: SendOptions = {}): Promise<void>;
function retryMessage(conversation: Conversation, message: Message): Promise<void>;
```

`getEphemeralMessages` 返回此页内存消息，无记录时为 `[]`；`getLiveMessages` 返回正在执行会话的工作消息数组，没有运行任务时为 `undefined`。它们不是只读拷贝，调用者应按读取接口使用。`chatRuntime.active` 只在执行期间存在，结束后移除；每次变更递增 `revision` 并触发 `window` 事件 `stellatalk:changed`。

### 8.1 发送、停止及消息生命周期

`sendMessage` 先进入 `withRuntimeJob("chat", conversation.id, ...)`；浏览器支持 Web Locks 时尝试获取 `stellatalk:chat:${id}`，`ifAvailable: true`，占用时立即 `BUSY`。同页 controls 也防止并发；离线检查失败抛 `OFFLINE`。随后读取配置、近期历史、群成员及角色，验证可用连接和 Key。

普通发送先校验附件和连接图片能力，再保存去空格后的 user 消息与附件元数据；正文和附件均为空时不创建消息、不生成回复，纯图片或纯表情附件可以发送。`retry` / `summary` 不再新建 user 消息。引用快照的姓名最多保留 100 个 UTF-16 单元、正文最多 4000 个，使用 `slice`；不同于上下文引用的码点裁剪。

助理消息先设为 `streaming`，记录 `senderPersonaId`、有效模型和最近合法 user 的 `promptMessageId`。`createdAt` 至少为上一条消息时间加 1，以保证本次串行生成顺序。每个 chunk 追加正文并更新 usage；UI 每片可刷新，持久化节流间隔至少 300ms，最终状态额外写入一次。

成功为 `sent`；异常经 `safeError` 转为 `failed` 或 `cancelled`，保留正文和本地安全错误信息。finally 设置 `completedAt`、`durationMs`；缺少 completion usage 时用 `estimateTokens` 补值，累加本轮用量供展示，不以累计 Token 中断群聊。错误被记录在助理消息中，生成内部不一定向 `sendMessage` 调用者重新抛出；配置、锁和存储等外围错误仍可能拒绝 Promise。

`stopGeneration` 同时 abort 整个会话执行和当前请求；`skipCurrent` 只 abort 当前请求，后续群成员仍可继续。`cancelAll` 停止所有运行任务、清空当前内存消息并发出变更通知，不等同于删除 IndexedDB 历史。

### 8.2 system 内容、单次预算和私聊

每次生成拼接：角色 system prompt、可选长期记忆、群名/角色身份/群规则、禁止回复前添加身份前缀的提示、额外调度或总结指令。其他群成员的历史助理消息被包成 `群成员「姓名」的历史发言：\n正文`，仍作为 assistant 上下文，避免错当本角色自己的发言。

单次输出上限是 `max(1, min(persona.maxOutputTokens, 15000, outputCeiling))`，私聊和群聊一致。群聊不设累计输出 Token 额度，旧 `Space.maxOutputTokens` 在执行时忽略。上下文预算固定为 `16000 - 本次输出上限`。这不是对上游模型真实上下文窗口的动态查询。

私聊普通模式只调用一个角色；总结模式调用同一角色并附加“请总结本次对话的要点、结论与待办。”。长期记忆文本会进入 system；`Conversation.summary` 是总结结果存档，本路径没有将它自动拼回 system。

### 8.3 群成员、提及与轮次

群成员按 `SpaceMember.sortOrder` 排序；找不到的角色被过滤，最终为空时为 `CONFIGURATION`。提及数组最多 100 项，每项为非空字符串且长度不超过 200；单独提及字段同样校验。两者按首次出现顺序去重。提及必须属于当前群；私聊只能提及当前私聊角色。`mention` 策略的普通发送必须指定至少一名角色。

发送前会检查全部候选角色的配置：有提及则检查提及目标，否则检查全部成员。显式提及时，按指定顺序逐个回复，受调用数限制，不启动多轮主持调度。

群运行是否可继续：未整体取消、`calls < max(1, space.maxCalls)`。轮次最多 `max(1, space.maxRounds)`；调用数包含主持安排、正式发言、总结，tokens 累加每次 completionTokens 但不限制后续回复。

`round_robin` 每轮按成员顺序发言。`moderator` 使用第一个标记主持人的角色，找不到则用第一名成员；为总结预留一次调用。讨论阶段还要求 `calls < maxCalls - 1`。

可用调用次数足够时，主持人先输出 JSON `{ "personaId": "成员ID", "done": false }` 安排下一位；该内部调用输出上限最多 128，并计入调用次数。只有合法成员 ID 和 boolean `done` 才接受，否则按固定顺序回退。剩余调用次数较少时直接固定顺序以保留总结。主持人调度失败会结束本次执行；成功的内部调度消息不展示、不保存，失败/取消的内部消息会作为可见消息保存。

主持人返回 `done: true` 且仍有可用调用次数时立即总结；达到轮次上限后，`moderator` 策略仍有可用调用次数则总结。普通成员单次生成失败被记录，外层调度可能继续。`summary: true` 由主持人直接总结当前讨论，仍受调用次数限制。

### 8.4 重试和总结存档

`retryMessage` 重新从内存或数据库获取被选助理消息，校验其确属当前会话。优先按 `promptMessageId` 定位原始 user；旧数据没有该字段时，按 `(createdAt, id)` 顺序从前面的内存消息和每页 200 条的数据库历史向前寻找最近 user。找不到合法 user 为 `CONFIGURATION`。

重试调用 `sendMessage`，设置 `retry: true`、`retryUserId` 和原角色的单独提及 ID；不复制 user 消息、不覆盖旧回复，创建新的助理消息。上下文限定为原始 user 及其之前近期历史，排除后来的对话，避免重试旧问题时带入新问题。

总结也是普通助理生成过程；仅在允许持久化、状态为 `sent` 且正文非空时更新 `db.conversations.summary`。失败、取消、空总结不会覆盖旧摘要。关闭历史时总结仅留在本页内存。

### 8.5 持久化与显示清理

近期历史通过 `repo.messages(conversationId, before, 200)` 读取，合并当前内存消息，按 ID 去重、按 `(createdAt, id)` 排序。`settings.historyEnabled` 只控制新消息是否写入，并不阻止读取之前已存在的持久化历史。启用时通过 `repo.saveMessage({ ...message })` 写入；禁用时写入模块内 ephemeral Map。存储失败为 `STORAGE`。

消息显示与送入上下文前使用下列公开函数，来源 `src/data/message-content.ts`：

```ts
function assistantContent(content: string, personaId?: string, streaming = false): string;
function readableMessage(message: Message): Message;
```

`assistantContent` 只移除正文开头形如 `[角色: ...]` / `【角色: ...】` 且身份为当前 persona ID 或 UUID 的内部标记，保留普通角色叙述；流式模式暂时隐藏尚未拼完整的潜在标记。`readableMessage` 对 assistant 应用此清理，正文不变返回原对象，变化时返回浅拷贝；这不会重写旧数据库历史。

### 8.6 直接依赖的仓库与运行接口

以下仅列聊天路径实际依赖的辅助公开成员，不是整个数据仓库的完整 API 清单。来源为 `src/data/repositories/index.ts`、`src/core/security/runtime.ts`、`src/core/security/credentials.ts`。

```ts
type MessageCursor = Pick<Message, "createdAt" | "id">;
repository.messages(conversationId: string, before?: number | MessageCursor,
                    limit = 50): Promise<Message[]>;
repository.saveMessage(message: Message): Promise<void>;
repository.saveMessages(messages: Message[]): Promise<void>;
repository.getSettings(): Promise<AppSettings>;
withRuntimeJob<T>(kind: "chat" | "schedule", resourceId: string,
                  action: () => Promise<T>): Promise<T>;
assertRuntimeCurrent(kind: "chat" | "schedule", resourceId: string): Promise<void>;
credentials.has(ref: string): boolean;
credentials.get(ref: string): string;
```

上面按“对象.成员”展示调用签名，不是可直接粘贴编译的独立函数声明。仓库分页接受旧式时间游标或 `(createdAt, id)` 游标，`limit` 必须为 1–1000 的整数；按组合索引读取较旧记录，返回正序消息并应用 `readableMessage`。消息写入在事务中校验记录、会话及角色关联，阻止更改已有消息所属会话；更新 `lastMessageAt` 时取原值和消息时间的最大值。

`withRuntimeJob` 使用 IndexedDB settings 租约，并在支持时持有 `stellatalk:data` 共享 Web Lock；租约有效期 120000ms，每 30000ms 续期，同类同资源已有未过期任务时抛 `JOB_BUSY`，数据替换进行中抛 `DATA_REPLACING`。finally 释放租约。`assertRuntimeCurrent` 防止旧任务在数据替换后继续写入。因租约位于 `sendMessage` 的会话 Web Lock 之前，跨页竞争也可能先表现为 `JOB_BUSY`，并非一定为 `BUSY`。

`credentials.has` 只有本页 vault 已有 Key 且该引用没有存储错误时才为真；`get` 返回该 Key，缺失、旧版凭据未恢复或存储错误时抛本地 Error。聊天配置和 Provider 生成会先用 `has` 转为 `CREDENTIAL_LOCKED`。模型发现支持临时显式 Key，因此与生成前检查路径不同。

## 9. 提及、引用和页面调用

来源：`src/views/chat/useMentions.ts`、`src/views/chat/ConversationView.vue`。

```ts
function useMentions(
  draft: Ref<string>,
  textarea: Ref<HTMLTextAreaElement | undefined>,
  candidates: Ref<Persona[]>,
  conversationId: Ref<string>,
  disabled: Ref<boolean>
): {
  open: Ref<boolean>; query: Ref<string>; active: Ref<number>;
  composing: Ref<boolean>;
  filtered: ComputedRef<Persona[]>;
  selectedIds: ComputedRef<string[]>;
  close(): void;
  sync(): void;
  show(personaId?: string): void;
  choose(personaId: string): number | void;
  keydown(event: KeyboardEvent): boolean;
  startPress(event: PointerEvent, personaId?: string,
             activate?: (personaId?: string) => void): void;
  contextPress(personaId?: string,
               activate?: (personaId?: string) => void): void;
  movePress(event: PointerEvent): void;
  cancelPress(): void;
  restore(ids: string[]): void;
  beforeInput(event: Event): void;
};
```

源码未显式命名返回类型，上述为其公开成员的类型推导；当前 Vue 类型下 `Ref<T>` 的完整显示为 `Ref<T, T>`。`choose` 的准确推导返回为 `number | void`，成功时给出插入后光标位置，其他路径不返回数值。`startPress` 和 `contextPress` 的 `activate` 默认均为 `show`。

- `open` / `query` / `active` 表示候选框状态，`composing` 由页面绑定输入法状态；`filtered` 按角色名的本地化小写包含匹配 query。
- `sync` 取光标之前最后一个 `@`；查询含空白或另一个 `@`、输入法组合中或被禁用时关闭候选框。`show` 记录选区与会话快照，按可选 ID 定位高亮。
- `choose` 插入 `@姓名` 加一个空格，并保存内部 token `{ personaId, label, start, end }`；偏移使用 textarea 的 UTF-16 位置。只有当前会话、有效候选和开启状态才接受选择。
- `selectedIds` 只收集 token 文本仍匹配且角色仍在候选中的 ID，并去重；手打同名 `@姓名` 不会自动成为可靠提及 ID。
- 同步 draft watcher 跟踪编辑范围，平移后方 token 并删除与改动重叠的 token；`beforeInput` 提供实际选区及删除方向线索，降低重复文本造成的位置歧义。`restore` 可根据原 ID 和现有姓名文本重建 token，避免复用同一位置。
- `keydown` 在 IME、`isComposing`、keyCode 229 时返回 false；Escape 关闭并阻止默认行为，上下箭头循环，Tab 关闭，Enter 返回 true 交由页面完成选择。
- `startPress` 为 500ms 长按，移动超过 10px 取消；触发时再次核对会话快照。`contextPress` 避免同次长按重复触发。会话切换会清理候选、token、输入法状态和长按；禁用或卸载也清理长按计时器。

页面发送时先快照 `selectedIds` 和 `replyTo`，再调用 `sendMessage({ ...conversation }, trimmedText, { mentionPersonaIds, replyTo })`。如果外围失败且没有新 user 消息落下，会恢复原草稿、提及 token 和引用；已保存 user 后生成失败则保留对应失败助理消息。

引用操作优先取当前消息元素内的选中文字，否则取整条正文；保存原 message ID、当前发送者显示名和裁剪后正文。人工重试调用 `retryMessage`；总结按钮调用 `sendMessage(conversation, "", { summary: true })`。这些页面动作都复用前述内部聊天流程，没有另一个独立 HTTP 业务接口。

### 9.1 图片与表情底部面板

`MediaComposer` 负责本地图片选择、导入、草稿附件保留及表情收藏，`ConversationView` 将图片、表情按钮放在发送按钮左边。表情入口展开聊天底部面板，内部通过 `RouterView` 显示 `/chats/:id/stickers/system` 和 `/chats/:id/stickers/mine` 两个实际子路由；两者共用父会话实例，切换或返回不会重建聊天。系统面板发送 `emoji(string)` 以插入正文，我的面板发送 `select(attachment, stickerId)`、`remove(stickerId)`、`import()`，具体媒体读写仍由输入组件与仓储完成。

内置 `system-default` 表情包提供常用、心情、手势、生活四分类，配置中的稳定表情包/分类 ID 供以后扩展整理和下载使用；当前仅有本地内置 Unicode 表情与用户导入收藏，没有在线表情商店、下载 API 或远程分类同步。

## 10. 安全错误接口

来源：`src/core/error/index.ts`，`SafeError` 类型见 `src/data/models/index.ts`。

```ts
class AppError extends Error implements SafeError {
  readonly code: string;
  readonly retryable: boolean;
  readonly retryAfterSeconds?: number;
  readonly safeMessage: string;
  readonly diagnosticId: string;
  readonly httpStatus?: number;
  constructor(code: string, retryable = false,
              retryAfterSeconds?: number, httpStatus?: number);
}
function httpError(status: number, codes: unknown[] = [],
                   retryAfter?: string | null, now = Date.now()): AppError;
function safeError(error: unknown): SafeError;
```

`AppError` 只使用本地安全文案，生成随机 `diagnosticId`。真实状态是 400–599 的整数时追加 `（HTTP n）`；`status: 0` 不产生 HTTP 后缀。未知 code 使用 `PROVIDER` 文案，但保留传入的 code。RATE_LIMIT 可追加建议等待秒数。

### 10.1 完整内置错误码表

`retryable` 不是单纯由 code 决定，构造器可显式传入；表内列的是当前主要产生位置的行为。

| code | 本地 safeMessage | 主要语义/重试行为 |
| --- | --- | --- |
| `CONFIGURATION` | 请检查角色、模型与 AI 连接配置。 | 配置或关联无效；默认不可重试 |
| `CREDENTIAL_LOCKED` | 此连接尚未保存可用的 API Key，请到连接设置中输入。 | 缺少当前可用凭据 |
| `INVALID_URL` | 服务地址须使用 HTTPS；开发时可显式允许本机 HTTP。 | URL 规则不符 |
| `AUTHENTICATION` | 服务拒绝了凭据，请检查 Key 与模型访问权限。 | 认证失败 |
| `RATE_LIMIT` | 服务请求过于频繁，请稍后手动重试。 | HTTP 分类时可重试，可带等待秒数 |
| `QUOTA_EXCEEDED` | 服务余额、用量或支出额度已用尽，请检查账户计费与额度设置。 | 账户余额/额度不足 |
| `CONTEXT_LENGTH` | 服务无法处理当前上下文，请缩短消息或降低输出上限。 | 本地或上游上下文超限 |
| `MODEL_UNAVAILABLE` | 模型或推理接入点不存在、尚未开通或未启用，请检查完整模型 ID、接入点状态和模型开通情况。 | 模型/接入点无效或未开通 |
| `PERMISSION_DENIED` | 当前账号或 API Key 没有使用此服务或模型的权限，请检查服务开通情况和授权范围。 | 权限不足 |
| `INVALID_PARAMETER` | 服务不支持当前请求参数，请检查模型、服务协议和参数设置。 | 参数不兼容 |
| `IMAGE_UNSUPPORTED` | 发送图片或表情需要图片理解，请在连接设置中选择支持识图的模型并启用图片理解。 | 新图片/表情附件涉及的连接未开启图片理解；发送前拒绝并保留草稿 |
| `MEDIA_UNAVAILABLE` | 图片附件不可用，请重新添加后发送。 | 本地附件缺失或元数据不一致 |
| `MEDIA_FORMAT` | 图片格式暂不支持，请使用 JPEG、PNG 或 WebP。 | 未解析媒体引用、外部 URL 或不支持的图片格式 |
| `MEDIA_TOO_LARGE` | 图片请求过大，请减少附件数量或新建对话后重试。 | 最终请求体超过媒体传输大小限制 |
| `EMPTY_RESPONSE` | 模型已结束响应，但没有返回正文。推理模型可能已用完输出预算，请提高输出上限或检查模型设置后重试。 | 完整结束但没有有效回答 |
| `PROVIDER` | AI 服务返回了错误，请检查连接配置后手动重试。 | HTTP ≥500 的兜底分类可重试，其余默认不可重试 |
| `NETWORK` | 无法连接 AI 服务，请检查网络、服务地址和浏览器直连支持。 | TypeError/截断流通常可重试 |
| `FIRST_BYTE_TIMEOUT` | 等待 AI 服务首个响应超时，请检查连接后重试。 | 可重试 |
| `IDLE_TIMEOUT` | AI 响应流长时间没有数据，已中止请求并保留收到的内容。 | 可重试 |
| `TIMEOUT` | 请求超过整体时间上限，已中止并保留收到的内容。 | 传输超时、HTTP 408/504 可重试 |
| `CANCELLED` | 生成已停止，已保留收到的内容。 | 用户停止/取消 |
| `BUSY` | 该会话正在另一个页面或当前页面生成回复。 | 会话运行锁占用 |
| `DATA_BUSY` | 仍有对话或定时任务正在运行，请等待完成后再恢复或删除数据。 | 数据操作与任务冲突 |
| `DATA_REPLACING` | 本地数据正在恢复或清理，请稍后再试。 | 数据替换进行中 |
| `JOB_BUSY` | 此任务正在另一个页面执行，请等待完成。 | 跨页面任务占用 |
| `INVALID_RESPONSE` | 服务响应格式无法解析，请确认服务协议与模型配置。 | JSON/SSE/结构错误 |
| `INTERRUPTED` | 页面中断了上一次生成，请手动重试。 | 之前生成被页面中断 |
| `STORAGE` | 本地数据保存失败，请检查浏览器存储空间并导出已有数据。 | 本地保存异常 |
| `OFFLINE` | 当前处于离线状态，请恢复网络后重试。 | 浏览器报告离线 |

### 10.2 HTTP 及异常分类顺序

`httpError` 仅接受字符串机器码，转小写后按如下顺序判断；不以供应商错误文案猜测类型。

1. 401，或 `invalid_api_key` / `authentication_error` / `unauthenticated` → `AUTHENTICATION`。
2. 402 或余额/额度机器码 → `QUOTA_EXCEEDED`。
3. 模型机器码 → `MODEL_UNAVAILABLE`。
4. 权限机器码 → `PERMISSION_DENIED`。
5. 其余 403 → `AUTHENTICATION`。
6. 429 或 `rate_limit_exceeded` / `rate_limit_error` → 可重试的 `RATE_LIMIT`。
7. 408 / 504 → 可重试的 `TIMEOUT`。
8. 413 或 `context_length_exceeded` → `CONTEXT_LENGTH`。
9. 参数机器码 → `INVALID_PARAMETER`。
10. 其余 → `PROVIDER`，仅 status ≥500 时可重试。

准确机器码集合：

```text
额度：insufficient_quota, insufficient_balance, balance_insufficient,
credit_balance_too_low, exceeded_current_quota_error,
organization_usage_limit_exceeded, organization_spend_limit_exceeded,
billing_hard_limit_reached, arrearage, accessdenied.unpayed, quotaexceeded,
operationdenied.overduesuspended, operationdenied.unpaidsuspended,
operationdenied.arrearage

模型：model_not_found, invalidendpointormodel.notfound,
invalidendpointormodel.modelidaccessdisabled, invalidendpoint.closedendpoint,
modelnotopen

权限：permission_denied, permission_error, operationdenied.servicenotopen,
operationdenied.permissiondenied

参数：invalid_argument, invalid_request_error, invalidparameter,
invalidparameter.unsupportedparameter, missingparameter
```

`Retry-After` 长度需小于 100，支持非负数值秒或 HTTP 日期；向上取整，最大 604800 秒。`safeError` 对已有 `AppError` 原样返回；DOMException `AbortError` → `CANCELLED`；`TypeError` → 可重试的 `NETWORK`；其他未知异常 → `PROVIDER`。不把远端正文、异常原文、地址、Key、请求头复制到诊断或消息错误字段。

## 11. 后端接入建议（尚未实现）

本节全部为建议，不是当前存在的业务端点、服务能力或迁移承诺。

建议保留 `ChatRequest`、`CompletionChunk`、`ProviderHealth` 和 `SafeError` 作为前后端共享的基础类型，并在服务端维护上游协议适配和能力清单。若引入应用级 HTTP API，可设计“连接探测”“模型发现”“启动生成”“取消生成”四类职责；路径、鉴权、事件名称和持久化事务须另行定义，不能将上文 TypeScript 函数名视为可请求的 URL。

迁移时需要明确以下边界：

- Key 从本地 `apiKeyRef` 读取改为服务端凭据引用；客户端请求不再携带供应商明文 Key，不复用浏览器直连标志。
- 若后端提供代理 URL，现有按供应商主机匹配的参数能力无法自动识别；应以经过验证的 provider/模型能力数据决定参数，避免把用户填入的 URL 当作可信供应商身份。
- 若后端接受用户基地址，需额外实现服务器侧 URL 和出站访问限制；现有浏览器 HTTPS 校验不是服务器 SSRF 防护。
- 以一次生成的稳定 ID/幂等键区分新发送与人工重试；保留 `promptMessageId`、引用快照、提及 ID、会话顺序、失败状态与部分正文。
- 将取消、首字节、空闲、整体超时和显式结束事件贯通到上游；后端连接断开不能自动等同于模型成功完成。
- 明确群聊调用/输出预算由哪一端拥有，避免前后端双重调度或自动重试导致重复计费；现有 `maxRetries` 不能被误认为已经生效。
- 设计历史开关与持久化归属；“不写新消息”与“不读取旧历史”应分别表达。若需要总结参与后续上下文，另行设计，不能假定当前 `Conversation.summary` 已被使用。
- 延续本地安全错误契约，保留真实 HTTP 状态和可重试标志，服务日志与前端错误提示分离，避免回显密钥或原始错误体。

