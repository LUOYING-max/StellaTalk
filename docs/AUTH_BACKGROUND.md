# 登录页海岸背景

桌面登录页左侧使用 `public/images/auth-coast.webp`，原样复制自相邻官网项目的 `officialWebsite/public/images/hero-coast.webp`。未缩放、重采样或再次压缩文件，也没有嵌入包含按钮、表单或文字的页面截图。

- 原图尺寸：1536 × 1024 像素。
- 格式与大小：WebP，256558 字节。
- SHA-256：`c5ba28338f5f86ca34597de1601668cda71f160703bebab3e9662dcb3d7a849a`。
- 来源记录：相邻官网的 `docs/assets.md` 和 `docs/hero-prompt.txt`。该图于 2026-11-12 通过本项目已获用户授权的生图流程生成，官网原始 PNG 转换为上述 WebP 后，本次直接复用该 WebP。

`src/views/auth/AuthView.vue` 通过本地 `/images/auth-coast.webp` 路径加载图片，使用 `background-size: cover` 和 `center 48%` 裁切显示，轻遮罩只在 CSS 中叠加。图像本身保持完整尺寸。宽度不超过 900px 时仍隐藏左侧视觉栏，移动端沿用原表单布局。
