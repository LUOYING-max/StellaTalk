# 伙伴网页读取

`POST /api/v1/me/agent/webpage` 使用现有账号 Bearer 登录态，接收 `{ "url": "https://example.com/article" }`。
成功响应沿用 `{ "data": { "url", "title", "content", "truncated" } }`，其中 `url` 是最终公开页面地址。
不缓存、保存网页或与其他账号共享结果；限流身份来自服务端验证的登录主体。

后台直接 GET 公网 HTTP/HTTPS 标准端口网页，以 JDK HTML 解析器提取正文；优先 `article` / `main`，去除脚本、样式、导航、表单和常见边栏。也支持纯文本与常见中文编码。不会执行 JavaScript、转发账号 Cookie、登录令牌或尝试登录网页。拒绝访问、登录验证、纯脚本页面和非网页文件会返回真实错误；此能力不保证所有网站均可读取。

网络链路不使用代理。域名在有界 DNS 工作池解析，全部解析结果必须为公网地址，再以指定 `InetAddress` 建立 TCP 连接，避免检查后重新解析导致 DNS 重绑定。HTTPS 使用原域名的 SNI、默认信任库和主机名验证。每个重定向都会重新验证 URL、解析结果并固定连接地址；最多跟随 3 次重定向。网页读取不沿用 MCP 内网地址白名单。

每次读取总时限 10 秒，DNS 最多等待 2 秒，连接和单次读取超时最多 3 秒。请求 JSON 最多 8 KiB，URL 最长 2048 字符；响应头最多 32 KiB，传输数据最多 2 MiB，解压后最多读取 1 MiB，正文最多返回 20,000 字符、标题 240 字符，截断会标记 `truncated: true`。全实例最多并行 8 次，每账号同时最多 2 次、每分钟最多 12 次。

错误沿用 `ApiErrorResponse`：`WEBPAGE_URL_INVALID`、`WEBPAGE_DNS_FAILED`、`WEBPAGE_TLS_ERROR`、`WEBPAGE_NETWORK_ERROR`、`WEBPAGE_TIMEOUT`、`WEBPAGE_ACCESS_DENIED`、`WEBPAGE_NOT_FOUND`、`WEBPAGE_EMPTY`、`WEBPAGE_UNSUPPORTED_TYPE`、`WEBPAGE_UNSUPPORTED_ENCODING`、`WEBPAGE_INVALID_RESPONSE`、`WEBPAGE_REDIRECT_ERROR`、`WEBPAGE_RATE_LIMIT`、`WEBPAGE_UPSTREAM_RATE_LIMIT`、`WEBPAGE_UPSTREAM_ERROR`、`WEBPAGE_TOO_LARGE`、`WEBPAGE_BUSY`。错误消息不会包含内部网络异常或用户凭据。

目标网站返回 HTTP 401/403 或百度安全验证页面时，返回 `WEBPAGE_ACCESS_DENIED`，明确说明没有取得正文；HTTP 200 的验证页也不会作为文章交给模型。仅有 JavaScript 页面框架时返回 `WEBPAGE_EMPTY`。前端将这两类网站限制与网页服务连接失败、账号服务明确返回接口 404 分别显示，并将实际失败原因交给模型；用户可以直接粘贴正文继续，读取器不会绕过登录或人机验证。

无需安装新依赖、数据库迁移或新增配置。更新已编译的后端进程后接口生效；前端预览端口无需重启。

```powershell
mvn -o -f backend/pom.xml '-Dmaven.repo.local=backend/.m2/repository' test
```
