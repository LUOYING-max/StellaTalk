# 樱绊 iOS 打包

应用 ID 为 `com.stellatalk.app`，当前版本为 `1.1.24 (71)`，最低系统版本为 iOS 16.4。项目使用 Capacitor 7 和 Swift Package Manager。

在安装了 Xcode 的 Mac 上，配置生产构建的 `VITE_API_BASE_URL`，然后运行以下命令。Xcode 会打开 `App` 工程。

```sh
npm ci
npm run ios:sync
npm run ios:open
```

在 Xcode 的 **Signing & Capabilities** 中选取 Apple 签名团队，打开 **Automatically manage signing**。选择 **Any iOS Device (arm64)**，然后执行 **Product → Archive**。在 Organizer 中选择 **Distribute App → Release Testing**，导出供已登记设备安装的 `.ipa`。通过 TestFlight 分发时，使用 **App Store Connect**。

使用 `xcodebuild` 时选择 `ios/App/App.xcodeproj` 和共享方案 `App`。发布新版本前同步更新 Xcode 中的 Version 和 Build。

生产 API 需要部署支持 iOS 来源校验的后端版本，并在 `CORS_ALLOWED_ORIGINS` 中加入 `capacitor://localhost`。部署位置和配置格式见 [宝塔后端部署文档](BAOTA_BACKEND_DEPLOYMENT.md)。
