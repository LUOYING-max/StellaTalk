# 版本与发布

本文是客户端、Android APK 和后端服务的日常发版流程。目标：版本号只有一个来源、APK 可以覆盖安装、发布后客户端能发现新版本。

独立后台管理 APK 使用单独版本与更新入口，见 [管理端 APK 发布](ADMIN_APK_RELEASE.md)。

## 1. 版本号规则

| 对象 | 权威位置 | 规则 |
| --- | --- | --- |
| 客户端版本 | `package.json` 的 `version` | 语义化版本 `主.次.修订`，网页和 Android 共用 |
| Android `versionName` | `android/app/build.gradle` | 必须等于 `package.json` 版本，发布前用脚本同步 |
| Android `versionCode` | `android/app/build.gradle` | 每次分发新 APK 都必须严格递增，不能回退 |
| 后端服务 | `backend/pom.xml` | 独立版本，不与 APK 版本绑定 |
| 数据库结构 | `backend/src/main/resources/db/migration` | Flyway `V1`、`V2`…，已发布的迁移不可修改或改名 |
| API 主版本 | `/api/v1` | 兼容性变更保持 `v1`，破坏性变更才升主版本 |
| IndexedDB / 备份格式 | `src/data/db/index.ts`、`validation.ts` | 各自独立升级，见现有迁移规则 |

网页静态包、APK 和后端可以分别发布，但发布记录要写清楚本次组合的客户端版本、后端版本和数据库迁移版本。

## 2. 日常命令

```powershell
# 查看并校验版本文件是否一致
npm run version:check

# 修复版本：修订号 +1，versionCode 自动 +1
npm run version:bump -- patch

# 次版本 / 主版本
npm run version:bump -- minor
npm run version:bump -- major

# 指定版本，同时显式指定 versionCode
npm run version:bump -- 1.2.0 --code 40

# 只预览，不写文件
npm run version:bump -- patch --dry-run

# 后端版本（保留当前的 -SNAPSHOT 形态）
npm run version:bump:backend -- patch
```

`version:bump` 会同步更新 `package.json`、`package-lock.json`、Android `versionName` 和 `versionCode`。不要手工只改其中一个文件。

## 3. 客户端发布

### 3.1 发布前检查

```powershell
npm run version:check
npm run typecheck
npm run test
npm run build
```

`npm run build` 会在 `dist/version.json` 写入版本、Git 短 SHA 和构建时间；前端设置页「使用与诊断 → 检查更新」会显示当前版本与构建号。

### 3.2 网页部署

1. 用 `npm run build` 的产物部署，不要把 `src` 或开发服务器直接暴露到公网。
2. 配置 `VITE_API_BASE_URL` 指向生产 HTTPS API，例如 `https://api.example.com/api/v1`。
3. 部署后访问 `https://你的站点/version.json`，确认版本号和本次构建一致。
4. 静态资源需要带内容哈希缓存；`index.html` 和 `version.json` 使用短缓存或 `no-cache`，避免更新后仍加载旧入口。

### 3.3 Android APK

```powershell
npm run version:bump -- patch
npm run android:apk
```

- 必须使用同一签名证书，否则不能覆盖安装。
- `versionCode` 必须比已发布的所有包都大，脚本默认自动加一。
- 发布包、`versionCode`、签名证书指纹、Git SHA 和 SHA-256 摘要一起记录。
- 上传新 APK 后，设置后端环境变量指向它：

```text
CLIENT_LATEST_VERSION=1.0.29
ANDROID_DOWNLOAD_URL=https://www.example.com/download/stellatalk-1.0.29.apk
RELEASE_NOTES_URL=https://www.example.com/download/stellatalk-1.0.29.html
```

启动后客户端会自动调用 `GET /api/v1/version`，发现新版本时弹窗提示。点「立即更新」后由原生 `AppUpdater` 插件用系统 `DownloadManager` 下载 APK，校验文件头和完整性，再通过 `FileProvider` 调起系统安装器。首次更新时 Android 会要求用户允许「安装未知应用」（`REQUEST_INSTALL_PACKAGES`），插件会提供跳转系统设置的入口。

- 下载地址必须是可直接访问的 HTTPS APK，不能是 HTML 页面或需要登录的链接；`DownloadManager` 会自动跟随 HTTP 重定向。
- 安装器只校验签名，不校验版本号；覆盖安装要求新旧 APK 使用**同一签名证书**。换证书或换机器重新生成 debug keystore 会导致 `INSTALL_FAILED_UPDATE_INCOMPATIBLE`，只能卸载重装并丢失本地数据。
- 当前使用 `.cache/android/debug.keystore`（debug 签名）构建。正式对外分发前应改为固定 release keystore，并把证书指纹写入发布记录。

## 4. 后端发布

```powershell
mvn -f backend/pom.xml test
mvn -f backend/pom.xml package
```

发布时设置：

```text
APP_VERSION=0.2.0
CLIENT_MIN_VERSION=1.0.28
CLIENT_LATEST_VERSION=1.0.29
ANDROID_DOWNLOAD_URL=https://download.example.com/stellatalk-1.0.29.apk
RELEASE_NOTES_URL=https://download.example.com/stellatalk-1.0.29.html
RELEASE_CHANNEL=stable
```

1. 先备份数据库。
2. 由单个实例执行 Flyway 迁移，确认没有失败的迁移记录。
3. 启动新版本，检查 `GET /api/v1/version` 返回新版本，且 `GET /api/v1/me` 未登录返回 401。
4. 再切换流量；不要多个实例同时抢跑结构迁移。
5. 发布记录数据库版本、后端版本、客户端最低/最新版本和回滚目标。

`GET /api/v1/version` 是公开接口，返回：

```json
{
  "data": {
    "name": "stellatalk",
    "version": "0.2.0",
    "apiVersion": "v1",
    "clientMinVersion": "1.0.28",
    "clientLatestVersion": "1.0.29",
    "androidDownloadUrl": "https://download.example.com/stellatalk-1.0.29.apk",
    "releaseNotesUrl": "https://download.example.com/stellatalk-1.0.29.html",
    "channel": "stable"
  }
}
```

`clientMinVersion` 用于以后强制升级提示；当前客户端只做“发现新版本”提示。版本比较按数字分段，`1.0.10` 大于 `1.0.9`。

客户端更新流程：

1. 启动约 2.5 秒后自动检查（不阻塞登录和首屏），发现新版本弹窗。
2. Android 原生环境走应用内下载 + 系统安装器；网页/桌面环境仍打开下载地址。
3. 用户选择「稍后」不会写入跳过记录，下次启动仍会提示；不想再提示就发新版本或让用户更新。

## 5. 回滚

- 客户端网页回滚到上一构建产物，保留 `version.json` 便于确认实际版本；已发布的 APK 不依赖服务器回滚。
- Android 不能安装比本机更低的 `versionCode`，需要发布一个 `versionCode` 更大的修复包，即使代码回滚到旧版本。
- 后端代码可以回滚，但数据库迁移默认不逆向执行。失败的迁移用新的 `V4+` 修复；必须恢复备份时，先停止调度并核对恢复点之后的运行记录。
- 不要修改或重命名已执行过的 Flyway 迁移文件。

## 6. 发布清单

- [ ] `npm run version:check` 通过
- [ ] 类型检查、单元测试、E2E、构建通过
- [ ] APK 使用正确签名，`versionCode` 已递增
- [ ] 网页 `version.json` 与 APK `versionName` 一致
- [ ] 后端 `GET /api/v1/version` 返回本次版本
- [ ] `CLIENT_LATEST_VERSION`、`ANDROID_DOWNLOAD_URL` 已更新
- [ ] 数据库已备份，Flyway 迁移成功
- [ ] 发布记录包含 Git SHA、版本号、产物摘要和回滚目标
- [ ] 用旧版本客户端验证登录、找回密码和资料页仍可使用
- [ ] 同一设备登录第二个账号，确认看不到第一个账号的聊天、角色、任务和 API Key

## 7. 本地数据升级（按账号分库）

从本版本开始，每个登录账号使用独立的 IndexedDB：

- 升级后第一个登录的账号接管旧版 `stellatalk` 数据库，聊天、角色、任务和网页端加密凭据会一次性复制到该账号库。
- 第二个及之后登录的账号使用独立数据库，不读取旧账号数据或 API Key。
- Android 的旧版 Keystore 裸引用在首次恢复时迁移到账号命名空间；原生定时任务会改用账号作用域引用。
- 退出登录会先导入该账号待处理的原生任务结果，再停止其系统闹钟，避免下一个账号收到上一个账号的通知。
- 升级前建议先导出一次本地备份。旧数据复制失败时不会删除旧库，可重试；复制成功后旧库会被删除或标记已认领。
