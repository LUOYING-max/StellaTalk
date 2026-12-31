# 后端对接方案与接口草案

> **历史设计草案（2026-10-24，基线 `ab26d9e`）**。本文中的服务端 worker、生成任务、AI 网关、媒体上传和远程推送未实现；账号服务与伙伴、AI 连接的加密云同步已经落地，实际 API 以 [`backend/README.md`](../backend/README.md) 和 [`docs/STELL_BACKEND_IDENTITY.md`](STELL_BACKEND_IDENTITY.md) 为准。

> 版本补记（2026-10-25）：上述 Android 1.0.10 是原草案的历史能力快照；当前代码为 `1.0.12 / versionCode 13`。版本基线、Git 发布追踪、API/事件兼容、数据库迁移和回滚规则统一见[后端开发实施文档](BACKEND_DEVELOPMENT.md)第 11 节；现有资源 `version/If-Match` 仅用于并发修改，不代表 API 或软件发布版本。

## 1. 目标与先决决策

目标是保留目前的私聊、多 AI 群聊、伙伴记忆、历史搜索和定时任务体验，将账号隔离、持久化、密钥、AI 调用及可靠调度接到后端。本文不指定后端语言、框架、数据库产品或推送厂商。

开发前需要确定以下产品边界；它们影响实现，但不妨碍先按本文拆分模块：

| 决策 | 建议起点 | 影响 |
| --- | --- | --- |
| 账号方式 | 先确定自有账号 / 第三方身份来源，再选 Cookie 或 Token | 登录流程、跨域、设备管理、注销 |
| AI 费用和 Key | 明确用户自带 Key、平台统一 Key或两者并存 | 凭据归属、配额、计费和模型权限 |
| 业务范围 | 第一阶段仍是单个用户与 AI 伙伴聊天 | 真人人际聊天需要另一套成员、权限与投递模型 |
| 离线策略 | 先在线主数据 + 受控本地缓存 | 若支持离线写入，另加同步日志、冲突和删除墓碑 |
| 后台任务 | 迁为服务端 worker，由服务端唯一调度 | 停用网页执行与 Android 系统闹钟 / 原生执行，多个设备不再自行认领同一任务 |
| 推送渠道 | 按 Android 设备覆盖选型，Web Push 单独评估 | 设备 token、厂商通道、离线送达与点击导航 |
| 关闭历史 | 明确临时处理、云端保留、日志留存和任务结果策略 | 不能未经确认把本地“关闭历史”改成云端永久存储 |

## 2. 总体对接边界

```mermaid
flowchart LR
    Client[Vue / Android WebView] --> API[账号与业务 API]
    Client --> SSE[生成事件流]
    API --> DB[(服务端业务数据)]
    API --> Vault[服务端凭据存储]
    API --> Jobs[生成任务 / 调度任务]
    Jobs --> Worker[AI 编排 Worker]
    Worker --> Gateway[三类上游协议网关]
    Gateway --> AI[第三方 AI]
    Worker --> DB
    Worker --> SSE
    Worker --> Push[远程推送通道]
    Push --> Client
```

- `src/data/repositories/index.ts` 是大部分业务 CRUD 的替换点；部分聊天、任务和页面直接访问 `db`，必须一起梳理，不能仅替换 Pinia。
- 选择“前端编排”或“服务端编排”中的一个作为权威执行方。建议服务端负责上下文、群轮次、预算、密钥和任务；前端只发出生成命令并渲染事件。
- 图片裁剪、文件读取、Markdown 展示、`@` 选择、通知权限和导航保留在客户端；业务校验和资源归属同时在服务端执行。
- `credentials.restore()` 与 AndroidKeyStore 是本机能力。服务端不能要求上传设备密钥或依赖 `apiKeyRef` 解密客户端密文。
- Android 当前已有 `NativeTasks`：系统闹钟触发 Java 执行器，本机保存加密快照 / 结果队列，界面恢复时再幂等导入。它不依赖 WebView 常驻，也不是已经实现的云端任务 API；接入服务端时必须处理执行权迁移。

2026-10-25 的 OPPO Android 16 真机排查使用 `1.0.12 / versionCode 13`：初始 `User 0` 包状态为 `stopped=true, notLaunched=false`；启动后的两次前台测试已核对 AI 成功及系统通知 key，通知记录不证明横幅展示。后续锁屏已复现两次闹钟到点未收到广播，系统 `adjustment` 策略将有效投递时间推迟 72 小时；后续两条任务约 19:21 补执行成功，仍未按原计划触发。安装包实际调用了 `setExactAndAllowWhileIdle`，当时锁屏样本的 deviceidle 为 ACTIVE，不能写成普通 Doze 配额问题。断点已定位到手机系统的 Alarm 投递调整，具体厂商设置仍待确定，详见[Android 定时任务排查记录](ANDROID_TASK_DEBUGGING.md)第 6 节。缺少后端不能据此认定为本次故障原因；服务端独立执行可使生成和保存结果不依赖设备在线，但不能保证解除 Android 停止状态、唤醒应用或手机通知展示，推送限制仍须独立真机验收。

## 3. 通用协议

本节是本草案统一约定，不是当前代码中已有的 HTTP 标准。

| 项目 | 草案约定 |
| --- | --- |
| 根地址 | 相对路径 `/api/v1`，生产 HTTPS，开发和生产域名分离 |
| 编码 | 普通请求 / 响应 `application/json; charset=utf-8`；SSE 用 `text/event-stream`；媒体用 multipart |
| 身份 | 全部业务请求鉴权；`ownerId` 从会话身份派生，客户端不能用 `userId` 参数越权 |
| ID | 资源用 UUID 字符串；首次导入允许保留通过校验的客户端 ID；常规创建可由服务器生成 |
| 时间 | JSON 数值，UTC 毫秒；任务额外携带 IANA `timezone` 和本地时间规则 |
| 服务端字段 | `id`、创建/更新时间、执行状态和用量由服务端控制；客户端不得随意写入 |
| 空字段 | PATCH 中缺省代表保持；允许清除的可选字段用 `null`，前端适配为 `undefined`；逐字段定义可清除性 |
| 顺序 | 消息用 `(createdAt, id)` 稳定排序；成员用 `sortOrder`；会话置顶优先，再按活动时间 |
| 并发修改 | 可变实体返回整数 `version`；PATCH / PUT / DELETE 传 `If-Match: "<version>"`；冲突返回 412 |
| 请求追踪 | 响应提供 `X-Request-Id`，错误体提供 `diagnosticId`；不能包含密钥、完整提示词或原始上游错误体 |
| 幂等 | 创建生成、重试、手动任务等计费操作要求 `Idempotency-Key`；相同键+相同载荷返回同一操作，相同键+不同载荷返回 409 |
| 重试 | 客户端不自动重发生成；仅连接查询等只读请求可有限重试。断流后先查既有生成状态 |

普通成功响应：

```json
{"data":{"id":"resource-uuid","version":1}}
```

列表成功响应：

```json
{"data":{"items":[],"nextCursor":null,"hasMore":false}}
```

`cursor` 是服务端生成的不透明字符串，绑定资源、过滤条件和排序。它至少编码消息的 `(createdAt,id)`，不能只用毫秒。API 消息列表统一按旧到新返回单页，`before` 游标获取更早页；前端将更早页拼接到顶部。搜索结果同样定义稳定排序，并用响应里的游标继续，不能自行推算 offset。

错误响应：

```json
{
  "error": {
    "code": "BUSY",
    "safeMessage": "当前会话正在生成回复。",
    "retryable": false,
    "diagnosticId": "request-uuid",
    "providerRequestId": null,
    "details": {"fieldErrors": []}
  }
}
```

| HTTP | 建议错误 | 处理 |
| --- | --- | --- |
| 400 / 422 | `CONFIGURATION` / `VALIDATION` | 字段校验；明确字段，不回显密钥 |
| 401 | `SESSION_EXPIRED` | 重新登录；与上游 Key 无效区分 |
| 403 | `FORBIDDEN` / `NOTIFICATION_REQUIRED` | 资源策略或任务通知前提不满足 |
| 404 | `NOT_FOUND` | 不存在或不属于当前账号的资源 |
| 409 | `BUSY` / `REFERENCED` / `IDEMPOTENCY_CONFLICT` | 活动生成、引用限制、幂等载荷冲突 |
| 412 | `VERSION_CONFLICT` | 拉取最新版本后让用户处理变更 |
| 413 | `PAYLOAD_TOO_LARGE` | 图片、备份、性格或记忆超限 |
| 429 | `RATE_LIMIT` / `QUOTA` | 提供适用的重试时间，不自动重复计费操作 |
| 502 / 504 | `UPSTREAM_ERROR` / `TIMEOUT` | 保留诊断 ID，说明执行状态可能需查询 |

这是后端建议扩展码集合。现有前端的 `SafeError`、`AppError` 和全部已实现错误映射见 [AI 接口](INTERFACES_AI_CHAT.md)。后端返回码需要在统一 API 层映射，不能直接把全部错误显示成“连接配置错误”。

## 4. 资源字段与所有权

完整的当前字段见[数据接口](INTERFACES_DATA.md)，后端 DTO 建议按下表裁剪。所有资源逻辑上归属于登录用户；跨表外键也必须属于同一账号。

| 资源 | 允许客户端编辑的主要字段 | 服务端新增 / 只读字段 |
| --- | --- | --- |
| Connection | `providerType, displayName, baseUrl, defaultModel, enabled, requestTimeoutMs, maxRetries` | `id, credentialConfigured, createdAt, updatedAt, version`；不返回 Key 或本机 `apiKeyRef` |
| Persona | `name, avatar, description, systemPrompt, memory, connectionId, model, temperature, maxOutputTokens, memoryEnabled` | `id, createdAt, updatedAt, version` |
| Space | `name, description, icon, color, groupPrompt, turnPolicy, maxRounds, maxCalls` 及完整成员列表 | `id, createdAt, updatedAt, version` |
| SpaceMember | `personaId, sortOrder, isModerator` | 从路径确定 `spaceId`；成员必须可访问，最多一名主持人 |
| Conversation | 创建时 `kind, personaId/spaceId, title?, chatBackground?`；更新标题、背景、置顶、未读 | `id, summary, lastMessageAt, createdAt, version`；目标类型创建后固定 |
| Message | 生成命令中提交用户 `content, replyToMessageId?, mentionPersonaIds?` | 助手内容、身份、状态、模型、用量、时间、错误、`promptMessageId` 全由服务端产生 |
| Schedule | `name, enabled, scheduleType, localTime, weekdays, timezone, targetType, targetId, prompt, notificationEnabled, missedPolicy` | `id, nextRunAt, createdAt, updatedAt, version`；`nextRunAt` 服务端计算 |
| ScheduleRun | 不提供任意写入 | `id, scheduleId, scheduledFor, startedAt, finishedAt, status, conversationId, errorCode, errorMessage, leaseExpiresAt, retryOf` |
| Settings | `theme, userName, userSignature, userAvatar, userCover, historyEnabled, enterToSend, cancelWhenHidden` | 区分账号偏好和设备偏好；设备行为字段不必全部同步 |

媒体草案第一阶段可兼容原有经校验的内嵌图片；正式媒体存储上线后增加明确的媒体引用字段 / DTO 转换，不直接让现有 `validateAvatar` 接受任意远程 URL。`CredentialRecord`、运行替换标记和设备主密钥不作为业务 REST 资源开放。

## 5. 业务 REST 接口目录

以下每个路径都处于**待实现草案**状态。`{id}`、`{conversationId}` 等是资源 ID，不是用户输入的显示名字。普通成功响应均使用第 3 节包裹；删除成功使用 204，无响应体。

### 5.1 账号入口与连接配置

身份首期已采用 Spring Boot + MySQL，详细契约见 [`STELL_BACKEND_IDENTITY.md`](STELL_BACKEND_IDENTITY.md)。实际实现提供用户名/邮箱登录、邮箱验证码与可撤销 Bearer 会话；该会话目前仅用于身份与资料 API，不表示聊天、AI 凭据或 DSH 远程主机权限已经迁云。

| 方法与路径 | 输入 | 返回 / 规则 |
| --- | --- | --- |
| `POST /api/v1/auth/register` | `username, email, password, displayName?` | 202；若账号信息可用则发送 6 位邮箱验证码，统一响应避免账号枚举 |
| `POST /api/v1/auth/verify-email` | `email, code` | 标记邮箱已验证；验证码 10 分钟过期、最多尝试 5 次、单次使用 |
| `POST /api/v1/auth/resend-verification` | `email` | 202；每账号 1 分钟冷却、每小时最多 5 封 |
| `POST /api/v1/auth/forgot-password` | `email` | 202；统一响应避免账号枚举，发送 6 位重置验证码 |
| `POST /api/v1/auth/reset-password` | `email, code, newPassword` | 设置新密码、验证邮箱并撤销该账号全部会话 |
| `POST /api/v1/auth/login` | `identifier, password` | 返回 30 天 Bearer token、当前账号资料；邮箱未验证时拒绝登录 |
| `POST /api/v1/auth/logout` | Bearer token | 204；撤销当前会话 |
| `GET /api/v1/me` | Bearer token | 返回当前用户 ID、资料和邮箱验证状态 |
| `PATCH /api/v1/me` | Bearer token、允许修改的资料字段 | 更新显示名、头像、简介、语言或 IANA 时区；用户 ID 从会话派生 |

这些接口已实现并接入 Vue 登录/注册页。网页端令牌只保存在当前标签页的 `sessionStorage`；Android 端使用 Keystore 加密的本机凭据存储，重新打开应用可恢复登录。身份 API 不会自动上传当前 IndexedDB 数据。

| 方法与路径 | 输入 | 返回 / 规则 | 当前对应 |
| --- | --- | --- | --- |
| `GET /connections` | `cursor?, limit?` | Connection 列表，不含秘密 | `repository.all().connections` |
| `POST /connections` | 可编辑 Connection 字段 | 201，Connection；先不带 Key | `saveConnection` 新建 |
| `GET /connections/{id}` | 路径 ID | Connection | 本地按 ID 查询 |
| `PATCH /connections/{id}` | 允许字段、If-Match | Connection；变更地址需使旧连接测试结果失效 | `saveConnection` 修改 |
| `DELETE /connections/{id}` | If-Match | 有伙伴引用则 409；成功同时清除服务端凭据 | `deleteConnection` |
| `PUT /connections/{id}/credential` | `{"apiKey":"<用户输入>"}` | `{"credentialConfigured":true}`；一次性接收、加密保存，禁止回显与日志 | `credentials.set` |
| `DELETE /connections/{id}/credential` | 路径 ID | 204；清除秘密 | `credentials.remove` |
| `POST /connections/{id}/models` | 可选 `{"forceRefresh":true}` | `{"models":["model-id"],"checkedAt":...}`；显式获取，不把失败等同聊天不可用 | `listConnectionModels` |
| `POST /connections/{id}/test` | `{"model":"model-id","confirmBillable":true}`，幂等键 | `ProviderHealth`；必须真实拿到非空正文才成功，可能计费 | `AiProvider.testConnection` |

“未保存配置预览测试”如确有需要，应新增受限的 draft 测试端点；不能允许匿名代理任意 URL。现有界面编辑后可直接检测，接入时要明确采用“先保存再测试”还是专用 draft 端点，避免无意保存被取消的配置。

### 5.2 伙伴与空间

| 方法与路径 | 输入 | 返回 / 规则 | 当前对应 |
| --- | --- | --- | --- |
| `GET /personas` | `cursor?, limit?` | Persona 列表 | `repository.all().personas` |
| `POST /personas` | Persona 可编辑字段 | 201，Persona；校验连接归属 | `savePersona` |
| `GET /personas/{id}` | 路径 ID | Persona | 本地伙伴读取 |
| `PATCH /personas/{id}` | 允许字段、If-Match | Persona；性格 / 记忆遵循前端限制 | `savePersona` |
| `DELETE /personas/{id}` | If-Match | 204；级联删除私聊、群聊成员与任务，群聊历史消息保留 | `deletePersona` |
| `GET /spaces` | `cursor?, limit?` | Space 列表，可带成员数 | `repository.all().spaces` |
| `POST /spaces` | `{"space":{...},"members":[...]}` | 201，`{space,members}`；同一事务保存 | `saveSpace` |
| `GET /spaces/{id}` | 路径 ID | `{space,members}` | 空间与成员读取 |
| `PUT /spaces/{id}` | 完整可编辑 `space`、完整 `members`、If-Match | `{space,members}`；成员整体替换且不允许重复 / 多主持人 | `saveSpace` |
| `DELETE /spaces/{id}` | If-Match | 有任务引用则 409；按现有语义级联删除群会话、消息、成员并清理运行引用 | `deleteSpace` |

角色 JSON / TXT / Markdown 导入解析和单角色导出可继续本地完成，再用 Persona API 保存；它们不是独立的模型调用接口。角色文档不携带连接、模型、Key 和聊天历史。

### 5.3 会话、历史与搜索

| 方法与路径 | 输入 | 返回 / 规则 | 当前对应 |
| --- | --- | --- | --- |
| `GET /conversations` | `cursor?, limit?` | 会话及 `preview?`；置顶优先，再按 `lastMessageAt,id` 排序 | `all`、`conversationPreviews` |
| `POST /conversations` | `kind` 及 `personaId` 或 `spaceId`，可选标题 / 背景 | `{conversation,reused}`；按当前用户和目标复用会话，返回权威 ID | `createConversation` |
| `GET /conversations/{id}` | 路径 ID | 会话和当前 `activeGenerationId?` | 会话读取 |
| `PATCH /conversations/{id}` | `title?`, `pinned?`, `unread?`, `chatBackground?`，If-Match | 会话；置顶时间由服务器生成，`null` 清背景 | `setConversationPinned`、`markConversationUnread`、`setConversationBackground` |
| `DELETE /conversations/{id}` | If-Match | 活动生成则 409；删除消息，清理任务运行中的会话引用 | `deleteConversation` |
| `GET /conversations/{id}/messages` | `before?, limit=50`，建议最大 200 | Message 列表与分页游标，单页旧到新 | `messages` |
| `GET /conversations/{id}/messages/search` | `q`, `before?, limit=50` | 全部已保存正文检索，大小写规则对齐本地；单页旧到新 | `searchMessages` |
| `GET /conversations/{id}/messages/{messageId}/context` | `radius=25`，建议最大 100 | `{targetId,items,beforeCursor,afterCursor}`，目标及前后窗口 | `messagesAround` |

客户端打开会话时显式提交 `unread:false`；不能仅因后台列表刷新就清除未读。当前未读没有计数语义。历史搜索不能只筛选已经加载的最近消息。是否支持独立编辑 / 删除单条消息是新增产品能力，本阶段不默认开放。

### 5.4 生成、停止、跳过、重试与总结

| 方法与路径 | 输入 | 返回 / 规则 | 当前对应 |
| --- | --- | --- | --- |
| `POST /conversations/{id}/generations` | `content, mentionPersonaIds?, replyToMessageId?`；幂等键 | 202，`{generationId,userMessageId,status,eventsUrl}` | `sendMessage` |
| `POST /conversations/{id}/messages/{messageId}/retry` | 空 JSON；幂等键 | 202，同上；目标须是助手消息，保留旧记录，追溯原用户消息 | `retryMessage` |
| `POST /conversations/{id}/summary` | 空 JSON；幂等键 | 202，生成 ID；总结也调用 AI 并计预算 / 费用 | `sendMessage(...,{summary:true})` |
| `GET /generations/{generationId}` | 路径 ID | 状态、消息 ID、终止原因、最新序号和用量 | 新增服务端操作状态 |
| `GET /generations/{generationId}/events` | `afterEventId?`，或 Last-Event-ID | SSE，按第 6 节；不启动第二次生成 | 当前 live messages 的服务端替代 |
| `POST /generations/{generationId}/cancel` | 空 JSON；幂等键 | 当前状态；中断当前及后续发言，尽力取消上游 | `stopGeneration` |
| `POST /generations/{generationId}/skip` | `{"messageId":"当前发言消息ID"}`；幂等键 | 当前状态；仅群聊跳过当前角色，不停止整个群轮次 | `skipCurrent` |

不暴露 `POST /messages` 让客户端任意伪造助手消息、用量或完成状态。允许持久化的模式下，用户消息入库和 generation 创建在服务端同一事务完成；幂等请求返回同一用户消息和生成。关闭历史的模式不得默认持久化正文：需按第 1 节明确的临时处理策略执行，并将必要的无正文操作元数据、保存期限和清理规则单独定义。`replyToMessageId` 服务端解析为当前 `MessageReplyReference` 展示快照，并验证引用属于同会话；仅在客户端内存中的引用如何提交，需为临时模式补充明确契约。

同一账号 / 会话最多一个活动生成；私聊、群聊、总结、任务与人工发送共享这个限制。`retry` 沿用原始用户消息，新增助手尝试并保留 `promptMessageId`；不能把旧失败正文原地覆盖成新尝试。对于没有关联用户消息的旧记录，迁移兼容规则需与现有 `retryMessage` 回溯逻辑对齐。

### 5.5 任务与运行记录

| 方法与路径 | 输入 | 返回 / 规则 | 当前对应 |
| --- | --- | --- | --- |
| `GET /schedules` | `cursor?, limit?` | Schedule 列表 | `all().schedules` |
| `POST /schedules` | Schedule 可编辑字段，通知设备上下文 | 201，Schedule；服务器计算 `nextRunAt` | `saveSchedule` |
| `GET /schedules/{id}` | 路径 ID | Schedule | 任务读取 |
| `PATCH /schedules/{id}` | 允许字段、If-Match | Schedule；创建 / 开启 / 保存启用任务都重新检查通知前提 | `saveSchedule` |
| `DELETE /schedules/{id}` | If-Match | 活动运行则 409；删除对应运行，并清除其他运行指向被删除记录的 `retryOf` | `deleteSchedule` |
| `POST /schedules/{id}/runs` | 空 JSON；幂等键 | 202，ScheduleRun；手动执行，不改成另一个任务私聊 | `runScheduleNow` |
| `GET /schedules/{id}/runs` | `cursor?, limit?` | 运行记录，按开始时间与 ID 稳定排序 | `all().runs` |
| `GET /schedule-runs/{runId}` | 路径 ID | 运行记录及 `generationId?` | 运行详情 |
| `POST /schedule-runs/{runId}/retry` | 空 JSON；幂等键 | 202，新运行记录，`retryOf` 指向原记录 | `runScheduleNow` 重试语义 |

`scheduledFor` 唯一性建议为 `(ownerId,scheduleId,scheduledFor)`。前端不直接调用 claim / lease API；后端内部使用事务唯一认领、心跳、租约和超时回收。`ScheduleRun` 与 `Generation` 是不同对象，一个任务运行可驱动一轮群聊和多条助手消息。

当前手动运行 / 重试使用新的 `scheduledFor`，从当前毫秒开始，冲突时逐毫秒递增；不复用原始计划时点，重试用 `retryOf` 保留原记录关联。`runScheduleNow` 不推进任务 `nextRunAt`，也不会自动禁用一次性任务；服务端若要改变这些语义，应先明确产品规则。

一次性规则、每日 / 每周规则、IANA 时区、夏令时和 `missedPolicy=skip|latest` 需对齐现有 `nextOccurrence`。前端不能传一个随意的 `nextRunAt` 绕过规则。超时崩溃后标失败并供用户明确重试，不能自动重复可能已完成计费的上游调用。

### 5.6 偏好、备份、媒体和通知设备

| 方法与路径 | 输入 | 返回 / 规则 | 当前对应 |
| --- | --- | --- | --- |
| `GET /settings` | 无 | 账号偏好及默认值 | `getSettings` |
| `PATCH /settings` | 允许的偏好字段、If-Match | 合并后的偏好；应明确返回 version | `setSettings` |
| `GET /data/export` | 明确导出范围 | `application/json` 下载；兼容备份 v2 时严格遵循原白名单并排除所有凭据 | `exportData` |
| `POST /data/import/validate` | 备份文件，建议最大 25 MiB | `{validationId,expiresAt,counts,warnings,conflicts}`；只校验不替换 | `parseBackup`、`validateReferences` |
| `POST /data/import` | `validationId,mode=replace,confirmation`；幂等键 | 导入结果；校验令牌绑定账号、内容摘要与有效期，整体事务替换 | `importData` |
| `DELETE /data` | 明确二次确认、If-Match 或账号数据版本 | 清除本账号业务数据与按约定清除凭据；存在运行则 409 | `clearAll` |
| `POST /media` | multipart `file`；`purpose` 为 avatar / cover / chat-background | 201，`{mediaId,url,mime,width,height,bytes}` | 当前仅本地图片处理 |
| `DELETE /media/{mediaId}` | 路径 ID | 无权限 404，有引用 409；回收策略另定 | 新增媒体管理 |
| `PUT /devices/{installationId}` | `platform,pushProvider,pushToken?,notificationPermission,appVersion` | 设备登记状态，不回显 pushToken | 新增远程推送登记 |
| `DELETE /devices/{installationId}` | 路径 ID | 204，注销设备推送关系 | 新增退出 / 设备解绑 |

偏好里 `cancelWhenHidden` 是网页版当前设备行为；现有 Android 不因页面隐藏主动取消回复，独立原生定时任务也不受该网页偏好控制。接入后端须保持明确的用户取消命令，关闭 SSE 连接不自动等于取消生成。`enterToSend`、主题是否跨设备同步由产品选择。

备份 v2 里不能直接塞入服务器媒体 URL 而声称保持兼容；现有校验只接受特定内嵌图片。需选择导出时内嵌已授权图片或显式升级备份版本。现有 v2 的 `ScheduleRun.leaseExpiresAt` 是必填且导出保留；导入未完成运行时转失败并将其清零。需排除的是 `settings` 中 `runtime:*` 协调标记和未来服务端私有租约字段，不能破坏现有备份字段。账号身份、推送 token、API Key、`CredentialRecord` 和设备密钥也不进入业务备份。

服务端不能直接证明系统通知权限。客户端每次创建 / 启用 / 保存启用任务时先真实检查 OS 权限，并将结果登记；服务端再验证当前用户有符合策略的可用通知设备。用户在系统设置撤销权限后应在恢复前台时同步；多设备有一台允许时是否允许另一台拒绝的设备创建任务，需要单独明确，不能用缓存授权值冒充实时检查。

## 6. SSE 生成事件契约

建议采用“POST 创建生成 + GET 读取事件”的两段式协议；`eventsUrl` 是同源相对地址，不含 Key / Token。使用 `fetch` 读取事件可附带鉴权头；若使用原生 EventSource，须先确认 Cookie、跨域及身份方案。

### 6.1 事件类型

所有事件有 `generationId`、单调递增 `sequence` 与 `createdAt`；SSE `id` 为可恢复的事件标识。`messageId` 一旦创建不得变化。`status` 表示生成状态时取 `queued|running|completed|failed|cancelled`，消息自身仍使用现有 `sending|streaming|sent|failed|cancelled`。

| event | data 附加字段 | 用途 |
| --- | --- | --- |
| `generation.started` | `conversationId, userMessageId?, kind, status` | 开始并建立当前运行状态 |
| `turn.started` | `round, callIndex, personaId, messageId` | 群聊当前角色与预算展示 |
| `message.created` | `message` | 建立助手消息壳，含角色、模型、promptMessageId |
| `message.delta` | `messageId, contentDelta` | 正文增量；仅正文，不把 reasoning 冒充答案 |
| `message.completed` | `message` | 权威完整快照，含最终状态、正文、时间及已知用量 |
| `message.failed` | `message, error` | 单条失败；群流程是否继续由编排决定 |
| `generation.completed` | `messageIds, usage, status=completed` | 整轮结束 |
| `generation.failed` | `error, messageIds, status=failed` | 整轮失败，部分正文仍可保留 |
| `generation.cancelled` | `messageIds, status=cancelled` | 明确取消后终止 |

示例：

```text
id: gen-uuid:3
event: message.delta
data: {"generationId":"gen-uuid","sequence":3,"createdAt":1792800000000,"messageId":"assistant-uuid","contentDelta":"你好"}

id: gen-uuid:4
event: message.completed
data: {"generationId":"gen-uuid","sequence":4,"createdAt":1792800000100,"message":{"id":"assistant-uuid","conversationId":"conversation-uuid","senderType":"assistant","senderPersonaId":"persona-uuid","promptMessageId":"user-message-uuid","content":"你好","status":"sent","createdAt":1792800000000,"completedAt":1792800000100}}
```

### 6.2 断线、恢复和幂等

- HTTP 建流前失败用普通 JSON 错误；建流后失败发送 `generation.failed`。HTTP 200 内错误不应伪造另一个 HTTP 状态。
- 服务端先可靠保存消息状态，再发布终态事件。客户端按事件 ID 去重，断线使用 `afterEventId` / Last-Event-ID 恢复。
- 事件保留期由后端确定并公开。游标过期时返回明确 `EVENTS_EXPIRED`，客户端查询 generation 与消息快照；**不得自动创建新生成**。
- SSE 连接关闭表示观察中断，生成可继续；用户点停止才调用 cancel。取消不保证第三方未计费，也不应把已完成消息改成 cancelled。
- 心跳采用注释事件，代理关闭缓冲；前端分别处理建连、首字节和空闲超时。超时后查状态，不凭超时推断请求从未发送。
- skip 带当前 `messageId` 防止点击过晚误跳下一位；前端收到最终快照后替换增量结果，避免重连时重复拼接。
- 幂等存储必须包含请求内容摘要、操作 ID、状态与终态。保留期未确定前不能承诺永久防重；单纯数据库锁不能保证第三方严格恰好一次计费。

## 7. AI 网关与调度迁移要求

### 7.1 AI 网关

保留目前的 OpenAI-compatible、Anthropic Messages、Gemini 三种协议，不把九个服务预设误做九套独立请求实现。模型列表分页、JSON 与 SSE 返回、错误内嵌在成功 HTTP 中、空正文和 reasoning-only、输出参数兼容等应参考现有 Provider 测试。

`persona.model` 优先于 `connection.defaultModel`；已保存模型不能因新默认值被自动覆盖。连接测试与普通聊天参数分开：探测专用的低输出 / 思考开关不能无条件污染正常聊天请求。`memoryEnabled` 仅为旧数据兼容字段；伙伴界面不提供开关，保存为 `true`。Web 与 Android 原生聊天忽略旧值 `false`，始终按状态、排除和预算条件携带当前会话上下文。独立的 `Persona.memory` 长期记忆语义不变，角色性格和非空长期记忆仍会发送。当前不会自动把 `Conversation.summary` 加回 system。上下文只携带当前角色自己的长期记忆，不直接加入其他角色记忆。

`maxRetries` 目前只是保存字段，现有生成路径不会据此自动重试。后端应先延续明确手动重试，不能因为存在这个字段就新增可能重复计费的请求循环。

允许用户自定义 Base URL 时，前端目前的 HTTPS 校验不足以直接用于服务器。后端须增加目标地址策略、DNS / 内网访问控制、端口策略、请求大小与时间限制、重定向处理及日志脱敏；避免把服务器变成可访问内网的开放代理。不能把浏览器开发用的 `allowLocalHttp` 直接暴露为生产开关。

### 7.2 服务端调度

新增 worker 后，前端 `startScheduler()` 的网页执行能力需在该账号 / 环境下停用或仅显示状态；Android 还必须通过 `clearNativeTasks()` 撤销系统计划、作废旧 claim 并处理原生结果队列，再确认服务端取得唯一执行权。仅停止 JS 计时器会留下系统闹钟和原生 worker，导致本机与服务端各调用一次。迁移后客户端发送任务命令，认领、生成、持久化和远程推送由服务端负责。

已有 Android 原生 Store / Runner 的 47 项 Java 主机适配断言只验证本机执行逻辑，不证明到点真机唤醒或推送送达；也不能拿本机 `apiKeyRef`、加密文件或设备 Key 当服务端凭据。现有到期结果采用先持久化、后通知、界面事务导入再 ACK 的顺序，迁移时应保留结果幂等和可能已计费请求不自动重发的语义。

使用唯一计划时点认领、租约和故障恢复；一次性任务、下一次时间推进、关闭任务与正在运行任务的关系都需明确。`missedPolicy=latest` 只补最近一次，不能把积压所有周期逐条补发。手动运行和失败重试各有独立记录 / 幂等键。

推送事件建议包含 `notificationId,conversationId,messageId,senderPersonaId,senderName,avatarMediaId?,body,createdAt`。正文用实际发言角色回复；锁屏是否展示全文、正文截断和图片访问时效由产品确定。推送失败独立记录，不能改写已成功的生成状态。通知点击后从业务 API 取权威消息并定位，不信任推送正文作为数据库内容。

## 8. 数据迁移与渐进落地

### 阶段一：建立 API 层与账号资源

1. 增加独立 API client 和 DTO 映射，集中身份、错误、超时和请求追踪，页面中不散落 fetch。
2. 先接连接配置、伙伴、空间、偏好、媒体；明确 Key 托管方案。
3. 保留现有领域类型作为视图输入，不直接把服务端内部实体返回给页面。

### 阶段二：历史与生成

1. 对接会话复用、消息游标、全文搜索和上下文定位。
2. 以单次导入事务接收本地备份：校验账号、ID 冲突、引用、版本、图片及大小，保留可识别的 ID 与时间。
3. 接入 generation / SSE，验证取消、跳过、部分保存和明确重试；服务端权威后停用本地上游调用，避免双写双扣费。

### 阶段三：任务、推送与多设备

1. 将任务定义和执行移到服务端；关闭网页扫描的执行能力，清理 Android 系统闹钟、作废旧原生运行并妥善导入或丢弃已有 outbox，避免双重执行。
2. 增加设备登记、系统权限更新、远程推送、通知点击和重复投递去重。
3. 再决定离线写入 / 增量同步；需要时增加 change log、游标、版本、墓碑和冲突策略，而非直接同步整个 IndexedDB。

历史迁移不上传本地凭据；用户应重新授权上传 Key 或重新填写。云端导入完成后是否删除设备副本需明确提示，并避免在失败时清除唯一数据源。浏览器来源与 APK 数据独立，不能因同一台机器就认为已经同步。

## 9. 联调交付清单

- 接口实现必须逐项标明已实现路径、实际 Base URL、鉴权方式、环境、版本、字段限制和错误码，再从本草案生成 / 校验正式 OpenAPI。
- 提供不含真实 Key 的示例数据、测试账号建立方式、SSE 重连 / 错误样例与诊断 ID 查询方式。
- 验证跨账号资源与引用隔离；并发修改、重复创建、重复手动运行、断流查询和取消后终态一致。
- 验证私聊与三种群策略、伙伴模型优先级、自己的长期记忆、调用与 token 预算、空正文和部分失败。
- 验证同毫秒分页不重不漏、历史搜索覆盖全部已存数据、定位前后窗口和删除级联。
- 验证任务时区 / DST / 错过策略、通知拒绝阻止创建、杀进程后服务端执行及推送点击。
- 验证备份版本、媒体兼容、Key 排除、活动生成期间禁止替换、数据迁移回滚和历史关闭语义。

本文是可评审的契约草案，当前未新增任何业务后端或调用端。确定第 1 节决策后再冻结正式 API 版本；真实请求签名和返回值以实现与正式协议为准。
