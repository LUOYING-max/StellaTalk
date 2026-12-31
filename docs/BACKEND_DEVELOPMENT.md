# 星语庭后端开发实施文档

> 状态：待实现的开发设计，编写日期：2026-10-25；以当前 `dev` 分支 `62e066a` 的客户端和文档为依据。本文不代表后端、推送通道已上线。
> 本文依据 [`PROJECT_HANDOFF.md`](PROJECT_HANDOFF.md)、[`BACKEND_INTEGRATION.md`](BACKEND_INTEGRATION.md)、[`INTERFACES_DATA.md`](INTERFACES_DATA.md)、[`INTERFACES_AI_CHAT.md`](INTERFACES_AI_CHAT.md) 和 [`BACKGROUND_EXECUTION.md`](BACKGROUND_EXECUTION.md) 编写。

## 1. 结论与开发目标

当前仓库已有身份后端首期：Spring Boot + MySQL 提供账号注册、邮箱验证、登录/登出和资料 API，契约见 [`STELL_BACKEND_IDENTITY.md`](STELL_BACKEND_IDENTITY.md)。聊天业务数据库、服务端 worker 和远程推送仍未实现。网页定时器只有页面存活时才会扫描；Android 已有系统闹钟与独立 Java 执行器，能够在界面关闭时运行，但仍依赖设备网络、系统权限、厂商策略和本机凭据。缺少云端任务后端是长期无人值守能力的架构缺口，不能据此判定本次提醒失败的具体原因。现有失败还需区分“未触发、AI 失败、结果保存失败、通知投递失败、系统未展示横幅”。

2026-10-25 真机排查进展：OPPO Android 16、应用 `1.0.12 / versionCode 13`，初始包状态为 `User 0: stopped=true, notLaunched=false`；启动应用后的两次前台测试均已核对 AI 成功与系统通知 key，通知记录不证明横幅展示。随后锁屏复现故障：19:16、19:17 两次闹钟到点均未收到广播，系统 `policyWhenElapsed` 的 `adjustment` 项将有效投递时间推迟 72 小时；安装包已验证实际调用 `setExactAndAllowWhileIdle`。后续已亮屏的观察窗口中，两条任务约 19:21 补执行成功，仍属错过原计划时间。当时锁屏样本的 `mWakefulness=Dozing`，但 deviceidle 仍为 ACTIVE、USB 充电，不能将本样本写成普通 Doze 配额问题。已定位断点为手机系统调整 Alarm 投递，具体厂商设置尚未确定；详见[Android 定时任务排查记录](ANDROID_TASK_DEBUGGING.md)第 6 节。该证据不能支持“缺少后端是本次故障原因”的结论。

本方案将任务执行移到服务端，使生成不依赖手机或页面存活。远程通知展示仍受设备在线、系统权限、免打扰和推送通道影响：服务端完成任务、推送厂商受理、设备展示通知是三个不同的结果，分别记录和验收。

后端第一阶段要实现这条闭环：

```text
用户保存任务
  -> API 校验并计算下一次执行时间
  -> 调度器可靠认领到期任务
  -> worker 读取任务上下文并调用 AI
  -> 保存消息和运行记录
  -> 通过设备推送发送提醒
  -> 客户端点击通知后读取服务端权威数据
```

服务端必须成为自动任务的唯一执行方。网页 `startScheduler()` 和 Android `NativeTaskSchedulerPlugin` 不能与服务端同时执行同一任务，否则会产生重复 AI 调用和重复计费。

## 2. 范围

### 2.1 完整后端交付范围

- 账号、会话鉴权和用户数据隔离。
- Connection、Persona、Space、Conversation、Message、Schedule、ScheduleRun 的服务端持久化。
- 一次性、每日、每周任务；IANA 时区；夏令时；`missedPolicy=skip|latest`。
- 任务唯一认领、租约续期、超时回收和服务重启恢复。
- OpenAI-compatible、Anthropic Messages、Gemini 三类上游协议适配。
- 私聊和群聊任务执行，运行结果与消息历史保存。
- Android/Web 推送设备登记、注销、失效 token 清理和通知点击回查。
- 任务运行查询、手动执行、明确重试和失败原因展示。
- 服务端日志、指标、追踪 ID 和告警。

### 2.2 范围外

- 真人人际聊天、多人在线群组和实时社交关系。
- 把客户端 IndexedDB 整库直接暴露为服务端数据库。
- 自动重试可能已经计费的 AI 请求。
- 通过浏览器上传 AndroidKeyStore 密钥或本地 `apiKeyRef`。
- 用推送正文代替服务端消息存储。
- 继续依赖页面常驻、隐藏 WebView 或 Android 前台服务来保证任务执行。

## 3. 推荐架构

```mermaid
flowchart LR
  C[Vue / Android 客户端] --> API[API 服务]
  API --> PUSH[Push Gateway]
  PUSH -->|远程通知| C
  API --> DB[(PostgreSQL)]
  API --> VAULT[凭据密钥服务]
  API --> Q[(任务队列)]
  S[Scheduler] --> DB
  DB --> O[Outbox 发布器]
  O --> Q
  Q --> W[AI Worker]
  W --> VAULT
  W --> AI[上游 AI 协议]
  W --> DB
  W --> PUSH
  API --> SSE[SSE 生成事件]
  W --> SSE
```

实现可以使用其他语言和产品，但必须保留以下职责边界：

| 组件 | 职责 |
| --- | --- |
| API | 鉴权、资源权限、DTO 校验、事务、幂等、分页和错误响应 |
| Scheduler | 找出到期任务并原子认领，不调用 AI |
| Queue | 解耦到期扫描和耗时执行，支持可见性超时 / 重启恢复 |
| Outbox 发布器 | 将数据库同一事务保存的调度、消息终态和推送事件可靠发布；允许重复，消费方防重 |
| AI Worker | 读取快照、组装上下文、调用上游、保存消息和终态 |
| Push Worker | 将已保存的结果投递到设备；失败不回滚 AI 结果 |
| PostgreSQL | 业务数据、运行状态、幂等键、事件游标和审计信息 |
| Redis 或同类缓存 | 队列、短期锁、限流；不能作为唯一业务数据源 |
| Secret Manager / KMS | 加密保存服务端托管的上游 Key |

建议起步使用 TypeScript + NestJS（或团队熟悉的同类框架）、PostgreSQL、Redis 队列；API、Scheduler、AI Worker、Push Worker 分别运行，可共用一个代码仓库。外部队列不是首发硬要求，小规模可直接消费 PostgreSQL 中的持久任务表；无论哪种实现，数据库中的运行和待发布事件都是恢复依据。现有 `server.mjs` 只是旧原型代理，不具备这些能力。

## 4. 数据库设计

所有业务表带 `owner_id`，每个外键都必须校验属于同一用户。时间字段使用 UTC `timestamptz`；任务额外保存原始 IANA `timezone` 和墙钟规则。

### 4.1 核心表

| 表 | 关键字段 | 约束 |
| --- | --- | --- |
| `users` | `id, auth_subject, display_name, created_at` | `auth_subject` 唯一 |
| `connections` | `id, owner_id, provider_type, base_url, default_model, enabled, version` | `base_url` 经过 SSRF 策略校验；Key 不在此表明文保存 |
| `connection_credentials` | `connection_id, ciphertext, key_version, updated_at` | KMS/Vault 加密；禁止 API 返回 |
| `personas` | 角色字段、`connection_id`、`model`、`memory`、`version` | 连接、角色均属于同一 `owner_id` |
| `spaces` / `space_members` | 群设置、成员顺序、主持人 | 成员不能重复，最多一名主持人 |
| `conversations` | `kind, persona_id/space_id, title, last_message_at, version` | 目标创建后不可切换 |
| `messages` | 现有 `Message` 字段、`prompt_message_id`、用量、状态 | 助手消息只能由 worker 写入；正文按历史策略保存 |
| `schedules` | 现有 `Schedule` 字段、`once_at, next_run_at, version, execution_revision` | 服务端计算 `next_run_at`；自动推进不增加配置版本 |
| `schedule_runs` | `schedule_id, scheduled_for, trigger_type, schedule_revision, status, lease_owner, lease_epoch, lease_expires_at, generation_id, queued_at` | 唯一键 `(owner_id, schedule_id, scheduled_for)`；`trigger_type=automatic|manual|retry` |
| `generations` | `id, conversation_id, kind, status, idempotency_key, latest_sequence` | 同一会话最多一个活动 generation |
| `generation_events` | `generation_id, sequence, event_type, payload, created_at` | `(generation_id, sequence)` 唯一 |
| `devices` | `installation_id, platform, push_provider, token_ciphertext, token_hash, permission_state, last_seen_at, revoked_at` | token 加密保存用于投递，哈希仅用于查重；同安装实例可更新 |
| `push_deliveries` | `notification_id, device_id, status, provider_id, attempts` | `(notification_id, device_id)` 唯一，防止重复投递 |
| `idempotency_keys` | `owner_id, key, request_hash, operation_id, status, response` | 同 Key 不同请求体返回 409 |
| `outbox_events` | `id, event_type, aggregate_id, payload, published_at, attempts, next_attempt_at` | 与业务变更同事务插入；发布失败可以重放 |
| `generation_calls` | `generation_id, call_index, persona_id, dispatch_started_at, provider_request_id, status` | `(generation_id, call_index)` 唯一；区分未发送、可能已发送、已完成 |

建议建立 `schedules(next_run_at,id) WHERE enabled`、`schedule_runs(status,lease_expires_at)`、`messages(owner_id,conversation_id,created_at,id)`、`outbox_events(next_attempt_at) WHERE published_at IS NULL` 等索引。对会话目标 `(owner_id,persona_id)` / `(owner_id,space_id)` 建唯一约束；对 `generations(owner_id,conversation_id)` 建 `queued/running` 状态下的部分唯一索引，防止人工聊天与定时任务同时占用会话。

用户删除运行历史时隐藏记录或保存无正文防重墓碑，不能一并删掉计划时点的唯一性依据，否则旧队列事件可能再次执行。数据清空时先递增账号数据代次、停止认领，再让所有旧 worker 的代次校验失效，最后按保留策略删除正文、凭据和事件。

### 4.2 任务状态

`ScheduleRun.status` 使用 `pending -> running -> success|failed|skipped`；错过和配置失效也可直接 `pending -> skipped`。Scheduler 只创建 `pending`；worker 通过条件更新取得租约并转成 `running`，仅有效的 `lease_owner + lease_epoch` 可以写入终态。运行保存认领时的 `execution_revision`，编辑、停用、删除任务会增加配置代次，使旧快照失效；内部推进下次执行时间不会使本次运行失效。

一次性计划在认领事务中关闭后续调度时也不增加配置代次；worker 按该 Run 的认领快照和配置代次校验，不能仅因内部停用而跳过本次运行。用户主动暂停则增加代次，已认领运行同样失效。

数据库内部允许 `pending.started_at=NULL`、终态 `lease_expires_at=NULL`；当前前端 `ScheduleRun` 则要求 `startedAt/leaseExpiresAt` 为数值。新增 DTO 映射：`pending` 的 `startedAt` 使用 `queuedAt` 并另外返回真实 `executionStartedAt=null`，空租约映射为 `0`，不能直接把数据库行交给现有校验器。`lease_owner/lease_epoch` 保留在服务端，不向页面暴露。

`Generation` 与 `ScheduleRun` 分开：一次任务运行可能产生一轮私聊或多条群聊助手消息，不能用一条 `ScheduleRun` 代替所有消息状态。

## 5. 调度器与 worker

### 5.1 计算下一次执行时间

- `scheduleType=once`：新增输入字段 `onceLocalDateTime`（`YYYY-MM-DDTHH:mm`），必须带 `timezone`；后端解析为 `once_at`，拒绝过去时间。自动计划被持久认领时禁用后续自动调度，本次已认领运行仍可执行；手动运行不禁用任务。
- `daily`：按 `localTime` 每天计算。
- `weekly`：仅在 `weekdays` 指定的星期执行，`0=星期日`、`1=星期一`、`6=星期六`；去重、最多七项、至少一项。非每周任务提交空数组。
- `timezone` 必须是后端时区数据库支持的 IANA 名称，例如 `Asia/Shanghai`。
- 夏令时缺口按缺口长度顺延，纽约 `2026-03-08 02:30` 应变为 `03:30`，不是 `03:00`；重复时间取第一次，纽约 `2026-11-01 01:30` 对应 `05:30Z`，下一次为次日 `06:30Z`。复用 `tests/scheduler.test.ts` 中的预期作为跨语言契约。
- API 中时间统一为 UTC 毫秒数，与已有草案一致；数据库可用 `timestamptz`。周期计算按 IANA 日历进行，不能给 UTC 时刻简单加 24 小时。
- 延迟不超过 60 秒正常执行。超过 60 秒时：`skip` 记录一条 `skipped/MISSED` 并推进到未来；`latest` 只认领截至扫描时最近一次尚未执行的计划，不逐条补发积压。一次性任务也应用此规则。
- 下次时点必须严格晚于本轮扫描基准时间。同任务上一轮仍在运行时，后续轮次在配置的等待上限内保持 `pending`；建议上限 5 分钟，超过后记录 `skipped/BUSY`，不无限积压。该云端策略与当前客户端不完全相同，需要前端显示原因。

### 5.2 原子认领

Scheduler 建议每 5 秒扫描一批，所有判断使用数据库时间。事务内通过 `FOR UPDATE SKIP LOCKED` 锁定 `enabled=true AND next_run_at <= now()` 的 Schedule，按错过规则确定 `scheduled_for` 后执行以下核心插入（示意 SQL，正式迁移还需字段定义和外键）：

```sql
insert into schedule_runs
  (id, owner_id, schedule_id, scheduled_for, schedule_revision,
   trigger_type, status, queued_at)
values (:run_id, :owner_id, :schedule_id, :scheduled_for, :revision,
        'automatic', 'pending', now())
on conflict (owner_id, schedule_id, scheduled_for) do nothing
returning id;
```

同一事务完成三件事：插入 Run、为新 Run 插入 `schedule.run.requested` outbox 事件、推进 `next_run_at`（一次性则停用后续调度）。Run 冲突时不生成第二个事件，并核对已有记录后推进游标。提交后发布器才投递队列；发布后尚未标记成功就崩溃会造成重复投递，worker 按 Run ID 条件认领消除重复。不能先更新数据库再直接发队列而没有 outbox，否则两步之间崩溃会永久漏跑。

`missedPolicy=skip` 时同事务写入已结束的 `skipped` Run、系统状态通知 outbox 和下一次时间，跳过 AI 执行事件；不能把已跳过的 Run 又发送给生成 worker。

worker 收到 Run ID 后，在同一事务内检查任务配置代次、账号数据代次、同任务活动运行和会话活动 generation，再以 `WHERE status='pending'` 条件将 Run 改成 `running` 并建立 generation。租约从 worker 真正开始执行时计算，不能从队列等待时计算。重复消息查询现有终态并 ACK，不能重新发起 AI。

### 5.3 租约、心跳和回收

- worker 每 30 秒续租，建议租约 120 秒，条件包括 `run_id + lease_owner + lease_epoch + status='running' + 原租约尚未过期`；失败即停止后续调用和提交。
- 租约过期后，恢复器将 `running` 标记为 `failed`：未进入上游发送阶段用 `WORKER_INTERRUPTED`，可能已发送且无可查询终态用 `EXECUTION_UNKNOWN`，不自动再次调用 AI。
- 每个上游调用前先持久化 call 的“即将发送”标记，再发网络请求；进程崩溃后该标记表示可能已发送。若没有可查询的上游请求 ID，运行标记 `failed/EXECUTION_UNKNOWN` 并提供手动重试，不推断一定未计费。只有能够证明尚未发送的阶段才可安全重新排队。
- 编辑或停用使旧运行不再产生后续调用、消息或推送，已保存的消息保留；迟到结果通过事务中的代次和租约条件拒绝写入。仅保存无正文诊断元数据，不能清库后又创建“孤儿正文”。取消上游是尽力操作，不能保证撤销已计费请求。
- 服务重启只恢复未开始的队列消息和过期租约，不根据超时盲目重发上游请求。

### 5.4 任务执行顺序

1. 加载 Schedule、目标 Persona/Space、Connection、历史上下文和用户偏好快照。
2. 重新校验所有资源仍属于当前用户且版本有效。
3. 创建任务对应的 Conversation（按现有目标复用规则）和 Generation。
4. 按当前聊天编排执行私聊或群聊；群聊遵循成员顺序、轮次、调用预算、输出预算和主持人规则。
5. 流式或非流式结果先写入消息状态，再发布 SSE 事件。
6. 汇总消息终态：至少一条非空成功回复且无失败/取消为 `success`；部分群回复失败则为 `failed`，保留已完成消息和各条错误。运行终态不再次推进计划，计划已在调度事务中推进。
7. 消息终态、运行终态和通知 outbox 在事务中保存；每条实际助手回复使用稳定的通知 ID，失败/跳过使用独立系统状态事件。推送失败只更新投递记录，不能重发 AI 或更改成功消息。

任务重试必须由用户显式操作，生成新的 `ScheduleRun`，并用 `retry_of` 关联原记录。不得因为客户端断开 SSE、worker 超时或推送失败自动重发 AI 请求。

每条消息写入与对应终态 outbox 必须同事务，避免“保存了结果但漏发通知”；SSE 终态也从持久事件重放。已保存但未发布的事件由发布器继续投递。租约和唯一键保证本系统的认领与提交防重，第三方未提供幂等能力时，无法证明网络边界上的调用与计费严格恰好一次。

## 6. API 实施清单

根路径建议为 `/api/v1`。所有业务请求需要鉴权，`owner_id` 从会话派生，不接受客户端传入的用户 ID。普通响应使用 `{ "data": ... }`，错误使用统一 `error.code/safeMessage/retryable/diagnosticId`。

### 6.1 任务 API（定时提醒 MVP）

| 方法 | 路径 | 规则 |
| --- | --- | --- |
| `GET` | `/schedules` | 分页返回当前用户任务；按 `next_run_at,id` 稳定排序 |
| `POST` | `/schedules` | 要求幂等键，校验目标、规则、时区和可用连接；服务端计算 `nextRunAt` |
| `GET` | `/schedules/{id}` | 返回任务及服务端计算的下一次时间 |
| `PATCH` | `/schedules/{id}` | 需要 `If-Match: "<version>"`；创建、开启和保存启用任务都重新校验通知前提；停用使活动运行作废 |
| `DELETE` | `/schedules/{id}` | 需要 `If-Match`；有活动运行时返回 409；先停用并等待终态再删除 |
| `POST` | `/schedules/{id}/runs` | 手动运行；要求 `Idempotency-Key`；不推进自动计划 |
| `GET` | `/schedules/{id}/runs` | 返回运行记录和分页游标 |
| `GET` | `/schedule-runs/{runId}` | 返回运行、generation 和错误诊断 |
| `POST` | `/schedule-runs/{runId}/retry` | 创建新运行，设置 `retryOf`，不覆盖原记录 |
| `DELETE` | `/schedule-runs/{runId}` | 只隐藏已结束运行；保留时点防重记录，不删除会话消息 |

客户端不能设置运行状态、时间戳或 `nextRunAt`。手动运行和重试使用当前 UTC 毫秒作为新 `scheduledFor`，碰撞时在数据库事务内逐毫秒增加，保持已有前端语义；不覆盖原自动计划时点，也不推进自动计划。相同幂等键绑定同一用户、操作路径和请求摘要，建议至少保留 7 天；过期后不能承诺同键永久防重。

创建任务示例：

```http
POST /api/v1/schedules
Authorization: Bearer <access-token>
Content-Type: application/json
Idempotency-Key: <client-generated-uuid>

{
  "name": "早安提醒",
  "enabled": true,
  "scheduleType": "daily",
  "localTime": "08:00",
  "weekdays": [],
  "timezone": "Asia/Shanghai",
  "targetType": "persona",
  "targetId": "persona-uuid",
  "prompt": "请给我一句早安和今天的建议。",
  "notificationEnabled": true,
  "missedPolicy": "latest"
}
```

服务端响应必须包含 `id、version、nextRunAt、createdAt、updatedAt`，创建返回 201，手动执行返回 202 与 Run ID。一次性任务新增 `onceLocalDateTime` 字段；周期任务禁止提交该字段。现有本地模型使用可写 `nextRunAt` 存一次性时点，API 适配必须把它转换成新字段，不能直接透传本地对象。

任务字段限制沿用当前 `validation.ts`：名称 1～100 字符，提示词 1～100,000 字符且不能全为空白，时区最多 100 字符，时间格式 `HH:mm`，目标必须属于当前账号。后端计算文本长度时与 TypeScript 的 UTF-16 长度口径对齐，并另设请求字节上限。Persona 性格/记忆分别最多 100,000 字符；现有图片白名单和备份大小限制见数据接口，不擅自放宽。

错误至少区分：400/422 `VALIDATION`、401 `SESSION_EXPIRED`、404 `NOT_FOUND`（含其他账号的资源）、409 `BUSY/IDEMPOTENCY_CONFLICT`、412 `VERSION_CONFLICT`、403 `NOTIFICATION_REQUIRED`、429 `QUOTA/RATE_LIMIT`。异步执行错误写入 Run，不能在已返回 202 后伪造第二个 HTTP 错误响应。`EXECUTION_UNKNOWN` 是 Run 的错误码，`status` 仍为 `failed`。

### 6.2 生成和消息 API

任务 worker 与人工聊天共用生成服务：

| 方法 | 路径 | 规则 |
| --- | --- | --- |
| `POST` | `/conversations/{id}/generations` | 写入用户消息并创建 generation；幂等 |
| `GET` | `/generations/{id}` | 查询权威状态，不因断流创建新请求 |
| `GET` | `/generations/{id}/events` | SSE；支持 `Last-Event-ID` 恢复 |
| `POST` | `/generations/{id}/cancel` | 仅用户明确停止时调用 |
| `POST` | `/generations/{id}/skip` | 群聊跳过当前角色，携带当前 `messageId` |

SSE 事件至少包括 `generation.started`、`message.created`、`message.delta`、`message.completed`、`message.failed`、`generation.completed` 和 `generation.failed`。消息先持久化再发终态事件；客户端断线只影响观察，不代表服务端取消。

### 6.3 设备与推送 API

| 方法 | 路径 | 规则 |
| --- | --- | --- |
| `PUT` | `/devices/{installationId}` | 登记平台、推送厂商、token、权限状态和应用版本；不回显 token |
| `DELETE` | `/devices/{installationId}` | 注销设备并停止后续投递 |
| `POST` | `/devices/{installationId}/permission` | 前端真实读取系统权限后同步 `granted/denied/unknown` |
| `POST` | `/notifications/{notificationId}/ack` | 可选，用于记录点击或已读，不改变消息事实 |

设备注册建议输入：`platform=android|web`、`pushProvider`、`pushToken`（Android）或 Web Push 的 `endpoint/p256dh/auth` 订阅、`notificationPermission=granted|denied|unknown`、`channelEnabled`、`appVersion`、`permissionCheckedAt`。服务器记录自己的接收时间，客户端上报仅是状态信号，不能证明 OS 一定允许展示。启用云端提醒的建议策略是账号至少有一台已注册、未注销、最近 24 小时报告允许的设备；该期限为可配置产品策略，权限变更时立即同步。失去设备资格不删除任务或已生成消息，页面显示“推送不可用”，已保存任务继续运行。

为延续当前“启用任务需要提醒权限”的产品行为，第一版建议 `enabled=true` 同时要求 `notificationEnabled=true` 和通知设备校验通过；暂停任务允许无通知设备保存。若增加“不提醒、只生成”的任务，应新增明确产品选项并放宽对应规则，不能悄悄复用拒绝权限状态。

客户端通知权限流程仍需先真实读取当前设备状态；云端模式不再申请“精确闹钟”权限。安装实例与账号绑定，退出登录后撤销绑定和投递；token 更新时替换旧值，失效响应时停用，跨账号登录不能收到上个账号的通知。推送 token 不能单独作为登录凭证。

通知数据建议包含 `notificationId、conversationId、messageId、runId、senderPersonaId、senderName、createdAt`。成功回复的通知 ID 由 `runId + messageId` 稳定生成；群聊每条实际回复独立标识。默认锁屏只显示通用摘要，用户允许后展示真实 AI 正文；不能把任务提示词、失败原因或虚构回复当作 AI 来信。点击后先鉴权，通过 API 读取消息并定位会话；已删除或临时消息过期时显示相应状态。

### 6.4 推送投递与客户端职责

| 环节 | 实施要求 |
| --- | --- |
| Android 通道 | 面向国内设备，评估华为、小米、OPPO、vivo、荣耀等厂商通道或支持这些通道的聚合服务；FCM 只用于实际具备 Google 服务和可达网络的设备。第一期选定一类目标真机跑通，不把 FCM 视为所有国内 Android 的默认可用方案 |
| Web | 使用 Service Worker + Web Push；浏览器支持、授权、关闭浏览器后的接收能力需单独验证。SSE/WebSocket 只服务在线观察，不能替代关闭页面后的推送 |
| 原生接入 | 当前 Capacitor 工程没有远程推送 SDK；需增加 SDK/桥接、注册回调、token 更新、通知频道和点击 Intent，再登记到 API。不能仅新增服务端接口就认为手机能收推送 |
| Android 消息类型 | 选择能在目标系统由厂商展示的通知消息；仅发送依赖应用进程解析的 data 消息可能继续受后台限制。前台收到时按稳定 ID 展示一次，避免 SDK 自动展示与本地通知各出现一次 |
| 结果状态 | `pending -> sending -> accepted|retry_wait|failed|expired`；`accepted` 仅表示厂商受理。设备展示/点击仅在有实际回执时记录，不把 HTTP 200 写成用户已看到 |
| 有限重试 | 网络失败、429、厂商 5xx 使用指数退避与抖动，建议最多 5 次、有效期 1 小时；尊重 Retry-After。失效 token 停用，鉴权配置错误告警；全程复用同一通知 ID，不调用 AI |
| 防重 | 同一通知/设备唯一投递记录；多 worker 以租约认领；厂商支持时提供幂等 ID，客户端去重。不承诺厂商跨网络严格恰好一次展示 |

服务端应提供“任务已运行但推送失败”的查询状态。设备离线时保留消息，联网后按 API 游标补拉；推送只负责提示。服务器能独立完成 AI，不意味着设备关机、断网、系统强停或禁用通知时仍能弹窗。

Android 包处于 `stopped=true` 时，应按停止状态单独验证系统闹钟与所选厂商推送通道；它不同于普通退到桌面或划掉最近任务。后端可继续生成并持久保存结果，但不能保证解除该状态、唤醒应用或让手机展示通知。恢复启动后应补拉已有结果，不因没有展示通知就再次生成。

### 6.5 支撑任务执行的业务接口

阶段 A 也需要 Connection、Persona、Conversation 和 Message 的最小 API，不能只实现 Schedule 表。依照 [`BACKEND_INTEGRATION.md`](BACKEND_INTEGRATION.md) 第 5 节实现 `/me`、连接 CRUD 与 `/connections/{id}/credential`、伙伴 CRUD、会话复用、消息分页和目标消息上下文查询；阶段 B 再补齐空间、群聊、搜索、取消/跳过等完整能力。首次绑定用备份校验/导入或明确的资源上传流程建立云端引用，服务端不能读取设备 IndexedDB。

鉴权建议通过成熟 OIDC 身份服务接入；浏览器使用安全会话 Cookie 时配套 CSRF 防护，Android Bearer Token 放系统安全存储。刷新、退出、注销设备和账号删除必须有可联调流程；确切身份端点在正式 OpenAPI 中明确。不得把本地昵称、安装 ID 或设备 token 视为身份认证。

### 6.6 历史与隐私模式

`historyEnabled=true` 时保存任务生成的消息和完整 SSE 终态，直到用户删除或达到公开的保留策略。`historyEnabled=false` 的建议云端实现：只在当前运行期间处理上下文，结果和含正文事件加密临时保留最多 24 小时供离线客户端拉取，到期从消息、事件、快照及 outbox 中清除；长期只保留不含正文的运行元数据。此临时云端保留与当前本地关闭历史行为不同，必须明确告知并取得选择。

用户不允许任何临时云端正文保存时，不启用该模式的云端任务，返回明确能力限制；不能一边承诺不存正文，一边把正文写入队列、推送、访问日志或持久 SSE。任务提示词、角色性格、长期记忆属于运行配置，需要另行说明托管范围。日志、备份、删除任务和账号删除的清理规则应覆盖所有副本。

## 7. AI 网关与凭据安全

- 后端统一实现三类协议适配，不为每个服务预置单独业务流程。
- `persona.model` 优先于 `connection.defaultModel`；保存的模型不能因默认值变更而静默覆盖。
- 保留空正文、reasoning-only、上游 HTTP 200 内嵌错误、SSE 分片和停止语义的映射。
- 用户自定义 `baseUrl` 必须做协议、DNS、端口、重定向、内网地址和请求大小限制，防止 SSRF。
- API Key 只接受一次性写入接口，存入 KMS/Vault 加密区域；日志、错误、备份、SSE 和普通 DTO 均不得包含 Key。
- 连接测试和真实生成分开计量；测试请求需要幂等键和明确的可计费提示。
- 上游超时写入 `failed` 与 `TIMEOUT` 或 `EXECUTION_UNKNOWN`，记录是否可能已计费；有上游状态查询能力时仅查询已有请求，不能以新请求代替查询。
- `memoryEnabled` 仅保留作旧数据兼容；伙伴界面不提供开关，保存为 `true`。Web 与 Android 原生聊天忽略旧值 `false`，按状态、排除和预算条件携带当前会话上下文；角色自己的 `systemPrompt` 与非空长期记忆仍发送，不直接加入其他角色记忆。当前 `Conversation.summary` 不自动加入 system。不要在迁移时改变这些语义。

## 8. 前端和 Android 迁移

先发布能够关闭本地执行并登记设备的客户端，再逐账号启用云端执行：

1. 先上线后端 API、worker、设备注册和推送，并让客户端能够读取服务端任务状态。
2. 创建云端资源和任务草稿，云端调度保持暂停；用户明确重新提供/授权托管 Key，不能上传 AndroidKeyStore 密文或本机 `apiKeyRef`。
3. 新客户端停止网页自动扫描与原生镜像同步，写入持久迁移标记，等待已开始的本地调用结束或明确作废；将已结束结果先导入，再调用 `clearNativeTasks()` 撤销 AlarmManager 计划、作废 claim 并清理队列。该函数会清理待处理结果，不可在导入前盲目调用。
4. 收齐参与迁移设备的停止确认后，由服务端事务把 `execution_owner` 切为 `server` 并启用云端计划；之后保存任务改调 API，以服务端持久登记成功作为“已启用”的依据。
5. 客户端保留运行历史和通知点击读取的兼容层；历史导入必须把本地运行标记为已迁移，防止旧结果回写。
6. 人工聊天切换到服务端 Generation 后，停止客户端直接请求上游；否则任务和人工聊天会各自保存一份消息。

迁移期间设置账号级 `execution_owner=local|server` 与 `migration_epoch`，新版客户端启动后先读取执行权；云端已接管时离线不能回退本地 AI 执行。旧版和离线设备不会遵守服务器开关，必须升级并打开应用确认清理，或由用户明确取消其本地任务；未确认的设备仍可能继续调用，不能宣称用户级开关天然解决跨旧版本防重。

上线前生成迁移报告：任务数、各时区下次时间、无效目标、缺失凭据、待导入运行和未确认设备。只迁移已能确认退出本地执行的范围。回滚时先停用服务端调度，等待/作废已认领 Run 并确认队列排空，再切执行权和恢复本地任务；前端 API 故障不能自动触发执行权回滚。

## 9. 可靠性、监控与安全验收

### 9.1 必测故障

- 两个 Scheduler 并发扫描同一时点，只产生一条 `ScheduleRun`。
- worker 在 AI 请求前、流式中途、保存结果前、保存结果后分别崩溃。
- 租约过期、队列重复投递、数据库主从切换和 API 重试。
- 任务在执行时被编辑、停用、删除或清空数据。
- 服务重启后一次性任务不重复，周期任务只推进到正确下一次时间。
- 时区切换、夏令时缺口 / 重复时间、错过执行时间的 `skip/latest`。
- 推送 token 失效、厂商限流、通知权限拒绝和多设备重复投递。
- 上游返回空正文、错误嵌在 2xx、断流、超时和可能已计费后重试。

### 9.2 监控指标

至少记录：任务到期数、认领成功率、排队延迟、AI 执行耗时、成功/失败/跳过数、租约回收数、重复幂等冲突数、推送成功率、无效 token 数、上游按 provider/model 的错误率和 token 用量。

每个 API 请求、ScheduleRun、Generation、上游请求和推送都带 `requestId/diagnosticId`。日志只能记录资源 ID、状态和耗时，禁止记录提示词全文、消息正文、Key 和推送 token。

### 9.3 验收标准

- 关闭浏览器、杀掉 Android 应用后，服务端仍能在计划时间创建消息。
- 通知点击后，客户端从 API 读取到完整正文、正确角色、会话和运行记录。
- 同一任务时点只有一个 Run、一个有效执行者；重复队列投递不产生新调用，未知上游结果不自动重发，推送重试不会重复生成。
- 任务编辑、停用、删除和清库不会被旧 worker 写回。
- 用户只能访问自己的连接、角色、会话、任务、运行和设备。
- 清除连接凭据和删除账号按策略清理密钥及关联设备；业务备份排除所有 Key、token、会话凭据和服务端租约。导出本身不删除在用凭据。
- `npm test`、`npm run build`、后端单元测试、集成测试、队列故障测试和至少一台 Android 真机推送测试全部有可追踪记录。

验收记录分别填写 `scheduledFor / queuedAt / executionStartedAt / finishedAt / pushAcceptedAt / deviceDisplayedAt? / clickedAt?`。设备展示时间没有回执时留空；“后台正常锁屏”“划掉最近任务”“系统强停”“断网/关机后恢复”分别测试。系统强停/关机不要求即时弹窗，要求服务端已生成、联网打开后可补拉且不会重新生成。

建议联调目标：服务健康且队列未饱和时，计划到持久认领的 P95 小于 15 秒；消息事务完成到首次推送请求的 P95 小于 10 秒。AI 耗时、推送厂商受理和设备展示单独统计，不能把上述目标宣传为“到点必弹窗”。这些是拟定验收目标，尚无本项目实测数据。

### 9.4 部署和运行交付

建议新建 `backend/`，包含 API、领域服务、Scheduler、Worker、Push Adapter、数据库迁移、契约和故障测试；不要把敏感配置放进前端 `VITE_*`。在开发环境提供一次启动 API、PostgreSQL、队列和 worker 的 Compose 配置，生产使用持久卷、数据库备份和独立密钥管理。

| 配置类别 | 示例变量（只列名称，不填真实秘密） |
| --- | --- |
| 数据与队列 | `DATABASE_URL, QUEUE_URL, SCHEDULER_INTERVAL_MS, RUN_LEASE_MS` |
| 身份 | `OIDC_ISSUER, OIDC_AUDIENCE, SESSION_SECRET, ALLOWED_ORIGINS` |
| 密钥与推送 | `KMS_KEY_ID, PUSH_PROVIDER, PUSH_CREDENTIALS_REF` |
| 限额与保留 | `MAX_CONCURRENT_RUNS, MAX_RUN_DURATION_MS, PUSH_TTL_SECONDS, TRANSIENT_CONTENT_TTL_SECONDS` |

API 暴露 `/health/live` 与 `/health/ready`；另监控 Scheduler 最近扫描时间、outbox 最老待发布时间、worker 心跳和队列积压，不能只看 API 200。代理对 SSE 关闭缓冲并支持心跳，API 使用 HTTPS、限定 Origin、请求体上限与账号级限流。

部署顺序为向后兼容的数据库扩展、兼容新旧事件的消费者、API/调度生产者、客户端升级、设备停止确认、灰度接管，具体版本门槛见第 11 节。停机时先停止新认领，等待正在运行的请求在截止时间内结束；超时记录未知执行，不能直接重发。数据库恢复演练也要核对恢复点之后可能已经调用的上游请求，防止恢复旧游标造成再次计费。

后端交付物必须包括正式 OpenAPI、迁移/回滚步骤、无真实 Key 的初始化样例、身份测试账号建立方式、推送证书/厂商配置清单、运行手册、故障用例和真机验收记录。本文件的表结构与 SQL 是设计示意，不是可直接执行的完整数据库迁移。

## 10. 分阶段实施计划

### 阶段 A：基础设施和任务 MVP

建立账号、数据库迁移、最小连接/伙伴/会话/消息 API、Schedule/ScheduleRun、Scheduler、outbox、队列、worker、错误码和幂等存储。先支持一个 AI 协议、私聊，以及一类实际 Android 目标机型可用的推送渠道，跑通“关闭界面后到期生成并提醒”；Web Push 可单独排期。不得只跑通桌面浏览器通知就验收 Android 后台提醒。

### 阶段 B：完整聊天与多设备

接入 Persona、Space、Conversation、Message、SSE、群聊编排、三类 AI 协议、设备生命周期和多设备去重。客户端停止直接请求上游，所有生成由服务端统一保存。

### 阶段 C：迁移、备份和运营

实现本地备份导入、媒体、账号删除、数据保留策略、管理诊断、限流、配额、告警和灰度迁移。完成旧 Android 原生任务清理后，再扩大服务端 owner 范围。

## 11. 版本控制与兼容发布

本节是后续开发和发布的约定。基础的公开版本探测接口 `/api/v1/version` 已实现，完整能力协商 `/capabilities`、任务事件字段和脚本化发布清单仍需按本文落地。不能仅凭应用版本号推断设备已支持云端任务，更不能在升级失败时自动恢复本地执行。当前发版操作见 [`RELEASE.md`](RELEASE.md)。

### 11.1 版本维度与当前基线

以下客户端版本于 2026-10-25 按代码核对。文档中的历史版本只说明当时能力，以实际提交和构建产物为准。

| 维度 | 当前基线或建议 | 变更规则 / 权威来源 |
| --- | --- | --- |
| Git 源码基线 | `dev`，`62e066a` | 完整 commit SHA 标识代码；本文件是该基线之上的文档增量，发布时记录包含文档的实际提交 |
| 前端 npm 包 | `1.0.28` | `package.json`；与 Android `versionName` 由 `npm run version:bump` 同步，不能单独手改 |
| Android 应用 | `1.0.28 / versionCode 25` | `android/app/build.gradle`；同包名每次分发新包都增加 `versionCode`，即使恢复旧代码也使用新构建号并保留可覆盖安装的签名身份 |
| 后端服务 | `0.1.0-SNAPSHOT` | `backend/pom.xml`；独立使用 SemVer，`npm run version:bump:backend` 维护；不得直接沿用 APK 版本 |
| HTTP API | `/api/v1` | 身份与资料接口已实现；版本元数据见 `GET /api/v1/version`；完整能力协商仍待建设 |
| IndexedDB schema | `4` | `src/data/db/index.ts`；新增版本和迁移函数，不改写已经发布的旧迁移 |
| 业务备份格式 | `3`（兼容导入 v2） | `BACKUP_VERSION`，位于 `src/data/repositories/validation.ts`；与数据库 schema 独立 |
| 服务端数据库 | Flyway `V1`–`V3` | 使用有序 migration ID、校验和与执行记录；不能用后端 SemVer 代替迁移状态 |
| SSE / 队列 / 推送载荷 | 当前无服务端协议实现 | 分别声明支持的 `schemaVersion`，初始值可为 `1`；兼容范围写入发布清单 |
| 资源修订与执行凭证 | 已有草案字段 | `version` 用于 `If-Match`；`execution_revision` 作废旧任务配置；`migration_epoch` 标识执行权切换；`lease_epoch` 隔离旧 worker；均不代表软件版本 |

仅修改文档无需增加 APK、npm 包或数据库版本。新增云端能力的客户端必须通过实际能力测试和清理确认才能接管任务；目前的 `1.0.12 / code 13` 不具备本文设计的云端接口。

### 11.2 Git 分支、提交和发布追踪

- 当前 `dev` 用于开发；功能使用 `feature/*`，修复使用 `fix/*`，按团队约定合入固定的发布分支，可沿用已有 `master`。发布分支开启评审与必要检查，不通过移动 `dev` 分支直接确定生产产物。
- 业务代码、契约、数据库迁移、依赖锁文件及对应文档一起评审。前后端可分别提交和发布，但每次发布都记录双方验证过的版本组合；不能只提交源码而遗漏迁移或协议变更。
- 客户端和后端分别使用不可移动的发布标签，例如 `client-vX.Y.Z`、`backend-vX.Y.Z`；测试版可用 `-rc.1`。这些只是命名约定，当前尚未建立上述发布标签；发布后不重打同名标签，不对共享发布历史强推。
- 从干净、已提交的源码及锁文件构建，一次构建得到的 APK、前端静态包和后端镜像用于各环境晋级；记录产物 SHA-256 / 镜像 digest。环境配置单独记录版本，密钥本身不进入 Git。
- 每次发布清单记录完整 Git SHA、标签、前后端版本、Android 构建号、API 主版本、数据库迁移 ID、事件协议范围、配置版本、产物摘要、测试证据和回滚目标。紧急修复使用新提交和新版本；撤销代码用可追踪的修复或 revert，不抹去已发布记录。

### 11.3 客户端与 API 的兼容策略

当前已实现公开的 `GET /api/v1/version`，返回 `serverVersion`、`apiVersion`、`clientMinVersion`、`clientLatestVersion`、下载与更新说明地址；客户端按数字分段比较版本，不能把字符串 `1.0.12` 当作小于 `1.0.9`。后续再增加鉴权后的 `GET /api/v1/capabilities`，补充 `supportedApiVersions`、按平台区分的最低支持版本、`features` 和 `compatibilityPolicyVersion`。设备继续登记 `appVersion`，Android 另外登记整数 `versionCode`；Web 用独立构建 ID。

客户端按 `features.cloudSchedules`、`features.remotePush` 等实际能力展示入口；服务端仍校验账号是否已迁移、设备是否已确认停止本地任务。版本号和客户端自报能力只用于兼容协商，不替代鉴权、授权及停止确认。

`v1` 内保持字段类型、含义、默认值和已有状态语义；只对已验证能忽略未知字段的客户端增加可选字段。删除/重命名字段、增加必填输入、改变时间单位、引入旧客户端不能处理的状态或修改执行语义，需要新 API 主版本或明确的适配层。SSE 事件名、推送点击载荷、错误码、分页游标也属于契约，不能只检查 REST 路径是否相同。

首发客户端与首发后端共同验收；开始滚动发布后，建议至少覆盖当前及上一正式客户端版本。每次发布列明准确的最低版本、已测范围、停止支持日期和升级说明，不能仅写“向下兼容”。尚未具备云端能力的历史客户端不属于可接管范围。

低于支持范围的客户端收到明确的 `CLIENT_UPGRADE_REQUIRED` 或 `API_VERSION_UNSUPPORTED` 错误与升级信息；客户端保留本地查看/备份能力，停止不兼容的写操作。云端已接管时，版本不兼容、能力查询失败或接口超时都不能触发本地自动任务。旧 API 的下线先公告并验证迁移覆盖，再停止写入，最后移除。

### 11.4 数据库与备份版本迁移

服务端 migration 文件一旦进入已部署版本就不可编辑、重命名或删除；修复用新的 migration。执行记录包含 ID、校验和、应用时间和结果；生产迁移由持有数据库锁的单一执行者完成，API 多实例不能各自在启动时争抢修改表结构。

采用“扩展 → 回填 → 切换 → 观察 → 收缩”的发布流程：先增加兼容字段/表，再以可重复、可断点方式回填，发布能够兼容新旧结构的代码，验证后切换读写，最后在后续版本删除旧结构。回填双写应在服务端事务内受控完成，不能产生两个 AI 执行方。上线前检查迁移耗时、锁表风险、旧代码读写和部分完成后的恢复。

发布清单声明本版本支持的数据库 schema 范围和最后安全回滚点。代码回滚仅允许回到能读写当前 schema 和存量数据的产物；数据库不自动执行逆向迁移。破坏性迁移优先向前修复；必须恢复备份时先停止调度并对账恢复点之后的 Run、上游调用和幂等记录，不能因为恢复了旧 `nextRunAt` 就再次调用 AI。

IndexedDB 的升级和备份格式升级分别评估。当前导入器严格接受备份 v2；增加远程媒体引用、新状态或改变字段含义时，若原格式不能表达，应升级备份格式并提供显式转换器、预检和导出兼容规则，不能在 v2 中悄悄塞入新结构。APK/网页代码降级不保证能打开较新的 IndexedDB；更新前保留可验证的业务备份，降级时不得用“清空本地库”掩盖不兼容。

### 11.5 队列、SSE 与推送的混合版本

Outbox/队列事件建议增加 `eventId, eventType, schemaVersion, producerVersion, migrationEpoch, payload`；Run 保存实际执行的 `workerVersion` 和规则快照。SSE 与推送分别维护自己的载荷版本，消费者声明能解析的范围。调度算法或时区规则有语义变化时也记录规则版本；已有 Run 保留认领时点与规则，不重新解释为另一次到期。

先发布能读取新旧事件的消费者，再切换 API/Scheduler 等生产者写新事件，最后确认旧事件已消费或保留了兼容处理器，才能移除旧解析器。未知事件版本进入隔离队列并告警、保留原文和业务关联，不丢弃、不无限重试、更不能将解析失败当成需要重新调用 AI。队列载荷只携带必要数据，仍遵循正文和凭据保留规则。

回滚消费者之前检查仍在 outbox、队列、SSE 保留区和推送重试中的协议版本；旧程序不能处理时，保持兼容消费者并向前修复。升级、回滚或更换通知 SDK 都不重置 Run ID、幂等键、防重墓碑和通知 ID，避免把旧请求再次认作新任务。

### 11.6 执行权迁移与回滚的版本门槛

迁移登记每台设备的应用版本、能力、清理确认和 `migration_epoch`。先确认网页扫描与原生闹钟已停，才允许服务端接管。无法升级或尚未上线确认的旧设备仍可能执行本地任务，不能靠后端最低版本设置远程撤销它们；按第 8 节限制接管范围。

单纯回滚 API/Worker 代码不改变 `execution_owner`。确需从服务端迁回本地时，先停止新认领、收敛或作废活动运行，再通过事务递增 `migration_epoch`，使旧队列、旧租约和迟到结果全部失效；有权限的新客户端明确确认后才恢复本地计划。每次执行权切换都递增 epoch，不回退到旧值。客户端卸载重装、降级、网络故障都不等于获得本地执行许可。

### 11.7 发布验收记录

每次前后端升级至少记录以下可复现结果，失败项修复前不扩大灰度：

- 本次版本与上一支持版本客户端的登录、任务编辑、通知点击、消息读取和升级提示。
- 新旧 worker 并存、队列积压新旧事件、未知载荷隔离，以及代码回滚后的可消费性。
- 数据库空库安装、旧版本升级、回填中断恢复及旧代码兼容；备份 v2 导入和新版格式的拒绝/转换行为。
- 更新、降级和服务回滚前后，同一计划时点保持同一 Run，只有一个执行方，未知上游结果不会自动重发。
- APK 构建号与签名覆盖安装、Web 缓存资源与 API 版本一致、完整发布清单及回滚演练记录。

## 12. 需要产品在开发前冻结的决定

1. 账号使用自有账号还是第三方身份系统。
2. AI Key 由平台统一托管、用户自行托管，还是两者并存。
3. Android 使用 FCM、厂商通道或其他推送服务；Web Push 是否同时支持。
4. “关闭历史”是否允许服务端临时处理；任务结果和运行元数据保留多久。
5. 多设备中只有部分设备允许通知时，任务是否允许启用。
6. 上游 AI 费用、额度、模型白名单和连接测试是否计费。
7. 本地数据迁移到云端后是否自动删除设备副本。

本文件中的推荐技术栈、等待上限、权限新鲜度、保留期和指标目标均是开发起点，需在正式 OpenAPI 和配置中确认。产品决定未冻结前，可以实现接口和 worker 骨架，但不能把草案路径标记为生产契约。既有 REST/SSE 目录继续参考对接草案；本文新增的一次性输入、可靠投递和执行权迁移规则应在开发时合并进入正式契约。

## 13. 参考文件

- [`README.md`](../README.md)：当前能力边界、部署限制和本地运行说明。
- [`PROJECT_HANDOFF.md`](PROJECT_HANDOFF.md)：模块职责、数据流和前端替换点。
- [`BACKEND_INTEGRATION.md`](BACKEND_INTEGRATION.md)：REST、SSE、资源字段、错误码和迁移草案。
- [`INTERFACES_DATA.md`](INTERFACES_DATA.md)：领域对象、校验、仓储和备份字段。
- [`INTERFACES_AI_CHAT.md`](INTERFACES_AI_CHAT.md)：AI 协议、聊天编排和错误契约。
- [`BACKGROUND_EXECUTION.md`](BACKGROUND_EXECUTION.md)：Android 原生任务边界及与后端 worker 的迁移关系。
