# AI 连接检查记录

检查日期：2026-10-24（Asia/Shanghai）。

## 已修复的问题

- 豆包快捷入口恢复显示，原有其他服务地址及已保存配置保留。
- Kimi 官方 `kimi-k2.5` 已于 2026-08-31 下线。仅新建快捷配置参考 `kimi-k2.6`；旧连接提示手动选择账户可用模型，不自动修改模型、地址或 Key。
- AI 伙伴可单独指定模型；修改连接默认模型不会覆盖伙伴模型，伙伴使用旧模型时也需在伙伴设置中更新。
- 连接测试必须取得实际非空正文。已知可关闭思考的官方模型只在测试时关闭思考；部分已知强制思考模型测试预算为 4096 token，不自动重试，不能保证在有限预算内完成。
- 支持模型不可用、权限、认证、额度、参数与限流的安全错误分类；实际 HTTP 错误保留状态码，不回显远端正文、Key 或地址。HTTP 200 内错误不伪造 HTTP 400。
- 错误体损坏、断流或限时读取失败不覆盖已知 HTTP 分类。取消请求保持取消语义。
- 修改连接配置后清除旧测试结果，过期请求不能回写新配置的状态。

## 本机无凭据可达性

### 2026-10-24 智谱与豆包补充检查

- 智谱标准聊天 POST 的 OPTIONS 响应为 200，但缺少 CORS 允许头；同域模型 GET 的 OPTIONS 正常。对 `https://localhost`、`http://localhost` 和本机开发来源复测一致，能获取模型不代表聊天可浏览器直连。公开检查脚本及结果保留在忽略目录 `.cache/glm-cors-official-check.mjs` / `.json` 与 `.cache/glm-cors-origin-check.json`。
- Android 1.0.8 仅为官方智谱路由加入原生分块流传输，不更换用户保存的模型、地址或 Key，不修改其他厂商传输。网页仍受 CORS 约束。
- 用户授权使用临时豆包 Key 做了实际模型列表与短聊天请求；没有把 Key 或响应正文写入项目文件。服务目录返回 200，包含预设模型；预设模型聊天返回 HTTP 404 / `ModelNotOpen`，需要账户开通模型。此次不能据此宣称豆包已成功聊天，也不会自动猜测别的模型并重复计费调用。
- GLM-5.3 官方标准模型文档只允许开启思考；连接探测用 `thinking: {type:"enabled"}`、`reasoning_effort: "low"` 与 4096 token，降低纯推理耗尽探测预算的风险。没有获得智谱实际账户 Key，此项未做真实认证聊天。

### 先前无凭据探测记录

使用固定官方地址进行 HTTPS GET，无 Key、无消息正文。分别在工作区沙盒和获批的沙盒外环境检查；GET 404 不代表聊天 POST 路由无效，HTTP 返回不代表账户、模型或浏览器跨域可用。

| 服务 | 第一次检查 | 沙盒外复查 |
| --- | --- | --- |
| 豆包 | HTTP 401 | HTTP 401 |
| GLM | HTTP 401 | HTTP 401 |
| Kimi | HTTP 404 | HTTP 404 |
| DeepSeek | HTTP 401 | 连接被重置 |
| MiniMax | HTTP 404 | HTTP 404 |
| Qwen | HTTP 400 | HTTP 400 |
| OpenAI | 连接超时 | 连接超时 |
| Anthropic | HTTP 403 | HTTP 403 |
| Gemini | 连接超时 | 连接超时 |

原始结果保存在本机忽略目录 `.cache/ai-connection-audit-endpoints.json`。此结果仅描述检查时本机网络；手机网络可能不同。未使用真实账户 Key，未完成九家服务的真实认证、计费或真机跨域验证，不能宣称九家均可正常聊天。

## 官方依据

- [Kimi 模型列表](https://platform.kimi.com/docs/models)：K2.5 下线日期与 K2.6 在役信息。真实 HTML 与摘录保存在 `.cache/ai-audit-kimi-models.html` / `.cache/ai-connection-audit-kimi.txt`。
- [GLM 思考模式](https://docs.bigmodel.cn/cn/guide/capabilities/thinking-mode)：GLM 4.7 默认思考与关闭参数。
- [MiniMax OpenAI 兼容接口](https://platform.minimax.cn/docs/api-reference/text-chat-openai)：M2.x 强制思考、推理字段分离与输出预算字段。
- [DeepSeek 模型与价格](https://api-docs.deepseek.com/quick_start/pricing)：当前模型及明确保留的旧别名；未根据未确认的退役情况修改 `deepseek-chat` 预设。
- [Gemini 2.5 Flash](https://ai.google.dev/gemini-api/docs/models/gemini-2.5-flash)：当前仅对以前活跃使用过的用户开放；原有预设和用户保存值保留，请以账户模型列表确认资格。

其他真实 HTTP 文档摘录和原始 HTML 路径记录在 `.cache/ai-connection-audit-official.json` 与 `.cache/ai-connection-audit-official-minimax.json`。未将未证实的 Gemini 限制起始日期写入结论。
