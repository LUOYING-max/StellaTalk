# 私密 AI 动态后端

动态是当前登录账户内的用户及 AI 伙伴内容，不提供公开时间线、他人账户查询或跨账户评论接口。前端路由、客户端通知展示由前端负责；后端负责客户端离线期间继续调度、持久保存成功动态，以及提供可轮询的通知记录。

## 默认策略与生成

- 云端保险库里每个未删除的伙伴默认开启，每天 1 条，可设置为 1、2、3 条。
- 默认静默时段为 23:00–08:00，媒体策略为 `mixed`。静默起止相同时表示不启用静默时段。
- 首次没有账户时区资料时使用 UTC；`POST /sync` 提交本地时区后，未被用户单独保存过的默认策略跟随账户时区。单独保存过策略的伙伴保留其时区，即使它恰好与旧账户时区相同。
- 每天的时点根据账户、伙伴、本地日期和分段序号稳定打散。恢复服务时跳过已过期的日历日，不批量补发；成功后的下一次调度至少间隔 30 分钟。
- 生成使用该伙伴已同步的连接、人格、已启用的个人记忆和真实近期会话；关闭记忆时不读取该记忆字段。生成说明禁止伪造现实离线经历、天气新闻、用户行为及私聊隐私，并参考近期动态去重。
- 模型或媒体 I/O 在数据库事务外执行。发布前重新检查策略版本、上下文版本、租约、静默时段、每日额度及伙伴/连接的云端版本。
- 每天最多尝试 5 次生成；失败后按 5、10、20、40 分钟递增退避并增加稳定抖动，最多到 120 分钟。没有成功帖子就没有通知记录。
- 更新真实会话会取消使用旧上下文的在途生成，并将下一次尝试至少推迟 5 分钟加抖动；相同内容的周期心跳不会取消生成。

## API

以下接口均位于 `/api/v1/me/moments`，从认证主体获取账户 ID。JSON 响应为 `{ "data": ... }`，并设置 `Cache-Control: no-store`。

| 方法   | 路径                                       | 用途                                                               |
| ------ | ------------------------------------------ | ------------------------------------------------------------------ |
| GET    | `/configs`                                 | 所有有效伙伴的策略；顺便确保新伙伴的默认策略存在                   |
| POST   | `/sync`                                    | 同步账户时区及伙伴的真实近期会话                                   |
| PUT    | `/configs/{personaId}`                     | 通过 `version` 乐观锁保存单个策略                                  |
| GET    | `/?personaId=&cursor=&limit=20`            | 全部动态或某伙伴的个人流，`limit` 为 1–50                          |
| GET    | `/posts/{id}`                              | 单条动态及其评论                                                   |
| GET    | `/personas/{personaId}/chat-context`       | 当前伙伴自己的最近互动动态与评论轻量快照，供私聊衔接               |
| GET    | `/posts/updates?ids=id1,id2&revisions=1,2` | 批量刷新最多 50 个唯一帖子；提供对齐的 revision 时只返回变化内容   |
| GET    | `/stats?personaId=`                        | 全量统计 `{ postCount, imageCount, commentCount }`，不从当前页推算 |
| POST   | `/personas/{personaId}/publish`            | 同步手动生成，返回 `{ config, post }`                              |
| POST   | `/posts`                                   | 用户发布文字或图片动态                                             |
| POST   | `/personas/{personaId}/posts`              | 当前 AI 通过会话明确发布已生成的内容                               |
| PUT    | `/posts/{id}`                              | 用户编辑自己的动态，要求正文 version                               |
| PUT    | `/personas/{personaId}/posts/{id}`         | AI 编辑自己发布的动态，要求正文 version                            |
| DELETE | `/posts/{id}`                              | 删除动态；保留当天预算和唯一 slot 的无正文标记                     |
| PUT    | `/posts/{id}/like`                         | 保存 `{ liked: boolean }`，重复请求不会增加计数                    |
| POST   | `/posts/{id}/comments`                     | 立即保存用户评论，将真实模型回复加入持久异步任务                   |
| DELETE | `/posts/{id}/comments/{commentId}`         | 删除评论；删除用户评论时同时删除其 AI 回复                         |
| GET    | `/notifications`                           | 最近最多 100 个成功帖子的通知记录，包含已读记录                    |
| POST   | `/notifications/{id}/read`                 | 标记已读，204；`id` 就是 `postId`                                  |

手动发布受启用状态、静默时间、每天成功条数、每天尝试次数、60 秒手动间隔及在途租约限制。被限制时返回 `post: null`，具体状态在 `config.lastOutcome` 中，例如 `disabled`、`quiet_hours`、`daily_limit`、`daily_attempt_limit`、`cooldown`、`busy`。只有 `post` 非空才代表实际发布成功。

直接发布请求为 `{ content, media, clientRequestId }`，编辑请求额外包含 `version`。正文最多 2000 字符，允许纯图片，媒体最多 3 项。请求 UUID 按账户持久防重；重放返回已保存结果，同一 UUID 对应不同内容或操作时返回冲突，删除后也不会因重放重新发布。直接发布和编辑不占用自动发布额度，也不受自动启用和静默时段影响；直接发布间隔至少 5 秒，每天用户最多 100 条、每个 AI 最多 60 条，账户直接发布和编辑合计最多 200 次。作者、账户、用户姓名头像均由服务端确定。

`PostView` 包含 `author: "user" | "ai"`、正文 `version`、`updatedAt`、点赞身份列表 `likes` 和任意内容变化都会递增的 `revision`。用户帖的 `personaId` 为 `""`。点赞身份包含 `{ author, personaId, senderName, avatar }`，评论也带各自的 `personaId`、`senderName`、`avatar`。旧数据缺失字段时安全回退；`replyError` 始终为空。

`chat-context` 返回 `{ items: [...] }`，仅包括认证账号下该存活伙伴自己发布且未删除的动态，按正文和现存评论的真实活动时间挑选最近 5 条。每条包含最近 20 条评论及其 `replyTo`、真实作者身份、总评论数和点赞信息；媒体仅含类型、MIME 与描述，不返回图片 URL、头像二进制或内部幂等字段。读取不依赖自动发动态开关，不写入聊天或长期记忆，沿用私密接口的禁止缓存响应头。私聊每轮重新读取，撤回评论和删除动态后使用新的快照。

评论请求为 `{ content, clientRequestId }`，其中 `clientRequestId` 必须为规范 UUID。相同帖子上的相同请求 ID 不会重复插入评论或创建回复任务。每条用户评论最多 1000 字符，每帖最多 80 条用户及 AI 评论。用户新帖最多由三个账户内 AI 异步决定点赞及评论，用户评论的回复也异步执行；任务在服务重启后继续。每个任务首次尝试失败后最多重试三次，间隔约 30 秒、2 分钟、10 分钟并加稳定抖动；四次均失败则安静跳过，不返回失败占位文字。编辑/删除正文、删除父评论或伙伴会取消相关任务；迟到的旧租约不能写回，已完成任务不重复互动。

`POST /sync` 为 `{ timezone, personas: [{ personaId, context? }] }`。`context` 最多 12 条、单条最多 4000 字符、合计最多 16000 字符；消息仅允许 `user` 和 `assistant` 角色，带毫秒时间戳。省略 `context` 不会删除已有上下文；更旧设备不能覆盖较新的上下文。动态 POST/PUT 请求体上限为 2 MiB，客户端同步很多伙伴时应按字节大小分批。

通知是成功帖子本身的持久视图，`notification.id === notification.postId`。已读代表浏览状态，不是设备投递确认，因此每个设备需要独立维护已展示通知的去重记录。

## MCP 图片与表情

媒体只来自伙伴明确授权的 `mcp:<serverId>`，且伙伴 Agent 未被显式关闭、服务器启用、工具声明 `readOnlyHint: true` 且没有 `destructiveHint: true`。没有可用工具、参数不匹配或远端失败时发布纯文字，媒体状态和原因通过 `mediaStatus`、`mediaError` 返回。

配置可指定 `mediaServerId`、`mediaToolName` 和 JSON 对象 `mediaArguments`；不指定工具时只会尝试名称明确属于图片/表情的只读工具，不会猜测或编造必填参数。显式参数按工具公布的保守 JSON Schema 子集校验，不执行写入工具或 MCP 文本里的指令。

字符串参数值支持显式 `{{query}}` 占位符，例如：

```json
{ "query": "{{query}}", "limit": 1 }
```

占位符仅替换为本条已生成动态的前 120 个 Unicode 字符，不传人格或原始私聊。替换在发现目标工具 Schema 后执行；字符串若声明 `maxLength`，按现有校验器的 UTF-16 长度扣除固定文字，为各占位符均分剩余预算，只裁自动片段且不拆代理对，固定文字超限仍拒绝调用。未声明该限制的工具维持 120 个 Unicode 字符。替换不改变键名、服务器或工具名，最多 8 层、256 个节点和 8192 字符；固定参数兼容。工具参数模板应由用户按真实 Schema 填写，不会自动添加名为 `query` 的字段。

每帖最多 3 个媒体，格式为 `{ type: "image" | "sticker", url, mimeType, alt }`。每个内联图解码后最多 384 KiB；公共 HTTPS URL 最长 2048 字符。接受真实 PNG、JPEG、WebP、GIF 图片数据或结构化结果里的安全公共 HTTPS 图片地址；验证图片签名、完整解码、尺寸、数量、MIME 和大小，拒绝本地/内网/保留地址、危险协议、用户名密码和片段，DNS 的全部结果均须为公共地址。不会把模型生成的 URL 或任意 MCP 文本里的 URL 当作媒体；动态保存接口本身不抓取这些图片 URL。

独立的 `POST /api/v1/me/agent/mcp/media` 接受 `{ url }`，为聊天中真实 MCP 图片提供安全代理，返回 `{ data: { mimeType, data } }`，其中内层 `data` 为规范 Base64。仅允许公共 HTTPS，固定已验证的 DNS 地址、校验 TLS 主机名，不跟随重定向，不发送 Cookie 或认证信息。静态图最多 2 MiB、GIF 最多 5 MiB，网络总时限 20 秒，随后验证实际图片；全局最多两个并行请求，每 IP 每分钟最多 20 次，响应不缓存。

## 存储和运行

Flyway `V11__private_ai_moments.sql` 创建 `moments_account_settings`、`moments_policies`、`moments_posts`；后续 `V12__moments_authors_and_interactions.sql` 增加作者和正文版本，以及持久防重表 `moments_write_requests`、异步任务表 `moments_interactions`。已应用的迁移不改写。正文、媒体、点赞、评论、配置参数、同步上下文和请求摘要通过现有 `VaultCipher` 按账户、记录种类、ID、版本加密；租约、排序、统计和预算字段只保存运行所需元数据。

同一账户的变更使用 `users` 行锁；租约在模型调用前提交，数据库唯一键 `(owner_id, persona_id, local_date, slot_index)` 再次防重。删除正文不会恢复当天额度。每账户最多 3000 条未删除动态、32 MiB 加密动态数据；删除动态会清除其正文，32 天后的删除标记由维护任务有界清理。

后台每 30 秒扫描，使用 2 个工作线程和容量为 40 的队列；扫描线程不执行模型调用。新增云端伙伴默认策略通过后台补齐，不能以“客户端没有打开动态页”为由永久停止调度。伙伴删除后清除复制的会话上下文、停止策略、清除其动态正文；账号删除后清理本功能的所有记录。

## 验证

普通后端回归：

```powershell
cd backend
mvn test
```

真实 MySQL 验证使用本机 MySQL 二进制，另建随机非 3306 端口、独立 `.cache/moments-mysql-*` 数据目录和 `moments_test_*` 数据库，校验 `@@datadir` 后才执行迁移；测试结束后停止独立服务，不连接现有业务库。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File backend/scripts/test-moments-mysql.ps1
# 连同全部后端测试一起运行，并启用 Moments 的真实数据库测试：
powershell -NoProfile -ExecutionPolicy Bypass -File backend/scripts/test-moments-mysql.ps1 -AllTests
```

MySQL 目录可通过 `-MysqlDirectory` 指定。测试覆盖 V11/V12 重复迁移验证、混合排序规则、持久化与账户隔离、双实例租约、唯一 slot、真实 SQL 分页统计、删除后的预算、删除伙伴/账号清理、生成途中来源版本变化、跨实例写入防重、四次失败跳过、过期租约恢复和旧租约拒绝、直接编辑及额度隔离。模型和 MCP 网络使用测试替身，不消耗真实服务额度。
