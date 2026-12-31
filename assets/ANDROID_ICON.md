# 应用图标来源

## 2026-11-09（当前）

- 来源：用户于 2026-11-09 提供的 `rounded-preview-1025.png`（1024×1024）。完整原图保存为 `android-icon-source-2026-11-09.png`，SHA-256 `E7001EA3A0F2413EAF8A1CF886B49A23F66D065DD8AB3E59F400ED951BD257AC`。
- 生成脚本：`scripts/generate-app-icons.py`，运行 `python scripts/generate-app-icons.py` 即可从原图重建全部图标。
- 原图是带圆角的预览图，外圈有浅灰描边/投影。脚本先裁掉约 1.8% 边框，把边缘中性浅灰背景洗白，并擦除圆角矩形以外的角落，保证放进 Android 自适应图标蒙版后不会出现灰色方形边界。
- 普通启动图标（`mipmap-*dpi/ic_launcher.png`）：白底，画幅 90%，mdpi–xxxhdpi 为 48 / 72 / 96 / 144 / 192 像素。
- 圆形启动图标（`mipmap-*dpi/ic_launcher_round.png`）：白色圆形背景，人物 78% 画幅并按圆形裁剪，圆外透明。
- 自适应前景（`drawable-*dpi/ic_stellatalk_foreground.png`）：108 / 162 / 216 / 324 / 432 像素，白色不透明画布，人物占画幅 2/3，位于安全区域内；启动屏同样使用该前景。
- 网页图标：`public/favicon.png`（128×128，白色圆角卡片，圆角外透明）。`index.html` 同时用作 favicon 和 apple-touch-icon。
- Windows 桌面端：`assets/desktop-icon.ico`（16–256 多尺寸，Windows 图标）；`assets/android-icon.png`（1024×1024，Electron 窗口和离线页使用）。
- 上一版（2026-11-04）原图仍保留在 `android-icon-source-2026-11-04.png`；更早的图标备份在 `icon-backups/`。

## 历史来源

- 2026-11-04 版本使用 `android-icon-source-2026-11-04.png`，原图 alpha 边界裁剪后以 90% 画幅居中放在白色画布上；备份见 `icon-backups/android-before-2026-11-04/`。
- 2026-10-28 版本备份见 `icon-backups/android-before-2026-10-28/`。
