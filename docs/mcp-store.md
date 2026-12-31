# MCP 商店与导入

商店提供远程服务预设，用户可直接加入免 Token 服务，或先填写需要的服务商凭据再保存。服务保存到当前账号，伙伴在能力设置中选择允许使用的服务。服务发现和调用仍由现有后台完成，手机不需要安装 Node.js、Python 或保持电脑开机。

已有伙伴在能力设置中勾选或取消 MCP 服务后，会立即保存该伙伴的 MCP 选择，无需再点击「保存伙伴」。页面显示保存中、已保存或失败状态；失败时恢复上次保存的选择并提供重试。此操作只更新 MCP 选择，名字、性格、记忆及其他表单草稿仍按「保存伙伴」提交。新建伙伴的 MCP 选择先保留为草稿，首次保存伙伴时一并创建；前往 MCP 商店后返回也会恢复编辑草稿。

目录定义在 [mcp-catalog.ts](../src/core/agent/mcp-catalog.ts)，导入解析在 [mcp-import.ts](../src/core/agent/mcp-import.ts)。后端继续使用 [已有 MCP 接口](../backend/MCP.md)，没有更改鉴权、工具执行确认或凭据加密方式。

## 目录与来源

核查日期：原有服务为 2026-11-12，Commonkite 图片搜索为 2026-11-13。以下地址均来自服务提供方的官方文档或官方仓库，不把本地 stdio 命令转换成远程地址。

| 服务            | 远程地址                              | 凭据                                             | 官方来源                                                                |
| --------------- | ------------------------------------- | ------------------------------------------------ | ----------------------------------------------------------------------- |
| Commonkite      | `https://commonkite.cybermaxtools.com/mcp` | 无需 Key，每 IP 每分钟最多 20 次                | [服务方说明](https://commonkite.cybermaxtools.com/llms.txt)、[OpenAPI](https://commonkite.cybermaxtools.com/openapi.json) |
| Exa             | `https://mcp.exa.ai/mcp`              | 搜索和网页读取可免 Token 限流使用                | [Exa MCP](https://docs.exa.ai/reference/exa-mcp)                        |
| Jina AI         | `https://mcp.jina.ai/v1`              | 网页/PDF 阅读可免 Key 限流使用；部分工具需要 Key | [Jina 官方 MCP 仓库](https://github.com/jina-ai/MCP)                    |
| Tavily          | `https://mcp.tavily.com/mcp/`         | Tavily API Key，使用 `Authorization: Bearer`     | [Tavily 官方 MCP 仓库](https://github.com/tavily-ai/tavily-mcp)         |
| DeepWiki        | `https://mcp.deepwiki.com/mcp`        | 无需 Token，面向公开仓库                         | [DeepWiki MCP 文档](https://docs.devin.ai/work-with-devin/deepwiki-mcp) |
| Microsoft Learn | `https://learn.microsoft.com/api/mcp` | 无需 Token                                       | [Microsoft 官方 MCP 仓库](https://github.com/MicrosoftDocs/mcp)         |
| Context7        | `https://mcp.context7.com/mcp`        | 基础额度免 Token；Bearer API Key 可提高额度      | [Context7 官方仓库](https://github.com/upstash/context7)                |
| GitMCP          | `https://gitmcp.io/docs`              | 无需 Token，通用公开项目文档入口                 | [GitMCP 官方仓库](https://github.com/idosal/git-mcp)                    |
| Apify           | `https://mcp.apify.com`               | Apify API token，支持 `Authorization: Bearer`    | [Apify MCP 文档](https://docs.apify.com/platform/integrations/mcp)      |

Jina 官方 README 明确将 Bearer 凭据标为可选，并列出 `read_url` 的网页/PDF 阅读能力。Tavily 官方同时提供查询参数和 Bearer 两种认证方式；本应用使用 Bearer，不把 Key 拼进 URL。Apify 官方支持 OAuth 和直接 Bearer，本应用使用后者。

Todoist 的官方远程使用说明采用 OAuth 登录，当前没有将它作为可直接填普通 API Key 的预设。地图服务如需要 URL 查询参数中的 Key，也没有冒充当前后端已支持的预设。OAuth、经典 SSE、任意请求头和本地进程需要独立实现，当前不会自动安装或运行。

## 本次只读连接检查

下表记录原有八个服务的检查，只发送 MCP `initialize`、`notifications/initialized` 和 `tools/list`，未执行 `tools/call`。Commonkite 的公开只读搜索及图片下载检查见下一节；均未使用用户凭据或付费工具。协议版本为 `2025-03-26`。

| 服务            | 实测结果                                                         | 发现的工具                                                                      |
| --------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Exa             | 初始化与发现均 HTTP 200                                          | `web_search_exa`、`web_fetch_exa`                                               |
| DeepWiki        | 初始化与发现均 HTTP 200                                          | `ask_wiki_question`、`read_wiki_contents`、`read_wiki_structure`                |
| Microsoft Learn | 初始化与发现均 HTTP 200                                          | `microsoft_docs_search`、`microsoft_code_sample_search`、`microsoft_docs_fetch` |
| Context7        | 初始化与发现均 HTTP 200                                          | `resolve-library-id`、`query-docs`                                              |
| GitMCP          | 初始化与发现均 HTTP 200                                          | 5 个工具，包括通用文档、代码搜索和 URL 内容读取                                 |
| Tavily          | 未提供凭据时初始化 HTTP 401                                      | 未发现工具；这是需 Key 服务的无凭据响应，不代表已验证有效 Key                   |
| Apify           | 未提供凭据时初始化 HTTP 401，响应明确要求 Bearer Apify API token | 未发现工具；未使用付费 Actor                                                    |
| Jina AI         | 本机两次连接超时                                                 | 仅官方端点与可选 Key 方式已核实，未完成握手或工具发现                           |

工具数量、可用额度和网络情况会随服务方调整。用户加入后仍应通过页面测试连接确认部署后台到该服务的真实可用性；保存配置本身不代表工具调用已经成功。

## Commonkite 图片搜索

Commonkite 是 CyberMax 托管的图片聚合服务，搜索 Openverse、NASA、The Met、Art Institute of Chicago 和 Cleveland Museum of Art；它不是这些图源各自的官方 MCP。服务方公开说明无需注册或 Key，每 IP 每分钟最多 20 次、每次最多 12 张结果，单条查询最多 100 字符。

2026-11-13 实测 `initialize` HTTP 200、`notifications/initialized` HTTP 202、`tools/list` HTTP 200，发现一个明确标注 `readOnlyHint: true`、`destructiveHint: false` 的 `search_images` 工具。其真实参数为必填字符串 `query`，可选 `license`、`orientation`、`max_results`。免凭据调用 `sunset ocean` 返回了一张 NASA/JSC 图片及 `imageUrl`、`thumbnailUrl`、`licenseUrl`、`attributionText`；同时如实报告 Openverse 超时、The Met 410、Art Institute 403，不能据此宣称所有图源可用。

同条结果的公开 HTTPS 原图下载 HTTP 200，JPEG、8256×5504、7,352,262 字节；缩略图下载 HTTP 200，JPEG、640×426、14,438 字节，均无需跳转。聊天原图超过 2 MiB 限制时，只回退同条明确返回的 `thumbnailUrl` / `thumbnail_url`，仍经过原有安全下载与格式检查，不重复发送两个尺寸。动态媒体现有提取器可直接识别 `results[].imageUrl`，只存经过 HTTPS/DNS 检查的外部链接，图片由客户端加载。真实 Schema 和返回样本保存在 [commonkite.json](../backend/src/test/resources/mcp/commonkite.json)，用于聊天解析和后端动态提取回归。

在 MCP 商店加入 Commonkite 后，在伙伴能力中授权此服务，再在这位伙伴的「动态设置 → 配图与表情工具」中选择 `search_images`。可使用以下高级 JSON 参数；参数也可通过表单填写：

```json
{
  "query": "{{query}}",
  "license": "no-attribution",
  "orientation": "landscape",
  "max_results": 1
}
```

`{{query}}` 使用本条动态的正文片段，默认最多 120 个 Unicode 字符；工具声明 `maxLength` 时，自动片段会在保留固定文字的前提下适配其长度限制，Commonkite 为 100。英文短主题通常比整段文字更适合检索，也可以填写固定主题。`max_results` 范围为 1–12；`license` 可选 `commercial`、`commercial-modify`、`no-attribution`、`any`，`orientation` 可选 `any`、`landscape`、`portrait`、`square`。

当前动态附件不展示独立的来源署名，建议使用 `no-attribution`；不要把返回的 NASA 使用说明统称为 CC0。需要署名的图片应按结果的 `attributionText` 和 `licenseUrl` 标注，聊天工具的文本结果会保留这些信息。检索无结果、图源错误、超时或图片加载失败时继续使用原有纯文字回退；此次搜索用时约 9.5 秒，接近后台 10 秒 RPC 上限，服务方标注的最长时间约 15 秒，连接检查成功不代表每次搜索必然成功。新增预设不自动创建账号连接或授予伙伴权限。

## 导入格式

支持标准 `mcpServers` 对象、单个本应用服务对象和服务数组。JSON 可带 UTF-8 BOM。

```json
{
  "mcpServers": {
    "网页搜索": {
      "type": "http",
      "url": "https://mcp.exa.ai/mcp"
    },
    "带凭据的服务": {
      "type": "streamable-http",
      "url": "https://example.com/mcp",
      "headers": {
        "Authorization": "Bearer replace-with-your-service-token"
      }
    }
  }
}
```

```json
[
  {
    "name": "网页搜索",
    "url": "https://mcp.exa.ai/mcp",
    "enabled": true
  },
  {
    "name": "暂不开启的服务",
    "url": "https://example.com/mcp",
    "token": "replace-with-your-service-token",
    "enabled": false
  }
]
```

`token` 字段只放原始令牌；HTTP 头形式使用 `Authorization: Bearer ...`。两处同时出现时必须一致。配置中的 `disabled` 布尔值也能识别，与 `enabled` 同时出现时不能冲突。

`type` 可省略，或为 `http`、`streamable-http`。`sse` 会被识别并提示取得 Streamable HTTP 地址后再导入；不会把旧 SSE 当作可用 HTTP 服务。`command`、`args`、`env`、stdio、OAuth 配置、非 Bearer 认证和其他自定义请求头会明确警告并跳过该项。环境变量占位符不在手机上展开。

导入警告只显示条目序号和固定原因，不回显导入名称、URL、令牌、请求头或原始 JSON 解析错误。同批次相同规范化 URL 会去重。

## 限制

- 文件最多 1 MiB（按 UTF-8 字节计算），一次最多预览 20 个候选。
- 账号后端最多保存 12 个连接；页面按已有数量和剩余名额控制实际加入。
- 名称最多 100 个 UTF-16 字符，地址最多 2048 个，Token 最多 16384 个，与后端字段上限一致。
- 只接受不含 URL 用户名、密码、查询参数和 fragment 的公网 HTTPS 地址；导入先拒绝明显的本机或私网地址，后台仍逐请求验证 DNS 和私网访问策略。
- 每服务最多 64 个工具，全部启用服务聚合最多 128 个；伙伴实际选择的远程工具上限仍为 64。未加入不代表客户端可以预先保证服务的工具数量。

覆盖格式、认证处理、私网与凭据 URL 拒绝、字段边界、批量上限和错误信息脱敏的测试见 [mcp-catalog-import.test.ts](../tests/mcp-catalog-import.test.ts)。
