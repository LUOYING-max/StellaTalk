# 星语庭 · AI 聊天空间 MVP

这是根据《AI聊天空间移动端App-第一版-前端本地存储设计》落地的可运行移动端 Web App 原型。界面采用 QQ 式会话列表、聊天气泡和底部导航，使用星空主题；后续接入 Flutter 时可以复用页面字段和编排规则。

## 运行

需要 Node.js 18+：

```bash
npm start
```

打开 `http://localhost:4173`。也可以直接双击 `index.html` 查看界面，但使用本地服务器可以避免浏览器对模块和存储的限制。

## 已落地能力

- 聊天、空间、任务、设置四个主导航和移动端侧栏。
- 连接、角色、群聊空间、定时任务的本地 CRUD。
- 非敏感配置写入 `localStorage`；API Key 只进入运行时内存中的 `keyVault`，普通存储只保存 `apiKeyRef` 和掩码。
- 私聊模拟流式输出、停止生成、失败重试；消息和会话重启后仍保留。
- 支持 DeepSeek、OpenAI 和 OpenAI Compatible 真实调用；浏览器通过本机 `/api/chat` 转发请求。
- 群聊按轮次串行模拟多个角色发言，并记录运行结果。
- 一次性/每天/每周任务、到期扫描和运行记录（浏览器打开应用时执行）。
- 数据导出和清除全部本地数据；导出 JSON 不包含明文 Key。

## 边界

API Key 只在当前页面运行时内存中使用，不写入 `localStorage`、导出文件或 Git；刷新浏览器后需要重新输入。`/api/chat` 只是本机开发转发服务，生产移动端需要将 `keyVault` 替换为 `flutter_secure_storage`，将持久层替换为 Drift，并在 Android/iOS 上接入系统调度能力。
