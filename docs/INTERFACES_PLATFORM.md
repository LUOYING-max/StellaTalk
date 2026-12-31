# 平台、任务、安全、媒体与页面接口说明

总览见[项目结构与交接说明](PROJECT_HANDOFF.md)；尚未实现的业务 HTTP / SSE 方案见[后端对接草案](BACKEND_INTEGRATION.md)。

本文以当前仓库源码为准，供后端对接与客户端联调使用。这里的“接口”主要是 TypeScript 模块函数、IndexedDB 中的本地模型、Capacitor 原生桥接和页面协议；除其他文档明确列出的 AI 供应商调用外，本文件涉及的功能没有现成的业务 HTTP 服务。不得把函数名直接当作已实现的服务端 URL。

- 核对日期：2026-10-26。
- 时间戳：下文的 `number` 时间均为 Unix 毫秒；`localTime` 是所选 IANA 时区中的墙钟时间。
- 异步错误：`Promise` 可能因 IndexedDB、浏览器或 Capacitor 失败而拒绝；文中只在源码明确映射时列出稳定业务错误码。
- 安全错误类型见 [`SafeError` / `AppError`](../src/core/error/index.ts)，业务模型见 [`src/data/models/index.ts`](../src/data/models/index.ts)。普通 `Error` 的中文文案不等同于稳定机器错误码。
- 文件内代码块描述当前函数签名或数据形状，不代表新增 HTTP 协议。

## 1. 本地能力和后端职责边界

| 当前已实现 | 后端对接时需要另行设计，当前没有实现 |
| --- | --- |
| 网页 JS 扫描；Android 系统闹钟与独立原生 AI 执行器；本机任务、运行记录、结果 outbox | 服务端持久定时器、任务队列、跨设备 worker、服务端重试与幂等执行 |
| 已生成回复的系统本地通知、点击通知打开本地会话 | APNs / FCM / 厂商推送、设备 token 注册、远程通知接收与服务端投递 |
| 浏览器设备密钥加密或 Android Keystore 加密保存 API Key | 后端凭据保管、用户认证、跨设备密钥同步；不能上传现有设备密钥作为替代方案 |
| 本地文件导入、画布图片压缩、缓存文件分享 | 上传 URL、对象存储、附件下载权限与远程文件管理 |
| Hash 页面路由、DOM 事件、BroadcastChannel 跨页通知 | HTTP 路由、Webhook、WebSocket 事件或可跨设备执行的命令总线 |

## 2. 任务数据与调度

源码：[`scheduler/index.ts`](../src/core/scheduler/index.ts)、[`Schedule` / `ScheduleRun`](../src/data/models/index.ts)。保存校验及认领记录由 [`repositories/index.ts`](../src/data/repositories/index.ts) 提供；页面权限约束另见第 3 节。

### 2.1 数据契约

```ts
interface Schedule {
  id: string;
  name: string;
  enabled: boolean;
  scheduleType: "once" | "daily" | "weekly";
  localTime: string;          // HH:mm
  weekdays: number[];        // 0=星期日，6=星期六
  nextRunAt: number;
  timezone: string;           // 由 Intl.DateTimeFormat 接受的时区
  targetType: "persona" | "space";
  targetId: string;
  prompt: string;
  notificationEnabled: boolean;
  missedPolicy: "skip" | "latest";
  createdAt: number;
  updatedAt: number;
}
interface ScheduleRun {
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
```

`ScheduleRun.errorMessage` 保存安全文案。任务执行成功表示本次 AI 回复成功生成；通知被系统拦截或插件发送失败不会把已成功生成的对话改为失败。

仓储通用 ID 长度为 1..200 字符；上述时间字段按有限整数 `0..8.64e15` 校验。运行的 `errorCode` 最多 100、`errorMessage` 最多 1000 字符；`retryOf` 是已有运行 ID 引用，不是网络重试次数。

### 2.2 全部调度导出

| 导出签名 | 返回与副作用 | 显式失败/约束 |
| --- | --- | --- |
| `schedulerRuntime` | Vue 响应式对象 `{ running: boolean, lastScan: number, error: string, revision: number }`，初始 `false/0/""/0` | `error` 是面向 UI 的安全文案，不是异常对象 |
| `localDateTimeToUtc(local: string, timezone: string): number` | `local` 必须是完整 `YYYY-MM-DDTHH:mm`；转换为 UTC 毫秒。夏令时缺口向后顺延，重复时间取第一次 | 日期、格式、时区非法时抛 `AppError("CONFIGURATION")` |
| `nextOccurrence(schedule: Pick<Schedule, "scheduleType"\|"localTime"\|"weekdays"\|"timezone"\|"nextRunAt">, after = Date.now()): number` | `once` 直接返回 `nextRunAt`；日/周任务在接下来至多 14 天内找严格晚于 `after` 的时间 | 日/周任务时间须为 `HH:mm`；周任务至少含一个 `0..6` 星期；无候选时 `CONFIGURATION` |
| `runScheduleNow(schedule: Schedule, retryOf?: string): Promise<void>` | 手工执行生成新的 `scheduledFor`，同一任务同一毫秒已存在记录时逐毫秒递增；认领成功后执行，`retryOf` 只保留原运行关联 | 外层认领/租约异常会设置 `schedulerRuntime.error` 后重新抛出。AI/离线/配置失败通常写入 `ScheduleRun.status="failed"`，不能仅凭 Promise 已 resolve 判定运行成功 |
| `scanDueTasks(): Promise<void>` | 网页扫描 `enabled && nextRunAt <= now` 的任务；Android 委托原生任务同步与执行，避免两套自动调度重复调用 | 网页扫描级错误转成 `schedulerRuntime.error`；支持 Web Locks 时用 `stellatalk:scheduler` 防跨页重复扫描；Android 契约见 2.4 |
| `startScheduler(): () => void` | 安装当前平台调度；网页立即/每 15 秒、恢复可见与 online 时扫描；Android 使用原生闹钟 | 清理监听不会取消已在执行的 AI 请求；Android 执行边界见后台运行文档 |
| `renewScheduleRuns(): Promise<void>` | 续本进程 active map 中仍在运行且数据库租约有效的任务运行，供原生 pulse 与原有 interval 共用 | 不续其他页面、不重新插入记录，不复活过期 / 替换 / 终态运行，不延长 AI 网络截止时间 |

### 2.3 执行、错过和并发语义

1. 扫描时重新读取任务并核对 `enabled`、`updatedAt`，执行期间旧快照不能覆盖后续修改、禁用或删除。
2. 超过计划时刻 **60 秒**视为错过。`skip` 产生 `skipped` 记录，`errorCode="MISSED"`；`latest` 只补最近一次计划时刻，不逐次补齐积压。
3. 执行通过 `repo.claimRun(schedule.id, scheduledFor, retryOf)` 认领；任务执行另由 `withRuntimeJob("schedule", schedule.id, ...)` 保护。运行租约 120 秒，每 30 秒续租。
4. 目标不存在抛 `CONFIGURATION`，离线抛 `OFFLINE`；任务创建/复用目标私聊或群聊后调用 `sendMessage`。本次新 assistant 回复含 `failed` / `cancelled`，或没有新回复，运行记为失败。
5. 成功后仅为本次新增、`status="sent"` 且正文非空的回复逐条发通知。标题与头像来自真实角色/目标，不把任务提示词作为 AI 回复通知正文。
6. 自动扫描完成后，单次任务禁用；重复任务算出下一次时间。手动 `runScheduleNow` 本身不推进计划，也不在函数入口检查 `schedule.enabled`，调用方应明确其“立即执行”语义。
7. 以上 JS 执行、Web Locks 和租约描述适用于网页及原手动执行路径；Android 自动定时任务由下节独立原生执行器处理，既不依赖 WebView 活跃，也不使用 JS 租约续命。设备关机、系统强停、权限/网络或厂商限制下仍不保证按时执行。

### 2.4 Android 原生任务同步与结果协议

源码：[`platform/native-tasks.ts`](../src/core/platform/native-tasks.ts)；完整运行、通知、迁移及真机边界见[后台运行说明](BACKGROUND_EXECUTION.md)。插件名 `NativeTasks`，业务 Key 不经该同步接口导出。

```ts
interface NativeTaskStatus {
  supported: boolean;
  exactAlarmAllowed: boolean;
  notificationAllowed: boolean;
}
interface NativeTaskSnapshot {
  schedule: Schedule;
  settings: { historyEnabled: boolean };
  conversation: Conversation;
  messages: Message[];          // 最近最多 200 条，历史关闭时为空
  personas: Persona[];
  connections: AiConnection[]; // 只有 apiKeyRef，没有 Key
  space?: Space;
  members: SpaceMember[];
}
```

| 客户端导出 | 契约 |
| --- | --- |
| `isNativeTaskPlatform(): boolean` | 仅 Android 原生平台为 true |
| `getNativeTaskStatus(): Promise<NativeTaskStatus>` | 读取实际系统权限与能力，不申请权限 |
| `ensureNativeTaskPermission(isCurrent: () => boolean): Promise<boolean>` | 启用前重新检查通知、精确闹钟；缺后者先说明再开系统设置，返回后重试；拒绝抛说明，页面失效返回 false |
| `syncNativeTasks(): Promise<boolean>` | 先 drain 再快照全部启用任务并同步；规范会话预先持久创建/复用，保证通知点击有目标；同内容去重，并发变更合并；非 Android false，失败拒绝 |
| `drainNativeTaskResults(): Promise<number>` | 校验、事务导入原生持久结果，提交后 ACK；返回真实导入数，真正修改时广播 changed；非 Android 0 |
| `clearNativeTasks(): Promise<void>` | 导入/清空全库前先同步空任务使旧 claim 永久失效，再清理原生 outbox |

| 原生方法 | 契约 |
| --- | --- |
| `getStatus()` | 返回 `NativeTaskStatus` |
| `sync({revision:number,tasks:NativeTaskSnapshot[]})` | 完整替换调度快照，持久化后注册/取消闹钟；空数组停止所有任务 |
| `drainResults()` | `{results:unknown[]}`；只读取，不删除 |
| `ackResults({ids:string[]})` | 幂等删除指定已提交结果 |
| `openAlarmSettings()` | `{opened:boolean}`，只打开设置，不当作授权成功 |

原生 outbox 项：`{id,scheduleId,scheduleUpdatedAt,scheduledFor,nextRunAt?,enabled?,messages,conversation?,run}`。`run` 只接受 `success/failed/skipped`、`finishedAt` 必填且 `leaseExpiresAt=0`；消息只接受终态，采用既有字段/引用验证，单项最多 102 条，整批 JSON 16 MiB 上限。客户端不调用带 JS 租约断言的 `repo.saveRun/saveMessages` 伪造原生运行，而在 IndexedDB 事务中完整校验并写入。

任务删除、停用或配置 `updatedAt` 不匹配则丢弃迟到结果；相同结果 ID 与 `[scheduleId+scheduledFor]` 幂等。提交成功、ACK 失败的重放不重复写入。原生推进 `nextRunAt` 时保留用户配置版本 `updatedAt`，多个未导入周期可依次合并；用户当前会话属性保留。关闭历史时不导出上下文，结果导入时也重新读取历史设置，不持久化消息，但保留运行记录。

等待计划不启动闲置前台服务。触发后 `NativeTaskService` 独立请求 AI，原生读取 Keystore 凭据、持久保存结果、直接发头像/姓名/正文通知；短暂工作状态通知在执行完成后撤除。打开应用只做结果合并，不是触发 AI 的前提。该本机机制没有远程任务服务器或 FCM/APNs 推送。

消息的 `attachments` 元数据可进入原生任务快照，但本地媒体 Blob 不通过任务同步上传，原生执行器当前不能查看图片/表情或听取语音。`NativeTaskRunner` 保留正文为空的附件消息，并将其转换为明确的文本标记，例如 `[用户发送了图片，当前定时执行无法读取其内容，请勿假装看过或听过。]`；表情、语音分别标记其类型，同时保留原有文字。该标记用于如实说明能力边界，不能将其描述为原生多模态理解。

## 3. 通知、权限与任务页面约束

本节对应 [`notifications.ts`](../src/core/platform/notifications.ts)、[`TaskEditView.vue`](../src/views/schedules/TaskEditView.vue)、[`TasksView.vue`](../src/views/schedules/TasksView.vue)。

### 3.1 全部通知导出

```ts
type SystemNotificationPermission = "granted" | "denied" | "default" | "unsupported";
interface TaskNotificationPreview {
  senderName?: string;
  content?: string;
  avatar?: string;
  conversationTitle?: string;
}
```

| 导出签名 | 返回/行为 |
| --- | --- |
| `getSystemNotificationPermission(): Promise<SystemNotificationPermission>` | 浏览器读取 `Notification.permission`，没有 API 返回 `unsupported`。原生读取 `LocalNotifications.checkPermissions().display`；Android 获得运行时授权后还要核对自定义通知频道和应用总开关。异常归一为 `unsupported` |
| `requestSystemNotificationPermission(): Promise<SystemNotificationPermission>` | 浏览器调用 `Notification.requestPermission()`；原生已授权则直接返回，否则调用 `LocalNotifications.requestPermissions()`。不会绕过 Android 被关闭的应用/频道开关；异常返回 `unsupported` |
| `showTaskCompletionNotification(taskName: string, runId: string, conversationId?: string, preview?: TaskNotificationPreview): Promise<boolean>` | 只有当前权限为 `granted` 才发送。Android 调自定义 `TaskNotifications.sendMessage`；其他原生平台调用 Capacitor 即时本地通知；浏览器创建 `Notification`。失败/未授权返回 `false`，不抛到任务执行结果 |
| `showTaskTestNotification(preview?: TaskNotificationPreview): Promise<boolean>` | 使用唯一 `notification-test-${Date.now()}-${Math.random()}` 标识发送本地测试消息，无 `conversationId`，不调用 AI、不创建任务 |
| `openTaskNotificationSettings(): Promise<boolean>` | 仅原生 Android 打开应用/频道设置；其他平台或失败返回 `false` |
| `installTaskNotificationNavigation(router: Router): () => void` | 安装浏览器通知点击回调引用及原生点击事件，等待路由初始化后打开会话；返回函数清理监听器并阻止迟到导航 |

通知正文将控制字符、双向控制字符替换为空格并折叠空白；按 Unicode 码点截断：发送者 80、正文 1500、群聊标题 80，缺省任务名 100。缺省标题为 `星语庭 · 任务完成`，缺省正文为任务完成提示。`runId` 通过 32 位 FNV 风格散列转成正整数通知 ID，浏览器 `tag` 使用完整 `runId`；ID 不是远程任务主键协议。

头像接受受限内嵌 PNG/JPEG/WebP 或通过 `validateAvatar` 的文字；浏览器只把内嵌图片放进 `Notification.icon`。Android 进一步做内容解码和尺寸检查，失败时生成文字头像。`conversationTitle` 非空表示群消息，在 Android `MessagingStyle` 显示群名。

### 3.2 创建、保存、启停的权限状态机

| 页面动作 | 是否必须重新确认系统通知权限 | 拒绝、仍为 `default`、不支持或异常的结果 |
| --- | --- | --- |
| 创建新任务并启用 | 是，先读取当前权限，非 `granted` 再申请；Android 另查精确闹钟 | 不写入任务，不导航离开编辑页 |
| Android 创建并保持暂停 | 否，不强制打开通知或闹钟权限 | 可保存有效字段；启用时再检查 |
| 保存已启用任务 | 是，不信任页面加载时缓存的旧状态 | 不保存 |
| 将已有暂停任务重新启用 | 是；重复任务还会重算下一次时间，过期单次任务先要求修改时间 | 不保存，开关维持原暂停状态 |
| 编辑并保持已有任务暂停 | 否 | 可保存其他有效字段 |
| 暂停任务 | 否 | 可暂停 |
| “立即执行”/重试已有任务 | 当前 `runScheduleNow` 不作通知授权前置检查 | AI 运行可继续；通知发送函数自行返回 `false`。不能把编辑页约束理解成所有模块调用都强制授权 |

通过创建/启用校验后强制 `notificationEnabled=true`，当前 UI 没有“取消通知但照常启用”的绕过选项。`repository.saveSchedule` 只做模型/引用校验，不向系统申请通知权限；后端同步、脚本或其他客户端若直接写入模型，需要另行遵守产品约束。

保存前还要求：名字非空、有效 IANA 时区、`HH:mm` 时间、周任务至少一天、目标角色/群聊存在、提示词非空、能计算下一次时刻；新保存的单次任务必须晚于当前时间。仓储进一步限制名字 1..100 字符、提示词 1..100000 字符、时区 1..100 字符、星期整数 `0..6` 且去重、最多 7 项。模型字符串/时间通用校验见 [`validation.ts`](../src/data/repositories/validation.ts)。

测试通知页会读取当前选中角色（群聊则取成员角色）的真实姓名/头像。Android 的横幅、铃声、振动由用户系统设置决定，函数返回 `true` 不保证一定出现横幅、播放铃声或用户已阅读。

## 4. 运行租约和数据替换互斥

源码：[`security/runtime.ts`](../src/core/security/runtime.ts)。以下是同源本地并发保护，不是用户登录、访问控制或分布式服务端锁。

Android 1.0.7 增加的 `BackgroundExecution` 服务 / 插件、全部 `background.ts` 导出、状态和事件单独列于[后台运行接口](BACKGROUND_EXECUTION.md)。后台开关是当前设备的原生偏好，不属于 `AppSettings` 或备份。

[`ensureTaskBackgroundPermission(isCurrent: () => boolean): Promise<boolean>`](../src/core/platform/task-background-permission.ts) 保留任务页兼容入口，Android 改委托 `ensureNativeTaskPermission` 检查系统通知与精确闹钟，不再为定时任务强制开启旧闲置常驻服务。暂停任务、滑动预览不触发授权；页面失效返回 false。启用/保存还需等待 `syncNativeTasks` 成功，原生同步失败时回滚任务变更，不显示假成功。手动聊天保活与原生定时任务独立。

Android 1.0.8 的 `GlmHttp.start/read/cancel` 与客户端 `fetchProviderResponse` 见 [AI 传输接口](INTERFACES_AI_CHAT.md#51-android-官方智谱原生传输)。它是网络桥接，不是脱离 WebView 的后台 AI 执行器。

`GlmHttp` 请求正文单独限制为 **16 MiB UTF-8 字节**，响应上限保持 **8 MiB**。图片的 Base64 会扩大请求体，因此四张压缩图片也必须按最终 JSON/UTF-8 大小检查；超出请求限制拒绝为 `GLM_BODY_TOO_LARGE`，客户端提示减少图片/附件，不映射为普通网络故障。增大请求限制不改变响应、并发和取消约束。

| 导出签名 | 当前契约 |
| --- | --- |
| `DATA_REPLACEMENT_KEY` | 常量字符串 `runtime:replacement`，存于 `db.settings` 的全量替换租约标识 |
| `hasActiveChat(conversationId: string): Promise<boolean>` | 查找 `runtime:job:` 记录中类型为 `chat`、资源 ID 一致且 `expiresAt > Date.now()` 的租约 |
| `assertRuntimeCurrent(kind: "chat"\|"schedule", resourceId: string): Promise<void>` | 当前页记录了该 job 时检查数据库租约、owner、任务类型、资源 ID、有效期与本地撤销位；任一不符抛 `DATA_REPLACING`。没有本地 job 时不额外报错，不代表自动获取租约 |
| `renewRuntimeJobs(): Promise<void>` | 仅续本进程当前活跃且未被撤销 / 过期的运行租约；供原生 pulse 使用，保留原有 interval。只修改已有有效记录，不复活已删除 / 被替换任务 |
| `withRuntimeJob<T>(kind: "chat"\|"schedule", resourceId: string, action: () => Promise<T>): Promise<T>` | 创建 `runtime:job:${uuid}`，记录 `{kind, resourceId, owner, expiresAt}`；120 秒租约，每 30 秒续租；结束删除。转交 `action` 的返回值与异常 |
| `withDataReplacement<T>(action: () => Promise<T>): Promise<T>` | 在无活动 job、无租约未过期的 pending/running 任务和无有效替换租约时执行；设置替换标记并每 30 秒续租，结束移除。转交 `action` 的返回值与异常 |

`withRuntimeJob` 发现有效替换标记抛 `DATA_REPLACING`，同种类/资源已有活动 job 抛 `JOB_BUSY`。支持 Web Locks 时，共用 `stellatalk:data`：job 获取 `shared`，替换获取 `exclusive + ifAvailable`；后者未能立即取得锁或存在活动记录时抛 `DATA_BUSY`。不支持 Web Locks 时以 IndexedDB 事务和租约回退。租约续租只修改仍存在记录，防止恢复后旧请求复活旧租约。

## 5. 凭据存储和原生加密边界

源码：[`security/credentials.ts`](../src/core/security/credentials.ts)、[`SecureCredentialsPlugin.java`](../android/app/src/main/java/com/stellatalk/app/SecureCredentialsPlugin.java)。唯一模块导出为 `credentials` 对象，方法如下。

| 方法 | 精确返回 | 输入/错误/副作用 |
| --- | --- | --- |
| `has(ref: string)` | `boolean` | 仅内存 vault 有值且该 ref 无存储错误时为真 |
| `status(ref: string)` | `"ready" \| "missing" \| "legacy" \| "unavailable"` | 优先存储错误，再内存可用，再旧版引用，最后缺失；不返回 Key |
| `get(ref: string)` | `string` | **返回明文 Key，仅供本机供应商请求内部使用**；缺失、旧版或存储错误时抛普通 `Error`，不能作为后端读接口/调试输出暴露 |
| `set(ref: string, key: string)` | `Promise<void>` | ref 非空且不超过 200 字符；Key 非空白且原始长度不超过 16384，保存 `trim()` 后值。全量清理中拒绝保存。持久化成功才加入内存；并发替换可使旧操作取消 |
| `restore(refs?: readonly string[])` | `Promise<{ legacyRefs: string[]; failedRefs: string[] }>` | 不传 refs 时取本地所有连接 `apiKeyRef` 并去重；恢复到内存，不在结果返回 Key。损坏/解密失败逐 ref 记录不可用；返回的是当前状态集合，未必只含本次 refs |
| `remove(ref: string)` | `Promise<void>` | 验证 ref，先使内存旧值失效，排队删除原生/IndexedDB 密文；失败抛可重试操作提示 |
| `lock()` | `void` | 内部生命周期内存重置，取消旧世代操作并广播 `reset`；不删除磁盘密文。不是需要用户输入口令的锁屏功能 |
| `clear()` | `Promise<void>` | 使全部内存凭据失效，等待待完成操作，删除全部密文与设备密钥；并发调用复用清理 Promise，失败不恢复旧内存凭据 |
| `isEncrypted(ref: string)` | `Promise<boolean>` | 等待该 ref 的排队写入后，判断 IndexedDB 是否有记录，或原生平台该 ref 是否已在内存；不是解密成功、密文未损坏或算法有效性的证明 |

### 5.1 存储形状与边界

- 普通 `AiConnection` 只存 `apiKeyRef`，不存 Key。内存 vault 为 `Map<ref, plaintext>`；请求层从这里取 Key，凭据不应进入 Pinia 持久化、URL、日志、诊断或数据导出。
- Web 使用 WebCrypto AES-GCM 256 位、不可导出 `CryptoKey`，设备密钥保存在 IndexedDB 设置项 `security:device-key:v1`；每条 12 字节随机 IV，`additionalData` 为 UTF-8 ref。密文 `CredentialRecord` 为 `{id, ciphertext, salt:"", iv, kdfParams:{iterations:0,hash:"device-key"}, algorithmVersion:2}`，二进制字段 Base64 编码。
- Android 原生分支不把密文留在 JS 的 `db.credentials`，而使用 Keystore AES-GCM 与应用私有 SharedPreferences，详见第 9 节。当前 `Capacitor.isNativePlatform()` 走原生凭据分支，但仓库只实现了 Android 自定义插件，不能据此宣称 iOS 自定义凭据插件已经可用。
- `algorithmVersion:1` 旧口令凭据不会自动解密，状态为 `legacy`，需要重新输入一次 Key；没有定时过期、周期锁定或常规用户“解锁”步骤。
- 仓储 `exportData()` 按业务字段白名单重建备份，明确不读取凭据表；角色 JSON 文档同样不带连接/Key。原生桥接日志在 [`capacitor.config.ts`](../capacitor.config.ts) 中通过 `loggingBehavior:"none"` 关闭。
- “接口不回传 Key”的对接边界应指业务列表/状态/备份。不能误写成本机所有函数都不回传：现有 `credentials.get()` 和原生 `SecureCredentials.get()` 都会在受控客户端内部返回明文以便请求 AI 服务。未来服务端若接管密钥，必须另行设计保存与撤销接口，不能照搬这两个读方法为公开 HTTP 接口。

## 6. 文件导出与媒体处理

### 6.1 文本文件导出

源码：[`platform/files.ts`](../src/core/platform/files.ts)。全部导出：

```ts
type FileExportResult = "downloaded" | "shared" | "cancelled";
function exportTextFile(options: {
  content: string;
  filename: string;
  mimeType: string;
}): Promise<FileExportResult>;
```

浏览器用 `Blob`、Object URL 和 `<a download>` 发起下载，返回 `downloaded`；这个状态不是磁盘写入确认。Object URL 1 秒后回收。原生以 UTF-8 写 `Directory.Cache` 的 `stella-exports/${uuid}/${safeFilename}`，调用 `Share.share({title,dialogTitle,files:[uri]})`。分享返回非空 `activityType` 为 `shared`；未报告接收者或用户取消为 `cancelled`。明确取消异常时尽力删除缓存；未报告接收者的正常返回会保留缓存，防止接收应用仍在读取。非取消错误向调用方抛出。

原生文件名过滤控制字符和 `< > : " / \ | ? *`，保留末尾 1..10 个字母数字扩展名，文件主名按 UTF-8 截到 220 字节，移除前导点并做空名回退 `StellaTalk`。当前导出函数本身不设内容大小上限，不能把下方导入上限误当成它的限制。

### 6.2 头像、封面和聊天背景的全部导出

| 模块 | 导出签名 | 行为与限制 |
| --- | --- | --- |
| [`media/avatar.ts`](../src/core/media/avatar.ts) | `isAvatarImage(value: unknown): boolean` | 严格 `data:image/(jpeg\|png\|webp);base64,...`；Base64 长度须为 4 的倍数、可逆规范编码、图片文件头匹配；整个字符串上限 `200*1024` 字符 |
| 同上 | `validateAvatar(value: unknown): value is string` | 接受上述图片，或最多 1000 字符文字；文字不能以 scheme 开头、不能含 `/` 或 `\`，空文字也可通过。拒绝远程地址、文件路径和 SVG |
| 同上 | `prepareAvatar(file: File): Promise<string>` | 输入 JPEG/PNG/WebP，`0 < size <= 5*1024*1024` 字节，验证 MIME 与文件头；解码后宽高均 `<=16384`、总像素 `<=40000000`；中心裁正方形，尝试 256/128 像素和 WebP 质量 0.86/0.65/0.4，返回不超过 `180*1024` 字符的受控 Data URL；不支持 WebP 时允许画布 PNG 回退 |
| [`media/cover.ts`](../src/core/media/cover.ts) | `isCoverImage(value: unknown): boolean` | 与头像同样做规范 Base64 和文件头校验，输出只接受 JPEG/PNG/WebP Data URL，整个字符串上限 `2*1024*1024` 字符 |
| 同上 | `validateCover(value: unknown): value is string` | 接受空串（无封面）或有效封面 Data URL；不接受文字、远程图片、文件路径或 SVG |
| 同上 | `prepareCover(file: File): Promise<string>` | 输入 JPEG/PNG/WebP/GIF，`0 < size <= 10*1024*1024` 字节，尺寸/像素上限同头像；保持比例，依次尝试长边限制 1600/1200/800 和质量 0.88/0.72/0.52，返回受控静态 Data URL；GIF 只提取首帧，不保存动画 |
| [`media/chat-background.ts`](../src/core/media/chat-background.ts) | `CHAT_BACKGROUND_WIDTH` / `CHAT_BACKGROUND_HEIGHT` | 常量 `900` / `1200` |
| 同上 | `isChatBackground(value: unknown): value is string` | 直接复用 `isCoverImage` 的内容、长度和格式规则 |
| 同上 | `loadChatBackground(file: File): Promise<HTMLImageElement>` | 仅 JPEG/PNG/WebP，先 `prepareCover` 验证压缩再加载；不接受 GIF |
| 同上 | `drawChatBackground(canvas, image, crop: {zoom:number; x:number; y:number}): void` | 输出画布固定 900×1200；按覆盖比例裁剪，zoom 限制 1..3，x/y 限制 0..1，非有限数字按对应最小值处理 |
| 同上 | `exportChatBackground(canvas: HTMLCanvasElement): string` | 尝试 JPEG 质量 0.86/0.7/0.5；通过 `isChatBackground` 时返回 Data URL，否则抛过大错误；此函数不重新设置画布尺寸，标准调用应先经过 `drawChatBackground` |

处理失败（不支持 MIME、空/过大文件、签名不符、解码失败、画布不可用或压缩仍过大）抛普通 `Error` 的用户提示。这里“字节”用于原始 `File.size`，“字符”用于含前缀的 Base64 Data URL 长度，后端校验不能混用。上述流程只在本地解码重编码，没有图片上传、远程图片拉取或存储桶 URL 协议。

## 7. 角色文档与长期记忆

源码：[`memory/document.ts`](../src/core/memory/document.ts)。格式与全部导出如下。

```ts
const MAX_MEMORY_LENGTH = 100_000;
const MAX_MEMORY_FILE_BYTES = 1024 * 1024;
interface PersonaDocument {
  format: "stellatalk.persona";
  version: 1;
  name: string;
  description: string;
  systemPrompt: string;
  memory: string;
}
type MemoryImport =
  | { kind: "text"; text: string }
  | { kind: "persona"; document: PersonaDocument };
```

| 导出签名 | 返回与校验 |
| --- | --- |
| `parseMemoryDocument(text: string, filename: string): MemoryImport` | 扩展名大小写不敏感，允许 `.md/.markdown/.txt/.json`；UTF-8 编码后不超过 1 MiB；移除开头 BOM 并统一 CRLF/CR 为 LF。文本须非空、最多 100000 字符且不含 NUL，返回 trim 后文本；JSON 则严格解析为角色文档 |
| `readMemoryDocument(file: File): Promise<MemoryImport>` | 先检查 File 字节数，再通过 `TextDecoder("utf-8", {fatal:true})` 严格读取，拒绝非 UTF-8；随后调用 `parseMemoryDocument` |
| `appendMemoryText(current: string, incoming: string): string` | 当前文本 trim 后非空时，以 `current.trimEnd() + "\n\n" + incoming` 合并，否则直接使用 incoming；合并后不超过 100000 字符、不含 NUL |
| `exportPersonaDocument(persona: Persona): string` | 白名单导出上述 version 1 JSON，缩进 2 空格；名字 trim，缺失 memory 取空串；会再次执行文档校验 |

JSON 顶层只允许 `format/version/name/description/systemPrompt/memory` 六个字段，其他字段拒绝；name 最多 100 字符，description 最多 2000，systemPrompt 与 memory 分别最多 100000，全部字符串不得包含 NUL，name/systemPrompt 必须 trim 后非空。导出不包含 persona ID、头像、连接、Key、模型、消息或会话。本地 `Persona.memory` 是角色级长期文本，与会话历史分开；本模块没有向量库、知识库上传、服务器记忆同步或 PDF/Word 解析接口。

## 8. 导航、键盘和滑动接口

安装位置见 [`src/main.ts`](../src/main.ts)，卸载与 HMR 会调用返回的清理函数。

| 导出 | 签名与行为 |
| --- | --- |
| [`installAndroidBackNavigation`](../src/core/platform/navigation.ts) | `(router: Router): () => void`；非 Android 返回空清理。Android 监听 Capacitor `App.backButton`，优先向最上层可见 dialog 发可冒泡 `Escape`（即使不可关闭也消耗返回），然后关闭更多/主题菜单，再关闭 details；消息根页 `/chats` 优先 `App.minimizeApp()`，不沿旧历史重开详情。子页使用已知应用内历史返回，无可用应用内历史则 replace `/chats`；不单独依据原生 `canGoBack` 离开应用。不会调用 `exitApp`、启动后台授权或停止已有服务。监听/处理异常只记 console.warn |
| [`installKeyboardViewport`](../src/core/platform/viewport.ts) | `(): () => void`；综合 `innerHeight/visualViewport.height` 与原生键盘 show/hide，更新根节点 CSS `--app-height`、`data-keyboard="open\|closed"`；高度为正且高度/开关变化时发 `stellatalk:keyboard`。强制文档层 scroll 归零，由内部面板滚动。清理时移除所有事件、RAF、CSS 和原生监听 |
| [`SwipeDestination`](../src/core/platform/swipe-navigation.ts) | `{direction:"left"\|"right"; path?:string; profile?:boolean}`，仅前端页面手势目标 |
| [`createSwipeNavigation`](../src/core/platform/swipe-navigation.ts) | 输入及返回方法见下方，处理移动端 touch/pen 手势，不自行注册 DOM 监听 |
| [`createSwipeMotion`](../src/core/platform/swipe-motion.ts) | 输入及返回方法见下方，只处理 transform 动画，不执行页面导航 |

```ts
createSwipeNavigation(options: {
  router: Router;
  blocked: () => boolean;
  openProfile: () => void;
  width?: () => number;
  drag?: (offset: number, destination?: SwipeDestination) => void;
  settle?: (offset: number, duration: number, destination?: SwipeDestination) => Promise<void>;
  reset?: () => void;
  navigated?: (direction: "left" | "right") => void | Promise<void>;
}): {
  begin(event: PointerEvent): void;
  move(event: PointerEvent): void;
  finish(event: PointerEvent): Promise<void>;
  cancel(): void;
  routeChanged(): void;
  lostCapture(event: PointerEvent): void;
  guardClick(event: MouseEvent): void;
};

createSwipeMotion(options: {
  current: () => HTMLElement | undefined;
  neighbor: () => HTMLElement | undefined;
  width: () => number;
  preview: (destination?: SwipeDestination) => void;
  profileOffset: (offset: number) => void;
}): {
  drag(next: number, target?: SwipeDestination): void;
  settle(end: number, duration: number): Promise<void>;
  reset(): void;
};
```

手势仅在 `(max-width:760px)`、主 pointer 的 touch/pen、主按钮、无选中文本且未 blocked 时开始；输入控件、按钮/链接中的指定交互区、横向滚动容器、`data-swipe-ignore` 等不触发。导航顺序为 `/chats` → `/chats?panel=contacts` → `/spaces` → `/settings/data`；其他两个设置页视同最后一页。聊天首页右滑打开个人抽屉；会话详情右滑回 `/chats`。编辑任务/群聊不是此手势序列成员。

`cancel/routeChanged` 使旧异步收尾失效，调用方应在路由变化、尺寸变化、抽屉关闭或组件卸载时配合清理。手势后 450ms 抑制一次非键盘点击，`event.detail===0` 的键盘点击不拦截。动画只更改 transform/will-change，`prefers-reduced-motion:reduce` 时立即完成，`reset` 会结束待完成 settle Promise 并清空样式。用户回调拒绝可能从 `finish` 传播，模块没有后端错误码。

## 9. Android 原生插件契约

注册：[`MainActivity.java`](../android/app/src/main/java/com/stellatalk/app/MainActivity.java) 在 `super.onCreate` 前注册 `SecureCredentialsPlugin`、`TaskNotificationsPlugin`、`NativeTaskSchedulerPlugin`、`BackgroundExecutionPlugin`、`GlmHttpPlugin` 和 `SharedImagesPlugin`。这是 Capacitor 插件名，不是全局浏览器 HTTP 服务。

### 9.1 `SecureCredentials`

```ts
set({ ref: string, value: string }): Promise<void>;
get({ ref: string }): Promise<{ value?: string }>;
remove({ ref: string }): Promise<void>;
clear(): Promise<void>;
```

源码：[`SecureCredentialsPlugin.java`](../android/app/src/main/java/com/stellatalk/app/SecureCredentialsPlugin.java)。ref 非空且长度 <=200，value 非空白且长度 <=16384；方法同步串行处理。`set` 成功无返回体，`get` 找不到记录返回空对象，找到则返回解密明文 `value`；上述方法失败通过 `call.reject(中文安全提示)` 拒绝，不返回底层异常/密钥材料。原生 `set` 验证 trim 后非空但直接保存传入 value；标准 JS 包装层已经 trim。

Keystore alias 为 `stellatalk.credentials.v1`，AES 256/GCM/NoPadding，AAD 为 ref，认证标签 128 位，不要求每次用户认证。私有 SharedPreferences `stellatalk_secure_credentials` 按 ref 保存 JSON `{version:1,iv,ciphertext}`（Base64）。恢复时检查记录字符串 <=100000、version=1、IV 解码后 12 字节；`clear` 同时删 SharedPreferences 和 Keystore alias。此本机加密不代表浏览器运行时拿不到 Key；桥接 `get` 的调用者仍会获得明文，不能开放给不可信内容。

### 9.2 `TaskNotifications`

源码：[`TaskNotificationsPlugin.java`](../android/app/src/main/java/com/stellatalk/app/TaskNotificationsPlugin.java)，TS 内部桥接声明见 [`notifications.ts`](../src/core/platform/notifications.ts)。

| 方法/事件 | 参数 | 返回/行为 |
| --- | --- | --- |
| `getStatus()` | 无 | `Promise<{enabled:boolean}>`；先确保频道存在，再核对应用通知总开关、Android 13+ `POST_NOTIFICATIONS` 和频道 importance；异常 reject `无法读取系统消息提醒设置` |
| `sendMessage(options)` | `{id:number,title:string,body:string,conversationId?:string,senderName?:string,avatar?:string,conversationTitle?:string}` | `Promise<{shown:boolean}>`；权限关闭、id<=0 或异常返回 false，成功调用系统 notify 返回 true。原生缺省 id=1；标准 TS 包装会传正散列 ID |
| `openSettings()` | 无 | `Promise<{opened:boolean}>`；应用总开关已启用则优先频道设置，否则应用通知设置；失败回退应用详情；最终失败返回 false |
| `getLaunchConversation()` | 无 | `Promise<{conversationId?:string}>`，读取并清空冷启动会话，只消费一次 |
| `addListener("messageActionPerformed", listener)` | `listener({conversationId?:string})` | 标准 Capacitor `Promise<PluginListenerHandle>`；暖启动新 Intent 携带有效会话时发，原生使用 `notifyListeners(..., true)` 保留事件直到有监听者 |

频道 ID `stellatalk-task-results-v2`，名称“聊天消息提醒”，首次创建默认 high importance、振动、系统默认通知声、锁屏 private；已存在频道不重调，保留用户设置。通知为 `MessagingStyle`，sender 是真实姓名/受限头像，`conversationTitle` 决定群消息显示。锁屏 publicVersion 只显示“星语庭 / 收到一条新消息”。

头像原生输入字符串 <=2800000、解码 bytes <=2097152，位图宽高 <=8192、总像素 <=16777216，采样缩小后输出 128×128 圆形；无有效位图时尝试文字头像或姓名前两码点。插件不会下载外部 URL。

点击通过显式 `MainActivity` Intent，action=`com.stellatalk.app.TASK_MESSAGE_OPEN`，extra=`stellatalk.task.conversation`，data=`stellatalk://notification/${id}`，带 CLEAR_TOP/SINGLE_TOP 与 immutable/update-current PendingIntent。接收会话 ID 要求非空、长度 <=300，消费后删 extra。**该 URI 是内部 PendingIntent 标识**；当前 Manifest 没有 VIEW/BROWSABLE scheme 注册，不能当作已实现的外部深链 API。

[`AndroidManifest.xml`](../android/app/src/main/AndroidManifest.xml) 使用 `singleTask`、`adjustResize`，禁用明文网络和备份；目前自定义通知插件只展示已产生的消息，没有 AlarmManager/WorkManager 任务注册、远程推送 token 或后台 AI 执行方法。Capacitor 自带 LocalNotifications 负责请求系统通知权限，非本插件自定义方法。

### 9.3 `SharedImages` 外部图片分享入口

源码：[`SharedImagesPlugin.java`](../android/app/src/main/java/com/stellatalk/app/SharedImagesPlugin.java)、[`platform/shared-media.ts`](../src/core/platform/shared-media.ts)。Manifest 注册 `ACTION_SEND` 和 `ACTION_SEND_MULTIPLE` 的 `image/*` 过滤器，允许 Android 系统分享面板将实际图片文件交给星语庭；插件在 `load()` 处理冷启动，在 `handleOnNewIntent()` 处理已打开应用收到的分享。

```ts
interface SharedImage {
  base64: string; // 原始 Base64，不含 data: 前缀，不返回 content URI
  mimeType: "image/jpeg" | "image/png" | "image/gif" | "image/webp";
  name: string;
}
interface SharedImageBatch {
  images: SharedImage[];
  errors: string[]; // 部分失败/超限可与成功图片同时返回，文案不是稳定错误码
}

// 原生桥接方法与事件
consumeSharedImages(): Promise<SharedImageBatch>;
addListener("sharedImagesReceived", listener: () => void): Promise<PluginListenerHandle>;

// TS 公开包装
isSharedMediaSupported(): boolean;
installSharedMedia(onBatch: (batch: SharedImageBatch) => void): Promise<() => void>;
sharedImageToFile(image: SharedImage): File;
```

- `sharedImagesReceived` 只表示队列可消费，事件不携带 Base64；接收方再调用 `consumeSharedImages()`。原生串行队列在读取完成后原子取出并清空，重复事件和首次读取不会重复导入。`installSharedMedia` 先装监听、再首次消费，串行合并并发通知；返回的函数移除监听并忽略迟到结果。非 Android 返回空清理函数，消费返回空批次。
- 接收 `EXTRA_STREAM` 和 `ClipData` 的 `content://` URI，同一 Intent 内按 URI 去重。已捕获的 Intent 标记为已处理并移除 stream/ClipData，防 Activity 重建重复导入；在原生工作线程即时、限量读取，不在 UI 线程读取大图片。流使用后关闭，尝试释放临时只读授权，不请求持久 URI 授权、图库/存储访问权限，也不保存外部 URI。
- 原生待消费队列最多 **9 张**，单张原始内容最多 **10 MiB**，队列原始内容合计最多 **30 MiB**；TS 层重新校验相同限制。原生根据真实文件头识别 JPEG、PNG、WebP、GIF，拒绝 SVG、非图片内容、`file://` 和文本/商店链接。最终导入本地媒体时仍遵守现有压缩、像素与 GIF 5 MiB 入库限制，不能把共享接收限额当作入库限额。
- 原生队列只在当前进程内存中保存，跨 Activity 重建可消费，进程退出不提供持久重放保证。前端 [`SharedMediaInbox.vue`](../src/components/SharedMediaInbox.vue) 由用户选择加入表情库或放入指定聊天草稿；接收分享本身不会自动发送给 AI。
- QQ/微信只有在对应版本确实向系统分享实际图片/GIF 文件时才能经此入口导入；不读取它们的私有目录、收藏表情库、账户数据，也不解析表情商店链接。某个应用/表情是否提供系统文件分享，需在目标版本真机确认；无法分享时使用相册/文件选择导入已保存的图片。

## 10. JS 事件和跨页广播

| 名称/传输 | 载荷 | 生产者 → 消费者与语义 |
| --- | --- | --- |
| `window` 的 `stellatalk:changed` (`Event`) | 无 `detail` | scheduler 的运行变更、[`network/chat.ts`](../src/core/network/chat.ts) 的会话变更 → App 刷新工作区、scheduler 广播；只是刷新信号，消费者重新读本地库 |
| `window` 的 `stellatalk:credentials` (`Event`) | 无 `detail` | credentials 保存/恢复/失效等 → 连接页、聊天页更新状态；不会携带 Key |
| `window` 的 `stellatalk:profile` (`Event`) | 无 `detail` | ChatsView → App 打开个人抽屉并取消旧滑动 |
| `window` 的 `stellatalk:keyboard` (`CustomEvent`) | `detail:{height:number,open:boolean}` | viewport → ConversationView 布局/滚动响应；height 为可用应用视口像素，不是键盘高度 |
| BroadcastChannel `stellatalk:credentials` | `{type:"changed",ref:string}` / `{type:"remove",ref:string}` / `{type:"reset"}` | 跨同源页面使内存 ref 失效；changed 还触发该 ref 恢复。只传引用和操作，不传明文/密文 |
| BroadcastChannel `stellatalk:schedules` | 字符串 `"changed"` | scheduler 在本页 changed 事件时发送；其他页收到只增加 `schedulerRuntime.revision`，不直接执行任务 |
| BroadcastChannel `stellatalk:changes` | 当前接收端不解析载荷 | App 安装 `channel.onmessage=refresh`；当前 `src` 中未见匹配发送者，不能宣称它已有完整发布协议 |
| Capacitor `localNotificationActionPerformed` | 读取 `event.notification.extra?.conversationId` | 非 Android 自定义桥接路径兼容的系统本地通知点击 → router；仅字符串会话 ID 导航 |
| Capacitor `messageActionPerformed` | `{conversationId?:string}` | 自定义 Android 通知插件 → router；冷启动同时通过 getLaunchConversation 一次性恢复 |
| Capacitor `sharedImagesReceived` | 空对象；不含图片本身 | `SharedImages` → `installSharedMedia`，通知后消费原生一次性队列；冷启动监听后主动消费补齐 |
| Capacitor `backButton` | `BackButtonListenerEvent`；不以原生 `canGoBack` 作为独立的应用内历史依据 | Android App 插件 → 弹层、消息首页最小化、子页返回优先级逻辑 |
| Capacitor `keyboardDidShow` / `keyboardDidHide` | 当前包装回调不读取载荷 | Keyboard 插件 → viewport 更新 open 状态 |

`stellatalk:swipe-preview` 是 Vue provide/inject 布尔键：[`MobilePagePreview.vue`](../src/components/MobilePagePreview.vue) 提供 true，使预览用 DataView 不重复加载统计；它不是 DOM 事件或跨端协议。Web Locks 名称 `stellatalk:data`、`stellatalk:scheduler` 和 `stellatalk:chat:${conversationId}` 也不是消息事件。所有浏览器事件/BroadcastChannel 都是本机同源机制，没有远程订阅、签名校验、鉴权或服务端投递保障。

## 11. 全部页面路由和 Query 协议

路由定义：[`src/app/router.ts`](../src/app/router.ts)。使用 `createWebHashHistory()`，即浏览器入口形如 `/#/chats`。以下路径是客户端页面，不是服务端 REST 路径。

| 路径 | 页面/行为 | 动态参数 |
| --- | --- | --- |
| `/` | 重定向 `/chats` | 无 |
| `/chats` | 聊天列表/联系人页 | Query 见下文 |
| `/chats/:id` | 对话页 `ConversationView` | 本地会话 ID |
| `/spaces` | 群聊列表 | 无 |
| `/spaces/:id/edit` | 群聊编辑页 | `id="new"` 为新建，其余为群聊 ID |
| `/tasks` | 定时任务列表 | 无 |
| `/tasks/:id/edit` | 任务编辑页 | `id="new"` 为新建，其余为任务 ID |
| `/settings` | 重定向 `/settings/connections` | 无 |
| `/settings/connections` | AI 连接管理 | 无已实现专用 Query |
| `/settings/personas` | AI 伙伴编辑/列表 | 无已实现专用 Query |
| `/settings/data` | 数据与偏好 | 无已实现专用 Query |
| 未匹配路径 | 重定向 `/chats` | 无 |

每次导航设置 `document.title = "页面标题 · StellaTalk"`，页面滚动恢复到顶部。通知点击使用 `/chats/${encodeURIComponent(conversationId)}`，并先等待 `router.isReady()`；ID 必须对应当前设备已有会话，当前没有从服务器拉取不存在会话的协议。

### 11.1 已实现 Query 行为

| Query | 消费位置 | 语义 |
| --- | --- | --- |
| `/chats?panel=contacts` | [`ChatsView.vue`](../src/views/chat/ChatsView.vue)、App、swipe-navigation | 值严格等于字符串 `contacts` 时显示联系人，否则显示聊天；刷新和浏览器返回均按 Query 恢复 |
| `/chats?new=1` | ChatsView 的 immediate watcher | `route.query.new` 为 truthy 时打开“新聊天”选择器，默认 private tab；随即 `router.replace` 删除 `new`，保留其他 query/hash，防返回重复弹出。实现不是严格校验值为 `1`；`new=0` 等非空字符串也触发 |

其余页面没有实现专用 Query 业务协议。`id="new"` 是编辑路由参数约定，不是 Query；`conversationId` 通过通知插件/extra 传递，不是现有 `?conversationId=` 页面约定。未实现服务端登录回跳、外部账号授权 callback 或通用 Android URL 深链。

## 12. 历史本地 HTTP 代理（非当前应用依赖）

源码：根目录 [`server.mjs`](../server.mjs) 与 [`legacy/server.mjs`](../legacy/server.mjs)，两份当前实现相同；调用者是历史 [`app.js`](../app.js) / [`legacy/app.js`](../legacy/app.js) 的 `remoteReply`。当前入口 [`src/main.ts`](../src/main.ts)、[`package.json`](../package.json) 的 Vite 启动脚本与 [`vite.config.ts`](../vite.config.ts) 没有使用此代理，Vite 也没有配置 `/api/chat` 转发。

### 12.1 `POST /api/chat`

这是已存在的**历史** HTTP 接口，仅在手动启动对应 `server.mjs` 时存在。服务器端口 `Number(process.env.PORT || 4173)`，没有显式绑定 localhost host；不能因日志写 localhost 就假设它只监听回环地址。

```ts
// 请求 Content-Type: application/json；请求体最多 1024*1024 字节
{
  endpoint?: string;       // 优先于 baseUrl
  baseUrl?: string;
  apiKey: string;          // 历史协议直接在请求体传 Key
  model?: unknown;        // String(body.model || "deepseek-chat")
  messages: unknown[];    // 仅检查顶层数组，未逐项校验
  temperature?: unknown;
  max_tokens?: unknown;
  // 历史前端还传 provider/conversationId，代理实际忽略它们
}
```

代理对目标执行 URL 解析，允许 `http:`/`https:`；路径若不以 `/chat/completions` 结束则追加该后缀。上游请求固定为 `POST`，`Content-Type/Accept: application/json`，`Authorization: Bearer ${trimmedApiKey}`，body 为 `{model,messages,stream:false}`，仅在不为 undefined 时透传 `temperature/max_tokens`。没有 SSE、取消上游联动、请求超时、自动重试或供应商原生协议适配。

| 情况 | 本地 HTTP 状态与 JSON |
| --- | --- |
| body 超过 1 MiB | `413 {error:{message:"请求体过大"}}` |
| JSON 无法解析 | `400 {error:{message:"请求体不是有效 JSON"}}` |
| 地址/Key 缺失或 messages 不是数组 | 400，`{error:{message:相应中文提示}}` |
| 上游 fetch 连接失败 | `502 {error:{message:"无法连接到模型服务，请检查 API 地址和网络"}}` |
| 上游非 2xx | 透传上游 HTTP 状态，`{error:{message:上游error.message或message或本地兜底,status:上游状态}}` |
| 上游 2xx | 本地 200 返回解析后的整个 JSON；空上游正文是 `{}`，上游非 JSON 即使状态 2xx 也返回本地 200 的 `{error:{message:"模型服务返回了无法解析的响应",status:上游状态}}` |

JSON 响应头为 `Content-Type: application/json; charset=utf-8`、`Cache-Control:no-store`、`Access-Control-Allow-Origin:*`。任意路径 OPTIONS 返回 204，允许 POST/OPTIONS 和 Content-Type。其他请求尝试按脚本目录提供静态文件，根路径读 index.html，不是 Vue SPA 路由回退，未找到返回 404。

历史实现没有统一的顶层对象/异常包裹校验：例如合法 JSON `null` 在读取 `body.endpoint` 时会异常，未保证返回结构化 400；上游正文读取阶段的异常也没有完整归一。上表描述源码已明确处理的分支，不是所有畸形请求的稳定错误保证。

这份历史代理没有用户鉴权、目标主机白名单或生产级请求隔离，并接收客户端明文 Key、透传上游错误文案；与当前安全错误白名单及本机加密边界不同。它应作为迁移参照，不应直接公开部署或误称为已建成的后端。未来后端协议请另见主交接/后端规划文档，不把建议路由写成当前可调用接口。

## 13. 导出覆盖自查

本次按下列模块的 `export` 声明逐项对照源码，所有当前公开 TS 导出都在对应节描述；未把模块内私有函数擅自列作公共服务。

| 模块 | 已覆盖导出 |
| --- | --- |
| scheduler/index.ts | schedulerRuntime、localDateTimeToUtc、nextOccurrence、runScheduleNow、scanDueTasks、startScheduler、renewScheduleRuns |
| security/runtime.ts | DATA_REPLACEMENT_KEY、hasActiveChat、assertRuntimeCurrent、withRuntimeJob、withDataReplacement |
| security/credentials.ts | credentials 及 has/status/get/set/restore/remove/lock/clear/isEncrypted 全部 9 个方法 |
| platform/files.ts | FileExportResult、exportTextFile |
| platform/notifications.ts | SystemNotificationPermission、TaskNotificationPreview、installTaskNotificationNavigation、getSystemNotificationPermission、requestSystemNotificationPermission、showTaskCompletionNotification、showTaskTestNotification、openTaskNotificationSettings |
| platform/native-tasks.ts | NativeTaskStatus、NativeTaskSnapshot、isNativeTaskPlatform、getNativeTaskStatus、ensureNativeTaskPermission、syncNativeTasks、drainNativeTaskResults、clearNativeTasks |
| platform/shared-media.ts | SharedImage、SharedImageBatch、MAX_SHARED_IMAGES、MAX_SHARED_IMAGE_BYTES、MAX_SHARED_BATCH_BYTES、isSharedMediaSupported、consumeSharedImages、installSharedMedia、sharedImageToFile |
| platform/background.ts | BackgroundExecutionStatus、backgroundRuntime、refreshBackgroundStatus、enableBackgroundExecution、disableBackgroundExecution、retireLegacyTaskKeepalive、openBackgroundBatterySettings、openBackgroundAppSettings、prepareChatBackground、installBackgroundExecution；全部签名与迁移语义见[后台运行接口](BACKGROUND_EXECUTION.md#可选手动聊天保活) |
| platform/navigation.ts | installAndroidBackNavigation |
| platform/viewport.ts | installKeyboardViewport |
| platform/swipe-navigation.ts | SwipeDestination、createSwipeNavigation（含全部 7 个返回方法） |
| platform/swipe-motion.ts | createSwipeMotion（drag/settle/reset） |
| media/avatar.ts | isAvatarImage、validateAvatar、prepareAvatar |
| media/cover.ts | isCoverImage、validateCover、prepareCover |
| media/chat-background.ts | CHAT_BACKGROUND_WIDTH、CHAT_BACKGROUND_HEIGHT、isChatBackground、loadChatBackground、drawChatBackground、exportChatBackground |
| memory/document.ts | MAX_MEMORY_LENGTH、MAX_MEMORY_FILE_BYTES、PersonaDocument、MemoryImport、parseMemoryDocument、readMemoryDocument、appendMemoryText、exportPersonaDocument |
| app/router.ts | router（全部路径、重定向及已实现 Query 见第 11 节） |
| 手写 Android 插件 | SecureCredentials 4 个 PluginMethod；TaskNotifications 4 个 PluginMethod 和 messageActionPerformed 事件；SharedImages.consumeSharedImages 和 sharedImagesReceived 事件；MainActivity 注册/Intent 生命周期；其他原生任务与网络插件见对应文档 |

本文件由源码静态核对产生，没有为撰写文档调用真实 AI 服务、通知投递、网络请求或执行测试。
