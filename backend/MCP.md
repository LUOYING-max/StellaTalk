# 伙伴的远程 MCP 连接

后台使用官方 MCP Java SDK 1.1.5，通过 Streamable HTTP 调用用户配置的远程工具。
手机直接使用自己的模型连接进行对话；MCP 调用由后台完成，因此电脑关闭时仍可使用远程工具。

## 部署

正常启动后台时，Flyway 执行 `V6__agent_mcp_servers.sql`。
生产环境始终需要配置有效的 `VAULT_ENCRYPTION_KEY`，后台启动时会校验；请沿用现有密钥。
非生产环境中，无凭据的公网连接可不配置密钥，保存带 Bearer 凭据的连接仍需要该密钥。
密钥是严格 Base64 编码的 32 字节随机数，应沿用现有安全云存储的密钥管理方式。
数据库只保存经过 AES-GCM 加密的凭据，接口返回 `hasToken`，不会返回 token。

默认只接受公网 HTTPS 地址，不接受 URL 用户名、密码、查询参数或 fragment。
需要接入自建内网服务时，由管理员设置 `MCP_ALLOWED_PRIVATE_HOSTS`，用逗号分隔精确主机名；
它不会匹配子域，也不会允许明文 HTTP。仍需由部署网络限制后台可访问的目标，防止 DNS 重绑定等网络层问题。
使用 Docker Compose 时，需在后台服务的 `environment` 中显式传入 `MCP_ALLOWED_PRIVATE_HOSTS`。
MCP 服务使用自己的远程 HTTPS 证书；后台不提供跳过证书检查或启动任意本地进程的选项。
上游 SDK 会在日志中记录服务端指令和原始错误，因此默认关闭 `io.modelcontextprotocol` 的日志；
排查问题时也应保持此设置，应用通过稳定错误码报告失败。

## API

以下路由都在 `/api/v1/me/agent/mcp` 下，并使用现有账号 Bearer 登录态。
调用方无法通过请求参数选择其他用户的连接。所有响应禁止缓存。

| 方法 | 路径 | 行为 |
|---|---|---|
| GET | `/servers` | 返回当前用户的连接，含 `id/name/url/enabled/hasToken/createdAt/updatedAt` |
| PUT | `/servers/{id}` | 保存 `{name,url,enabled,token?}`；省略 token 保留已有凭据，空字符串删除凭据 |
| DELETE | `/servers/{id}` | 删除当前用户的连接 |
| POST | `/servers/{id}/test` | 连接并发现工具；允许测试尚未启用的连接 |
| GET | `/tools` | 发现所有已启用连接的工具；任一已启用服务失败时明确返回错误 |
| POST | `/call` | 调用 `{serverId,toolName,arguments}`，返回 `{content,isError}` |

成功使用现有 `{data: ...}` 响应格式。工具描述包含
`serverId/serverName/name/description/inputSchema/annotations`，其中 annotations 保留
`readOnlyHint/destructiveHint/openWorldHint`。提示属于远程服务提供的元数据，应用应结合用户开启的能力处理。

每个账号最多 12 个连接；每个服务最多 64 个工具，`GET /tools` 聚合返回最多 128 个工具。
聊天端所选服务合计最多 64 个远程工具，且工具描述序列化后不超过 64,000 字符，超过限制时会提示减少服务。
初始化超时 5 秒，单次 RPC 超时 10 秒；原始响应最多 256 KiB，返回工具结果最多 128 KiB。
后台禁止重定向，逐请求核对目标地址，且不会自动重放失败的工具调用。
超时或连接中断后，远程修改可能已经完成，应先核对服务端结果再决定是否重试。
该接入只开放工具，暂未提供 MCP resources/prompts、OAuth 登录或 stdio 管理界面。

## 本地验证

```powershell
mvn -f backend/pom.xml '-Dmaven.repo.local=backend/.m2/repository' test
```

`SdkMcpGatewayTest` 用本机 HTTP 协议夹具验证官方 SDK 的初始化、分页、Bearer 头、工具调用、
结果序列化、错误净化与响应上限，不需要真实账号或外部 MCP 服务。
