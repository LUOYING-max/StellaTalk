# Android 定时消息与后台运行

核对日期：2026-10-24。当前 Android 定时任务由系统闹钟与独立 Java AI 执行器处理；网页端继续使用页面内的 JavaScript 调度。两者都直接请求用户配置的 AI 服务，没有新增账号、云端队列或远程推送服务。

## 使用方式

创建启用任务、保存已启用任务或将暂停任务重新启用时，应用重新检查系统通知及“闹钟和提醒”权限。通知拒绝、权限不可读、安装包不支持或系统任务同步失败时，不把任务报告为成功启用。缺少精确闹钟权限时，先说明用途，再打开系统设置；用户返回后重新保存或启用，重新核对实际权限。打开设置页面本身不等于已经授权。Android 可以先保存暂停任务，不强制申请这些权限。

任务等待期间不需要“星语庭后台定时会话”常驻卡片，也不依赖用户停留在聊天页面或保持 WebView 执行。到计划时间后由 Android 启动受限时长的执行服务，在原生线程请求 AI，保存结果后直接发送聊天消息通知。通知显示本次实际发言者的头像、姓名及 AI 正文；群聊分别展示各成员的真实发言。点击通知进入对应会话，界面打开时再把原生结果队列导入本地聊天记录，不是在打开界面后才生成回复。

`NativeTaskService` 仅在执行期间使用 `specialUse` 前台服务，频道为 `stellatalk-native-task-execution-v1`，低重要性静音提示“正在生成定时消息 / 完成后将发送聊天消息通知”，完成后撤除；等待期间没有该服务。系统要求执行期间提供工作通知，不能承诺完全隐藏。聊天横幅、声音和锁屏显示仍取决于应用通知频道、系统免打扰和手机设置。

更新迁移会在确认安装包支持独立原生任务且没有正在进行的手动聊天时，停止旧版定时任务留下的常驻服务，然后同步原生任务；即使尚缺精确闹钟权限，也先停止旧卡片。迁移只执行一次，有活跃手动聊天则延后到空闲。设置中保留可选的“聊天后台保活”，供需要维持当前手动流式聊天的用户主动开启；显式手动开启会写迁移标记，此后迁移不再自动停止它。该选项会显示常驻通知，与定时自动来信分开；关闭它不关闭已经注册的系统定时任务。

## 调度、执行与持久化

1.0.11 补充独立系统恢复闹钟：到期广播在启动执行服务前先登记恢复唤醒，认领后按持久化执行起点更新截止。普通进程回收或启动失败不再使周期计划一直停到下次打开应用；结果未知的已认领请求记为失败并续排后续计划，不盲目重发。成功完成、暂停或删除后清理恢复闹钟。

轮流发言遇到明确的临时失败时，只重试当前角色，最多额外两次，复用同一条消息并保持顺序。重试计入群聊调用和输出预算，遵守服务退避要求；长时间限流、凭据或配置错误保留失败。群聊部分角色失败时，已成功的真实回复仍各自发送通知。

通知授权与横幅能力分别检查：`headsUpEnabled` 表示聊天频道达到 HIGH，不能仅因系统允许通知就显示“已就绪”。启用或保存时检测到横幅关闭会引导系统频道设置，返回后重新保存；不修改用户已有频道选择。免打扰和厂商悬浮开关仍由系统控制。

1.0.12 修复（2026-10-24）：错过策略按系统收到闹钟的时刻判断，不再把按时到达后等待其他 AI 请求的排队时间算成迟到。已完成结果的通知与后续闹钟登记分别处理，后续登记失败不再吞掉当前回复。启用通知的任务失败或因错过策略跳过时，也发送状态通知；系统投递失败最多在当前执行服务内额外尝试一次，不重新请求 AI。设置页显示最近唤醒、执行开始、结束、通知提交时间及安全失败原因；普通同步不清除失败原因。通知提交时间只表示系统接受了通知，不能证明横幅实际显示。

运行记录支持单条删除和清空已结束记录，等待中及执行中的记录不能删除。删除保留聊天结果与任务配置，并清理重试引用。设备内部只保留已删除记录的 ID 与执行时点，避免迟到写入、原生结果重放恢复记录或同一计划时点再次请求 AI；不保留已删除记录的内容。上述修改已包含在 1.0.12 APK 中。

1. [`native-tasks.ts`](../src/core/platform/native-tasks.ts) 为启用任务生成快照，包含计划、角色与连接配置、群成员、稳定的目标会话，以及最多 200 条上下文。关闭历史保存时不导出历史上下文。
2. 快照中的连接只有 `apiKeyRef`；不从 JS 导出明文 Key。原生执行器按该引用直接读取 Android Keystore 保护的本机凭据。快照、原生 outbox 和历史属于设备私有业务数据，不属于远程服务。
3. 系统闹钟触发后，由原生服务认领任务、执行 AI 请求、持久化终态结果、推进下次执行时间和发送通知。运行不等待 JS tick、页面计时器或前台页面回调。
4. 原生 outbox 采用“先保留结果，JS 事务提交后再 ACK”的协议。客户端校验字段、最终状态、引用和 JSON 大小；同一结果 ID 与任务计划时点幂等导入，ACK 失败重放不重复写消息。
5. 任务已删除、停用或 `updatedAt` 配置版本不同的迟到结果不会覆盖用户操作。原生同步移除或修改任务时会作废旧 claim，旧 worker 不得重新放入结果或发送通知。
6. 导入结果推进 `nextRunAt`，不改变代表用户配置版本的 `updatedAt`，使多个待导入的每日结果能够按同一配置依次合并。已有会话标题、置顶、背景等属性保留，结果映射到当前目标的规范会话。
7. 全量数据导入或清空前先 `clearNativeTasks()`：同步空任务列表使旧 claim 失效，再清理待导入队列；成功后才能替换业务数据。凭据仍由已有安全清理流程处理。

## 客户端与原生契约

客户端模块：[`src/core/platform/native-tasks.ts`](../src/core/platform/native-tasks.ts)；插件名：`NativeTasks`。

```ts
interface NativeTaskStatus {
  supported: boolean;
  exactAlarmAllowed: boolean;
  notificationAllowed: boolean;
  headsUpEnabled?: boolean; // 新版原生返回；旧插件缺失时不冒报横幅就绪
  running?: boolean;
  pendingTasks?: number;
  lastError?: string;
  lastErrorAt?: number;
  lastAlarmAt?: number;
  lastStartedAt?: number;
  lastCompletedAt?: number;
  lastNotificationAt?: number; // 系统已接受通知，不代表横幅实际显示
}
interface NativeTaskSnapshot {
  schedule: Schedule;
  settings: { historyEnabled: boolean };
  conversation: Conversation;
  messages: Message[];         // 最多 200 条；关闭历史时为空
  personas: Persona[];
  connections: AiConnection[]; // 只有 apiKeyRef，没有明文 Key
  space?: Space;
  members: SpaceMember[];
}
```

| 导出 | 返回与约束 |
| --- | --- |
| `isNativeTaskPlatform(): boolean` | 仅原生 Android 为 true |
| `getNativeTaskStatus(): Promise<NativeTaskStatus>` | 读取实际能力与权限，不申请权限或启动任务 |
| `ensureNativeTaskPermission(isCurrent: () => boolean): Promise<boolean>` | Android 启用前重新检查；缺通知先申请，缺精确闹钟先确认再打开设置，并要求返回后重试；页面失效返回 false；拒绝或失败抛本地提示 |
| `syncNativeTasks(): Promise<boolean>` | Android 先 drain、构建启用任务快照，再等待原生同步；相同快照不重复写桥接，并发变化串行合并；非 Android 返回 false；失败拒绝 Promise |
| `drainNativeTaskResults(): Promise<number>` | 事务导入 outbox 后 ACK，返回本次真实导入数量；有真实业务更新才派发 `stellatalk:changed`；非 Android 返回 0 |
| `clearNativeTasks(): Promise<void>` | 全库替换前停止原生任务、作废旧运行并清除已有 outbox；失败不伪报清理成功 |

| 原生方法 | 返回与用途 |
| --- | --- |
| `getStatus()` | `NativeTaskStatus`，不触发系统权限弹窗 |
| `sync({revision, tasks})` | 持久同步完整任务快照并注册/撤销闹钟；空数组停止所有原生任务 |
| `drainResults()` | `{results: unknown[]}`；读取持久队列，不删除 |
| `ackResults({ids})` | 仅删除指定已提交结果，幂等 |
| `openAlarmSettings()` | `{opened:boolean}`；只打开系统“闹钟和提醒”设置，不伪造授权 |

结果项为 `{id,scheduleId,scheduleUpdatedAt,scheduledFor,nextRunAt?,enabled?,messages,conversation?,run}`。`run` 必须是 `success/failed/skipped` 终态、包含完成时间且 `leaseExpiresAt=0`；消息只接受终态。JS 单个结果最多 102 条消息，整批 JSON 不超过 16 MiB，字段采用现有仓储验证白名单。关闭历史时不持久化聊天消息，但保留运行状态。

## 可选手动聊天保活

原 `BackgroundExecution` 插件与 [`background.ts`](../src/core/platform/background.ts) 保留给用户主动开启的手动聊天保活。它使用低重要性常驻通知、带超时的 `PARTIAL_WAKE_LOCK`、原生 tick 与 JS ACK；原生 90 秒没有收到 ACK、Activity/Bridge 销毁或用户停止时清理服务与资源。它不承担原生定时任务的调度或独立 AI 执行。

`BackgroundExecutionStatus` 保留 `supported/enabled/running/batteryOptimizationsIgnored/notificationAllowed/lastHeartbeatAt/lastStopReason?`。`enabled` 是设备保存的用户意图，`running` 是实际状态，不能互相替代。原生方法仍为 `getStatus/start/stop/acknowledge/openBatterySettings/openAppSettings`，事件为 `tick/stateChanged`；`prepareChatBackground()` 只尝试恢复曾显式授权且未被用户停止的手动保活，不重新发起 AI 请求或申请权限。

| background.ts 导出 | 契约 |
| --- | --- |
| `backgroundRuntime` | Vue 响应式 `BackgroundExecutionStatus` 加 `{busy:boolean,error:string}`，展示真实运行、权限、最近心跳及错误 |
| `refreshBackgroundStatus(): Promise<BackgroundExecutionStatus>` | 读取原生真实状态；不申请权限、不启动服务；非 Android 返回不支持，桥接错误拒绝并保留可重试说明 |
| `enableBackgroundExecution(): Promise<BackgroundExecutionStatus>` | 用户明确开启手动保活；先保存迁移标记，再重新检查/申请通知、启动服务并回读确认运行，失败不伪报开启 |
| `disableBackgroundExecution(): Promise<BackgroundExecutionStatus>` | 停止服务并回读实际状态，清除原生启用意图；不删除聊天或系统定时任务 |
| `retireLegacyTaskKeepalive(isIdle: () => boolean): Promise<void>` | 一次迁移旧闲置常驻卡片；只在空闲、无保活操作冲突且未写迁移标记时停止旧服务并保存标记；不打断活跃聊天，不覆盖新版显式手开选择 |
| `openBackgroundBatterySettings(): Promise<boolean>` | 打开系统电池设置；非 Android 或失败返回 false，打开成功不等于取得优化豁免 |
| `openBackgroundAppSettings(): Promise<boolean>` | 打开应用详情供用户检查系统限制；非 Android 或失败返回 false |
| `prepareChatBackground(): Promise<void>` | 聊天发送/重试/总结前尽力恢复此前已允许且仍有启用意图的手动保活；并发合并，不弹权限、不自动重发、不阻断前台聊天 |
| `installBackgroundExecution(onTick: () => void \| Promise<void>): () => void` | 安装 tick/stateChanged 与前台恢复监听，先 ACK 后回调续当前手动聊天租约；返回函数移除监听并使迟到异步结果失效，不主动停止服务 |

`retireLegacyTaskKeepalive` 的 `isIdle` 由 App 依据活跃手动聊天判断，异步状态读取前后都重新检查；标记是当前设备 `db.settings` 内部状态，不属于业务备份。新版任务权限流程不再调用 `enableBackgroundExecution` 以维持定时扫描。

Android 系统返回手势仍先关闭弹层、逐级返回，消息首页再次返回最小化应用；不主动销毁 Activity，不取消已注册系统任务。Android 不因页面隐藏主动取消回复，旧“切到后台时停止生成”设置仅作用于网页版等非 Android 环境。该改动与原生定时任务是不同的生命周期保证。

## 执行边界与发布

- 需要设备开机、网络可用、Key/模型可用、通知和精确闹钟权限允许。操作系统、Doze 和厂商限制可能延迟或阻止执行，原生实现不是永久运行豁免。
- `BOOT_COMPLETED/TIME_SET/TIMEZONE_CHANGED/MY_PACKAGE_REPLACED` 与精确闹钟授权变化接收器只尝试重注册持久任务，不启动 Activity。重启后能否按时恢复仍需按实际系统、解锁状态、通知权限和厂商策略验证。
- 系统强制停止、设备关机、撤销权限、清除数据或卸载后，不承诺自动恢复或准时发送；不能通过隐藏通知或强拉 Activity 绕过系统限制。强停后应打开应用重新核对任务和权限。
- 请求在系统终止、网络断开或超时后不盲目自动重发，以免可能已计费的调用重复执行。运行失败记录在下次结果同步后供用户检查。
- 本机通知不是 FCM/APNs/厂商远程推送。长期无人值守、设备关机后仍生成消息及跨设备一致性仍需[后端 worker](BACKEND_INTEGRATION.md)与可靠推送。
- 商店发布前需核对精确闹钟、前台服务类型、用途说明、隐私告知与目标渠道要求；调试包编译或模拟测试通过不代表商店审核或真机验收通过。

## 验证

USB 真机诊断、只读采集脚本和逐阶段判断方法见[定时提醒真机排查](ANDROID_TASK_DEBUGGING.md)。先读取原安装包现场，再决定是否更新或修改系统设置。

自动化覆盖快照无 Key、200 条上下文限制、历史开关、群成员、同步失败、权限拒绝、设置往返、页面失效、原生结果事务、ACK 失败重放、旧配置拒绝及清库。仍需在真实设备执行：

1. 更新后确认旧闲置常驻卡片停止；设置未来几分钟任务，返回桌面并锁屏，不重新打开应用，观察是否直接收到头像、姓名、AI 正文通知。
2. 分别测试私聊、群聊、一次性/每日/每周任务；收到通知后再打开，核对内容已生成、运行时刻、记录合并及无重复请求。
3. 拒绝通知、关闭频道、拒绝精确闹钟后不能启用；允许后返回重试能重新检查。暂停任务仍可保存。
4. 在任务执行时编辑/删除/停用或清库，核对旧运行失效；导入备份不得复活此前正在执行的旧结果。
5. 测试 Home、返回手势、Activity 重建、Doze、电池限制、系统强停及重启，并记录设备型号、系统版本、权限及网络条件。不能用 jsdom 代替锁屏实测。
