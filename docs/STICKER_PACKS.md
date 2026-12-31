# 可下载表情包

整包目录独立于既有的角色图片、单张表情和公共宠物管理。后台新建包后保存为草稿，逐张上传图片，再统一发布。用户端可逐图下载并在本机原子安装，按包卸载；已发送图片和已完成的离线安装不依赖后续目录状态。

## 公共接口

- `GET /media-packs/sticker-packs/manifest.json`，无需账号，无 `data` envelope，`Cache-Control: no-cache`。
- `GET|HEAD /media-packs/sticker-packs/{packId}/items/{sha256}.{ext}`，无需账号，哈希文件名不可变，`public, max-age=31536000, immutable`，提供 `ETag`、正确 MIME 和 `nosniff`。

目录格式：

```json
{
  "version": 1,
  "packs": [
    {
      "id": "builtin-stickers-1119",
      "name": "基础表情包",
      "description": "基础表情",
      "revision": 1,
      "updatedAt": "2026-11-19T00:00:00Z",
      "coverUrl": "/media-packs/sticker-packs/builtin-stickers-1119/items/<64位小写SHA-256>.webp",
      "itemCount": 1,
      "byteSize": 1234,
      "items": [
        {
          "id": "basic-001",
          "name": "开心",
          "tags": ["开心"],
          "url": "/media-packs/sticker-packs/builtin-stickers-1119/items/<64位小写SHA-256>.webp",
          "mimeType": "image/webp",
          "byteSize": 1234,
          "width": 320,
          "height": 320,
          "sha256": "<64位小写SHA-256>"
        }
      ]
    }
  ]
}
```

只公开 `published` 后台包。发布时将当前全部图片复制至独立的不可变图片表；下架、从草稿移除图片、重新发布、删除包均不改变既有哈希 URL 对应的内容。未发布图片无法通过公共接口读取。包修订号为 JSON 安全整数，每次包信息、图片集合或发布状态变化递增。

## 后台接口

所有后台接口复用既有 `Authorization: Bearer ...` 和独立、与账号及 Bearer 绑定的 `X-Admin-Grant`，普通登录或伪造角色均不能访问。响应使用 `{ "data": ... }` 且 `no-store`。

| 方法   | 路径（前缀 `/api/v1/admin/sticker-packs`） | 请求 / 返回                                     |
| ------ | ------------------------------------------ | ----------------------------------------------- |
| GET    | `/`                                        | `q,status,page,size`；分页包摘要                |
| POST   | `/`                                        | `{name,description}`；201，包详情               |
| GET    | `/{id}`                                    | 包详情 `{pack,items}`                           |
| PUT    | `/{id}`                                    | `{name,description,revision}`；包详情           |
| POST   | `/{id}/items`                              | `{clientId,name,tags,dataUrl,revision}`；包详情 |
| DELETE | `/{id}/items/{itemId}?revision=N`          | 移除当前集合中的图片，返回包详情                |
| GET    | `/{id}/items/{itemId}/content`             | 私有预览 `{dataUrl}`                            |
| POST   | `/{id}/publish`                            | `{revision}`；包详情                            |
| POST   | `/{id}/withdraw`                           | `{revision}`；包详情                            |
| DELETE | `/{id}?revision=N`                         | 软删除，204                                     |

包摘要包含 `id,name,description,status,revision,itemCount,byteSize,coverUrl,createdAt,updatedAt`；包内图片包含公共目录所列的图片字段。非发布状态的 `coverUrl`、图片 `url` 为 `null`，预览必须走私有接口。

- 名称1–60字，说明最多300字，每张最多12个、每个最多30字的标签。
- 最多100个未删除后台包，每包最多200张、30 MiB。单张成品最多512 KiB、2048×2048像素，仅静态PNG/JPEG/WebP。真实头部、尺寸、字节数和SHA由服务端检查，不能只伪造扩展名或MIME。
- 浏览器接受单张最多10 MB的PNG/JPEG/WebP/GIF，逐张压缩上传；GIF作为后台上传时转换为静态画面，透明背景和比例保留。
- `clientId` 是每次图片上传任务生成、重试保持不变的UUID。相同任务和内容的重试返回当前包详情，不重复插入或推进修订；复用任务ID提交其他内容会冲突。同包中相同哈希的不同任务会得到 `STICKER_DUPLICATE`。
- 同一包的修改使用数据库行锁与预期修订号；冲突返回409 `STICKER_CONFLICT`，发布中的包不可直接编辑或删除。先下架，再修改并重新发布。空包不能发布。
- 专用请求体过滤器在JSON分配前限制768 KiB，并覆盖无Content-Length的分块请求；原有单张媒体208 KiB和宠物3 MiB限制不变。
- 后台逐图串行上传，成功项不再重发；失败项保留编码草稿和任务ID。暂停、关闭、离开页面会中断后续上传；迟到的解码、网络或预览结果不会回填新编辑器。

## 磁盘基础包

沿现有 `MEDIA_PACK_DIRECTORY` 发布，目录位于其 `sticker-packs/manifest.json`；仓库资源对应 `public/media-packs/sticker-packs/`。基础包ID使用 `builtin-` 前缀，包、图片ID只允许1–100位小写字母、数字、下划线和连字符，首位为字母或数字。后台UUID包不会覆盖基础包。

基础目录使用与公共接口相同格式。服务端逐包验证后重新构造白名单字段：封面必须来自包内图片，统计必须准确，图片URL必须与包ID、实际SHA、MIME扩展名完全一致，尺寸及字节数必须与真实文件一致。文件真实路径必须同时位于配置媒体根目录与基础包子目录中，链接不得逃出媒体根目录；不读取任意路径或远程URL。错误包不收录，其他合法包仍可显示。目录最多2 MiB、100包，单包沿用200张/30 MiB限制。

静态基础包额外允许保留GIF；仍限制单张512 KiB、2048×2048、最多200帧，全部帧解码像素总量不超过4000万。基础目录和哈希图片由运营资源发布；重新生成时保留已有哈希文件，以保持旧URL可用。

数据库迁移为 `V26__downloadable_sticker_packs.sql`。开发验证只使用本机测试与模拟接口，不会连接或部署真实服务器。

## 客户端与基础资源

入口为聊天表情面板中的「表情包库」，与系统表情、我的表情并列。包内图片下载后验证真实格式、字节数、SHA-256 和解码尺寸，全部成功才在单个 IndexedDB 事务中安装；取消、校验失败或账号切换不会留下半套表情，也不会覆盖旧版本。已有表情包即使下架或离线仍可使用和删除，下载权限沿用现有 `stickers` 功能开关，管理和删除已下载包不要求重新获得下载权限。

包成员与媒体文件分开保存。同一图片可同时属于多个下载包和自行导入的表情；删除整包只移除该包成员，聊天消息、其他包、自行导入及当前草稿仍引用的文件会保留。下载成员随完整数据备份恢复，不进入伙伴的云端共享素材库；用户仍可主动点击单张「共享给伙伴」。在「我的表情」也可逐张移除，表情包库会标明本机保留数量，并可「补全」当前版本。删除最后一张即移除该包的本机记录。

基础包 `builtin-stickers-1119` 来自用户提供的 `stickers-1119` 目录，69 张合计 1,539,316 字节。静态图保持比例缩小至最长边 768 px 后编码为 WebP；原 GIF 压缩为 96 px、最多 200 帧并保持完整播放时长及循环设置。原文件不改动。使用 `python scripts/import-basic-stickers.py <源目录>` 重建；源文件与成品的 SHA-256、尺寸和动画信息记录在 `docs/basic-sticker-import.json`。资源发布时保留已有哈希文件。
