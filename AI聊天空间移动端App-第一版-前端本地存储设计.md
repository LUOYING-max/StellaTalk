# 星语庭：AI 聊天空间 Vue 3 前端项目技术方案

## 1. 项目定位与范围

第一版采用 Vue 3 + TypeScript + Vite 构建纯前端 Web 应用，以 IndexedDB 保存本地业务数据。用户通过浏览器配置自己的 AI 服务、创建角色、进行私聊和多角色群聊，并设置页面内定时任务。不建设账号系统、业务后端、云端同步或多人共享空间。

面向桌面和移动端浏览器，桌面采用侧栏，移动端采用底部导航。数据按浏览器和站点来源隔离，换设备、换浏览器或更换部署域名不会自动迁移。

第一版包含：

| 模块 | 功能 |
|---|---|
| AI 连接 | 多服务商配置、Base URL、模型、用户自带 Key、测试连接 |
| 角色 | 名称、头像、系统提示词、模型引用、温度与输出上限 |
| 私聊 | 流式回复、停止、重试、上下文裁剪、会话历史 |
| 群聊空间 | 多角色成员、发言顺序、主持人、轮次上限 |
| 定时任务 | 一次性、每天、每周、页面内调度和前台补偿 |
| 本地数据 | 会话、消息、任务、设置、脱敏导出和删除 |
| 诊断 | 请求耗时、错误分类、任务运行记录和用量摘要 |

不承诺关闭网页后的执行、跨设备同步、远程推送、关机期间自动补执行，也不包含知识库、网页抓取和模型训练。

## 2. 核心使用流程

1. 添加一个支持浏览器直连的 AI 连接并测试。
2. 创建“产品经理”“批判性顾问”“温柔教练”等角色。
3. 选择角色私聊，接收流式回答，停止或重试失败请求。
4. 创建“创业评审会”，让多个角色依次发言并由主持人总结。
5. 创建每天 08:00 的“晨间计划”；页面运行且凭据可用时执行，错过时按用户设置跳过或补执行最近一次。

## 3. 技术选型

| 层级 | 方案 | 职责 |
|---|---|---|
| 框架 | Vue 3、Composition API、script setup | 页面与组件 |
| 语言与构建 | TypeScript 严格模式、Vite | 类型检查、开发和构建 |
| 状态 | Pinia | 页面状态、运行状态与交互 |
| 路由 | Vue Router 4 | 按需加载页面，默认 Hash 路由 |
| UI | Element Plus、CSS 变量 | 响应式布局、主题与表单 |
| 数据库 | Dexie + IndexedDB | 本地索引、事务和版本迁移 |
| 网络 | fetch、ReadableStream、AbortController | HTTP、流式输出、取消和超时 |
| 凭据 | 内存；可选 Web Crypto 加密保存 | Key 生命周期和解锁 |
| 调度 | 页面定时器、可见性事件、到期扫描 | 页面内任务与补偿 |
| 通知 | 页面内提示；可选 Notification API | 执行结果提示 |
| 测试 | Vitest、Vue Test Utils、Playwright | 单元、组件和端到端验证 |
| 质量 | ESLint、Prettier、vue-tsc | 规范与静态检查 |
| 部署 | HTTPS 静态站点 | 托管 Vite 的 dist 构建产物 |

Pinia 不作为数据库，不持久化敏感凭据。可选 PWA 只缓存应用外壳，不缓存 AI 请求和敏感响应，不作为可靠后台调度方案。

## 4. 项目结构与分层

```text
src/
  app/                    # 启动、路由、主题
  components/             # 通用 Vue 组件
  core/
    error/                # 错误码和用户文案
    network/              # fetch、SSE、取消、超时
    security/             # 凭据、加解密、脱敏
    scheduler/            # 页面调度、补偿、通知
  data/
    db/                   # Dexie 表、索引、迁移
    models/               # TypeScript 领域类型与 DTO
    repositories/         # 连接、角色、会话、任务仓储
    providers/            # AI 服务商适配器
  stores/                 # Pinia Store
  composables/            # useChat、useScheduler 等
  views/
    home/
    connections/
    personas/
    chat/
    spaces/
    schedules/
    settings/
  App.vue
  main.ts
public/
tests/
index.html
vite.config.ts
```

调用链路：Vue 组件 → Store / Composable → Repository / ChatOrchestrator → ProviderAdapter → fetch → AI 服务商。数据库操作通过 Repository，组件不直接拼接模型请求。ChatOrchestrator 统一负责上下文、群聊编排、取消、用量和错误映射。

## 5. AI 连接与浏览器直连

连接配置包含 id、providerType、displayName、baseUrl、apiKeyRef、defaultModel、enabled、requestTimeoutMs、maxRetries 和创建/更新时间。模型列表接口可用时提供选择，否则允许手动输入。

统一适配器接口如下，相关 DTO 在 data/models 中定义：

```typescript
interface AiProvider {
  readonly type: string
  testConnection(
    connection: AiConnection,
    signal?: AbortSignal,
  ): Promise<ProviderHealth>
  streamChat(
    connection: AiConnection,
    request: ChatRequest,
    signal: AbortSignal,
  ): AsyncIterable<CompletionChunk>
  estimateUsage(result: CompletionResult): Promise<TokenUsage | null>
}
```

ChatRequest 包含模型、消息、系统提示词、温度和输出上限。适配器通过 CredentialProvider 临时读取 Key。OpenAI 兼容协议、Anthropic 和 Gemini 各自转换消息格式；不支持的参数省略，不支持流式时降级为普通响应。

浏览器直连必须满足以下条件：

- 服务端允许本站 Origin、请求方法及 Authorization 等请求头。前端无法绕过 CORS，no-cors 无法读取聊天响应。
- 优先实现允许浏览器调用的 OpenAI 兼容服务；原生协议适配器按真实服务的 CORS、认证策略和浏览器支持情况开放。
- 不支持直连的服务显示原因并建议使用支持 CORS 的服务地址；生产代理属于后续后端方案。Vite 开发代理不能解决生产静态站点跨域。
- Base URL 默认要求 HTTPS；仅开发环境允许显式启用本地 HTTP。发送前向用户展示目标服务地址。
- 测试连接区分认证失败、额度问题和网络不可达；fetch 的通用网络错误不能直接断言为 CORS。
- VITE_* 环境变量、源码和构建产物均不内置私密 Key。

SSE 解析使用 TextDecoder 增量解码，处理跨网络分片的事件、不同换行、结束标记和半截 JSON。区分首包超时、流空闲超时和整体截止时间；AbortController 负责取消底层请求。

## 6. 凭据与隐私

浏览器没有与操作系统 Keychain/Keystore 等价的前端安全存储。

- 默认 Key 只存内存，刷新或关闭页面后重新输入，不写入 localStorage、sessionStorage 或普通业务表。
- 用户主动开启加密保存时，使用 Web Crypto 的 PBKDF2 配合随机盐从口令派生密钥，再以 AES-GCM 加密；每次加密使用唯一随机 IV，持久化密文、盐、IV、KDF 参数和算法版本。
- 口令和解密密钥不落盘；重新进入需解锁，忘记口令只能重设凭据。
- 本地加密降低离线泄露风险，无法防止运行中的 XSS 或恶意扩展读取已解锁 Key。部署 CSP、限制第三方脚本，Markdown 渲染禁用不可信 HTML，外链限制协议。
- 连接只保存 apiKeyRef，日志、错误、导出和持久化 Store 不含 Key；不要把 Key 放在 URL 中。
- 更新凭据替换旧值，删除连接同步清理对应凭据。提供锁定及删除全部本地数据功能。
- 调用前说明消息将发送给用户选择的第三方服务，不上传消息、提示词或凭据到分析系统。

会话默认本地保存，可关闭历史记录或主动删除。导出不含凭据；导入须校验版本、字段、大小和引用关系。隐私模式、配额不足或用户清理站点数据可能导致丢失，提供导出提示；可按浏览器能力申请持久存储，但不保证永久保留。

## 7. IndexedDB 数据设计

使用 Dexie 对象仓库，不使用 SQL。id 为 UUID，时间为 UTC 毫秒，界面按用户时区显示；布尔字段用 boolean。

| 对象仓库 | 主要字段 | 主键与索引 |
|---|---|---|
| ai_connections | providerType、displayName、baseUrl、apiKeyRef、defaultModel、enabled、requestTimeoutMs、maxRetries、createdAt、updatedAt | id |
| credentials | ciphertext、salt、iv、kdfParams、algorithmVersion | id，对应 apiKeyRef |
| personas | name、avatar、systemPrompt、connectionId、model、temperature、maxOutputTokens、memoryEnabled、createdAt、updatedAt | id、connectionId |
| conversations | kind、title、personaId、spaceId、summary、lastMessageAt、createdAt | id、lastMessageAt |
| spaces | name、description、groupPrompt、turnPolicy、maxRounds、createdAt、updatedAt | id |
| space_members | spaceId、personaId、sortOrder、isModerator | [spaceId+personaId]、spaceId |
| messages | conversationId、senderType、senderPersonaId、content、status、providerType、model、promptTokens、completionTokens、createdAt、completedAt、errorCode | id、[conversationId+createdAt] |
| schedules | name、enabled、scheduleType、localTime、weekdays、nextRunAt、timezone、targetType、targetId、prompt、notificationEnabled、missedPolicy、createdAt、updatedAt | id、nextRunAt |
| schedule_runs | scheduleId、scheduledFor、startedAt、finishedAt、status、conversationId、errorCode、errorMessage、leaseExpiresAt | id、唯一 [scheduleId+scheduledFor] |
| settings | value | key |

conversations.kind 为 private、group 或 task_run；messages.status 为 sending、streaming、sent、failed 或 cancelled；schedule_runs.status 为 pending、running、success、failed 或 skipped。一次性任务以 nextRunAt 为准，周期任务使用 localTime、weekdays 和 IANA timezone 计算。

通过 db.version(n).stores(...) 和 upgrade(...) 执行版本迁移。IndexedDB 不提供外键级联，删除会话时用跨仓库事务删除消息并清理运行记录引用。删除角色或连接前检查引用并要求先替换或解除关联。消息按复合索引分页，不全量载入。

## 8. 私聊流程

1. 选择角色并检查连接、模型和凭据。
2. 持久化用户消息，创建 streaming 状态的 AI 消息。
3. 按模型预算构建上下文，优先保留系统提示词和最近用户消息，按完整消息裁剪。
4. 流式内容先更新界面，节流写入 IndexedDB，结束或停止时立即落盘，避免每个字符一次事务。
5. 成功标记 sent 并保存用量；失败保留部分文本并标记 failed，主动停止标记 cancelled。
6. 支持复制、编辑后重新发送和重试；重试建立新的生成记录，避免混入上次残留文本。

会话摘要由用户主动生成，不自动后台调用。关闭历史记录时消息仅保留在内存，请求结束后仍不落库。页面刷新、关闭或崩溃导致的中断在下次启动恢复为失败，不自动重发可能已计费请求。

## 9. 群聊编排

支持轮流发言、主持人模式和用户点名。第一版串行调用，每次发送前显示参与角色及预计调用次数。

- 轮流发言：每轮成员按 sortOrder 各发言一次，最多 maxRounds 轮。
- 主持人模式：主持人选择下一位，输出须校验为有效成员；达到总调用上限或结束条件后总结。无效输出采用固定顺序回退。
- 用户点名：用户选择下一位角色，一次只调用该角色。

每次调用组合角色提示词、群规则、问题和已有发言，并明确标记来源。维护单独的总调用、输出 token 和轮次预算，总结也计入预算；缺少价格信息时不承诺精确费用。单成员失败记录后可继续，主持人失败提供手动结束或重试。

界面展示成员、轮次、当前角色、消息状态，以及跳过当前角色、停止、重新运行和复制总结操作。跳过会取消当前请求并保留已收到文本。

## 10. 页面内定时任务

保存任务时计算 nextRunAt，页面定时器只触发扫描，实际是否到期以当前时间为准。修改、禁用或删除后重新调度。

执行过程：检查网络、连接与已解锁凭据 → 用事务认领计划时点 → 创建运行记录 → 调用 ChatOrchestrator → 保存 task_run 会话 → 提示结果 → 推进下一次时间。缺少凭据时记录原因，等待解锁后由用户重试。

页面关闭、浏览器退出、设备休眠或后台标签页节流时不能保证执行。Service Worker、PWA 和周期同步不能提供可靠的模型任务后台唤醒，不作为本版承诺。

启动、visibilitychange 恢复可见、online 和打开任务列表时扫描到期任务。默认跳过已错过的周期，可选仅补最近一次，不积压历史调用。周期按 IANA 时区的日历规则推进；夏令时不存在时间顺延，重复时间只执行一次，并测试对应边界。

多标签页优先使用 Web Locks 协调；以 IndexedDB 唯一计划时点和带过期时间的运行租约保证本地认领一致性，通过 BroadcastChannel 通知其他页面刷新。过期 running 记录标记失败，不自动重复外部请求；手动重试创建新的尝试记录并关联原运行记录，避免违反计划时点唯一约束。不能承诺第三方计费严格恰好一次。

通知以页面内提示为基础，用户操作后再申请浏览器权限。不支持 Notification API 或拒绝授权时保持页面内提示；移动浏览器能力需实测，不把通知作为执行成功的必要条件。

## 11. 页面与路由

| 路由 | 页面 |
|---|---|
| /chats | 最近会话、新建私聊 |
| /chats/:id | 私聊或群聊消息、停止和重试 |
| /spaces | 空间列表 |
| /spaces/:id/edit | 成员、排序、规则、轮次和主持人 |
| /tasks | 定时任务与运行状态 |
| /tasks/:id/edit | 周期、时区、目标、提示词和补偿策略 |
| /settings/connections | 连接管理、Key 输入、模型和测试 |
| /settings/personas | 角色与提示词管理 |
| /settings/data | 导出、导入、删除、凭据锁定 |

首次进入引导添加连接和角色。无配置、离线、凭据锁定、通知不可用、数据库异常均提供对应操作。桌面侧栏和移动底部导航共用聊天、空间、任务、设置四个入口，表单和消息列表适配窄屏及键盘操作。

## 12. 状态与并发

- useConnectionStore：连接 CRUD、测试状态、凭据是否可用，不保存 Key 本身。
- usePersonaStore：角色配置和校验。
- useChatStore / useChat：消息分页、发送、流式缓冲、AbortController。
- useGroupRunStore：轮次、当前角色、累计用量和停止原因。
- useScheduleStore：任务 CRUD、下次时间和运行记录。

同一会话只允许一个生成任务。跨标签页写入通过事务和认领协调，流式写入按消息 ID 和运行 ID 更新，避免旧请求覆盖新结果。页面隐藏时按设置继续或取消；恢复时检查状态，不能假设服务支持断点续传。

## 13. 错误与诊断

统一错误包含 code、safeMessage、retryable、providerRequestId 和脱敏诊断 ID。

| 类别 | 处理 |
|---|---|
| 配置缺失或凭据锁定 | 引导编辑、输入或解锁 |
| 401/403 | 检查 Key 与服务权限，不自动重试 |
| 429/额度不足 | 区分限流与余额问题，按 Retry-After 提示 |
| 网络、跨域或超时 | 显示安全提示，提供连接检查和重试 |
| 上下文过长或拒答 | 裁剪上下文、调整输入 |
| 存储配额或迁移失败 | 停止静默写入，提供导出、恢复或重置入口 |
| 页面未运行、通知拒绝 | 显示任务限制和补偿入口 |

流中断保留部分文本；只有适配器支持时提供继续生成，否则重新生成。自动重试仅用于确认安全的请求阶段；开始输出后或是否计费不明确时由用户决定，不盲目重发。日志记录状态、耗时和用量，不默认记录消息正文或提示词。

## 14. 测试与验收

单元测试覆盖上下文裁剪、提示词合并、群聊轮次和预算、SSE 跨分片解码、协议转换、取消与错误映射、时区和夏令时、凭据加解密及脱敏。数据库测试覆盖版本升级、事务、分页、多标签页认领和清理引用。

Vue 组件测试覆盖连接表单、角色编辑、流式气泡、停止、空状态和任务权限提示。Playwright 覆盖连接 → 角色 → 私聊 → 群聊 → 任务 → 导出删除的主要流程，并验证刷新中断、断网、锁定凭据和多标签页。

服务商契约测试使用模拟普通响应、SSE、429、半截 JSON 和拒答数据，不使用真实 Key；发布前使用用户提供的测试凭据做最小额度直连验证。验证 Chrome、Edge、Firefox、Safari 及移动浏览器的 IndexedDB、Web Crypto 和通知差异。

验收标准：

- 至少保存两个连接，Key 不以明文出现在持久存储、日志或构建产物中。
- 至少创建三个角色，私聊支持流式、停止、重试和刷新后历史恢复。
- 群聊至少三个角色顺序发言，达到轮次或调用预算后停止。
- 一次性、每天、每周任务在页面运行且凭据可用时执行，错过后的行为符合补偿策略。
- 加密凭据重新打开后必须解锁，删除全部数据同步清除内存及本地密文。
- 通过类型检查、静态检查、单元与组件测试、关键浏览器端到端验证。
- 构建产物无私密 Key，CORS、CSP、Markdown 安全和本地数据删除经过验证。

## 15. MVP 里程碑

| 阶段 | 预计时间 | 交付内容 |
|---|---|---|
| M0 项目骨架 | 1 周 | Vue 3、Vite、TypeScript、路由、Pinia、Dexie、CI |
| M1 连接与角色 | 1 周 | 内存凭据、可选加密保存、连接测试、角色 CRUD |
| M2 私聊 | 1.5 周 | 可直连适配器、流式、取消、重试、上下文和历史 |
| M3 群聊空间 | 1.5 周 | 成员与规则、轮流发言、主持人、预算和恢复 |
| M4 定时任务 | 1 周 | 页面调度、时区、多标签页、补偿与通知 |
| M5 质量与上线 | 1 周 | 浏览器验证、导出删除、安全检查、HTTPS 静态部署 |

工期为实施估算，服务商浏览器兼容性在 M1 验证，不把生产代理作为纯前端项目的隐含依赖。

## 16. 主要风险

| 风险 | 应对 |
|---|---|
| CORS 导致服务不可用 | 优先支持可直连服务，测试连接，明确兼容列表 |
| XSS 或运行时 Key 泄露 | 默认内存、可选加密、CSP、安全 Markdown、依赖审查 |
| 关闭页面后任务不执行 | 明确页面内调度，恢复扫描，后续服务端调度 |
| 多角色费用增长 | 串行调用、总调用和 token 上限、发送前提示 |
| 本地数据清理或迁移失败 | 导出、版本化迁移、事务和恢复入口 |
| 页面中断导致重复计费 | 本地唯一认领、中断标记失败、手动重试 |
| 协议与浏览器能力差异 | 适配器隔离、契约测试、能力检测和降级 |

## 17. 工程命令与部署

实施时提供以下 npm 脚本：

```bash
npm install
npm run dev        # Vite 开发
npm run typecheck  # vue-tsc --noEmit
npm run lint       # ESLint
npm run test       # Vitest
npm run test:e2e   # Playwright
npm run build      # 类型检查并生成 dist/
npm run preview    # 本地预览构建产物
```

交付前端源码、依赖锁文件、非敏感环境变量示例、迁移、测试及部署说明。Hash 路由可直接部署静态托管；使用 History 路由时配置应用路径回退 index.html。生产必须 HTTPS，localhost 可用于开发期安全上下文 API。

## 18. 后续后端接口预留

保留 SyncRepository、RemoteScheduler、CredentialProvider 和 ConversationStore 抽象。第一版仅实现需要的本地能力，不引入登录或远程服务。未来可增加账号、加密凭据托管、请求代理、可靠任务执行及多设备同步，届时重新设计认证、费用控制和数据冲突策略。

本文交付范围为技术方案改造；实际 Vue 3 工程按上述里程碑实施。
