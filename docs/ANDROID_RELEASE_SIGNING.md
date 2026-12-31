# Android 发布签名

使用自有应用标识和签名证书。请勿提交私钥、签名配置或恢复材料。

Windows 下可在仓库外用 `scripts/create-android-release-signing.ps1` 创建自己的签名材料。设置 `YINGBAN_SIGNING_CONFIG` 指向本地签名配置，再运行 `npm run android:release`。保管好密钥与恢复备份，用 Android SDK 的 apksigner 核对证书。

管理端单独构建。先配置 `VITE_ADMIN_API_BASE_URL`，并把 `admin-version.json` 中全零的 `signingCertificateSha256` 占位值替换为自己的签名证书 SHA-256 指纹（64 位小写十六进制）。脚本会拒绝与该值不符的安装包。默认调试密钥仅供本机测试，正式分发前需配置自己的发布签名。
