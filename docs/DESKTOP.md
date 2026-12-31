# 樱绊 Windows 桌面版

PC 安装版目前仍在开发中，官网的 PC 下载按钮保持禁用。以下是仓库中 Electron 开发壳的内部调试与构建说明，不代表已发布可供下载的 PC 安装包。

开源版 Electron 默认打开 http://127.0.0.1:4173/ 。先在另一终端运行 `npm run dev`。部署到自有站点时，修改 `desktop/config.mjs` 和 `desktop/offline.html` 的地址。

在项目根目录执行：

```powershell
npm ci
npm run desktop:start
npm run desktop:pack
# 可选：生成免安装便携版
npm run desktop:pack -- --portable
```

使用已有的 Electron 和 electron-builder，无需增加依赖。打包读取 `package.json` 版本号，生成 `artifacts/stellatalk-desktop-<版本>/`：

- `樱绊-<版本>-windows-x64-portable.exe`：使用 `--portable` 生成，直接双击运行。
- `樱绊-Setup-<版本>-windows-x64.exe`：安装版，可选择目录并创建快捷方式。
- `win-unpacked/樱绊.exe`：解压目录中的运行入口，分发时须包含整个目录。
- `SHA256SUMS.txt`：产物校验值。

Alt 显示菜单，Ctrl+R / F5 刷新，Ctrl+Home 返回首页；Ctrl+加减号缩放。外部网页用系统浏览器打开，本站新窗口链接在当前窗口打开。无法连接时显示「重新连接」。

本地聊天、设置、Cookie 和 IndexedDB 保存在 `%APPDATA%\T-link`，与浏览器独立；远程主机上的会话与文件仍由电脑上的 DSH 管理。登录沿用网站现有规则：网站把登录令牌放在 sessionStorage，完全退出后需重新登录。更新安装包不会主动清除本地数据。

远程网页不启用 Node.js，使用沙箱和上下文隔离；受限 preload 仅向受信任的本站页面提供 DSH HTTP/WebSocket 通道，不暴露任意请求或本机进程接口。保留 HTTPS 证书与跨域校验。打包只包含 `desktop/` 的指定文件和应用图标。

```powershell
npm run desktop:test
npm run desktop:test-package
npm run desktop:test-live
```

前两项使用拦截响应检查窗口隔离、站内外链接、数据保存与失败重试；最后一项直接验证线上站点，不登录、不发送消息。
