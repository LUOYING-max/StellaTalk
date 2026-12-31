# 管理端 APK 发布

管理端包名固定为 `com.stellatalk.admin`，版本独立于聊天客户端。`admin-version.json` 为版本及签名指纹的权威来源，`android-admin/app/build.gradle` 必须一致。

```powershell
npm run admin:version:check
# 后续发布时递增版本名及 versionCode；显式指定旧版本或旧版本码会失败
npm run admin:version:bump -- patch
# 创建 docs/releases/admin-新版本.md，写入更新说明后构建
npm run admin:apk
```

发布构建禁用调试，沿用既有管理端安装包的 `.cache/android/debug.keystore` 签名，指纹固定在 `admin-version.json`。不要删除或重新生成此密钥；指纹改变会阻止打包发布，避免无法覆盖旧安装。请将此密钥独立备份。

产物包括：

- `artifacts/樱绊-admin-版本.apk`：供安装的管理端 APK。
- `artifacts/admin-release/版本/`：版本化 APK、SHA-256 文件、`release.json`（含版本码、签名指纹和下载地址）。
- `artifacts/admin-release/latest.json`：管理端更新检查入口。
- `artifacts/admin-release/nginx-admin-download.conf`：合并进网站 HTTPS server 块的下载配置示例。

默认更新入口为生产 API 同源的 `/download/admin/latest.json`，默认 APK URL 为 `/download/admin/版本/stellatalk-admin-版本-版本码.apk`。APK 构建时可用 `VITE_ADMIN_UPDATE_URL` 指定独立的 HTTPS 更新入口；使用自定义地址时须将更新目录及清单中的下载地址一起配置到实际发布位置。

## 上传顺序

1. 将版本目录整体上传到网站的 `download/admin/` 下。保留旧版本，不覆盖已分发的同版本 APK；构建脚本会拒绝为本地已有版本生成不同内容的发布包。
2. 使用服务器 `sha256sum` 核对 APK 与 `.sha256`，并通过 HTTPS 下载核对文件大小及摘要。
3. 确认新版本的 `versionCode` 大于线上版本，签名指纹与旧版本一致。然后上传 `latest.json` 到临时文件，并在同一目录原子重命名为 `latest.json`。应先发布 APK，最后切换更新入口。
4. `latest.json` 必须返回 `Cache-Control: no-store`、`Access-Control-Allow-Origin: *`，不需要登录。版本化 APK 可以长缓存。清单中没有登录令牌或后台密钥。
5. 运行 `node scripts/verify-admin-release.mjs --manifest https://你的域名/download/admin/latest.json`，从公网重新下载并与本地本次发布摘要核对。

更新检查与用户端 `/api/v1/version` 完全独立，不修改 `CLIENT_LATEST_VERSION` 或用户端 APK 下载入口。更新前后核对 `admin-version.json`、APK 内包信息、下载清单一致。

## 更新提示与校验

管理端启动、回到前台、恢复网络后自动检查；前台每 5 分钟再检查一次。自动失败保持安静，系统页支持手动检查并显示错误。点击「稍后提醒」后，同一运行会话不重复弹出同一版本，手动检查仍可唤起，下次启动恢复提醒。

点击更新后通过系统 DownloadManager 下载，再复制到应用内部缓存。原生层校验 SHA-256、实际包名、完整版本名、版本码以及与当前安装相同的签名，确认严格递增才交给系统安装器。校验失败、错误包、降级或重复安装均被阻止。首次需要允许管理端「安装未知应用」。

旧的 1.0.4 及以前管理端没有更新插件，需手动安装本次 1.0.5；从 1.0.5 开始可发现后续版本并应用内更新。

## 公告权限的配套部署

常驻公告在前端和后端都限制为超级管理员创建、修改、发布。部署本次后端（包含 V15 数据库迁移及权限校验）后，该限制才对旧管理端或直接接口请求同样生效。普通管理员保留普通公告管理和撤下公告权限。
