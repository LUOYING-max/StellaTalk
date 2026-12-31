# 角色内置图片与表情素材

## 当前方案

以 2026-11-16 用户最后确认的数量为准：14 个角色，每个角色 **10 张场景图、10 张独立表情**，合计 140 张场景图和 140 张表情。胖吉猫不参与。另保留五张去重后的用户伙伴聚会图，不占个人角色包的数量。

角色为暮星、蓝汐、紫晶、霜珑、绯月、雪铃、银祈、青蔷、琥珀、赤璃、枫绒、霓音、绮梦、夜绒。后四个是新增角色的暂定显示名。图片和表情可分别绑定，不通过伙伴名称猜测身份。

私聊中，尚未配置角色包的伙伴默认将图片和表情关联到当前会话选中的角色宠物；切换宠物时自动跟随。用户可以在图片库和表情库中分别手选其他角色、选择「不使用角色包」，或重新选择「跟随会话宠物」。已有手选、已有明确不关联及旧版绑定保持原意；只修改其中一个库不改变另一个库的自动模式。隐藏宠物只改变宠物显示，不会取消所选角色的图片和表情关联。

自动关联按会话解析，不改写伙伴的固定绑定，因此同一伙伴的多个私聊可使用各自宠物的图片和表情。群聊、没有选中角色宠物的旧会话以及胖吉猫均不会猜测匹配其他包，仍可使用手选角色包和本机素材。自动跟随的图片包可提供该角色参与的聚会图，仍需真实话题明确涉及集体活动。自动选中包后，AI 仍根据话题和情绪决定是否发图或表情，并非每句必发；发送前和回复完成前都会复核自动来源，避免宠物已更换后发送旧角色素材。

本机配置 `mediaPackIds.image: "conversation-pet"` 或 `mediaPackIds.sticker: "conversation-pet"` 表示对应类型的显式自动模式；两个绑定字段均缺省时，图片和表情都使用同样默认。`mediaPackIds: {}` 仍表示明确不关联；已有显式映射中缺少的类型也保持不关联，不会被默认值覆盖。旧版 `mediaPackId` 仍只接受固定角色。备份保留这些选择，云保险箱仍不上传本机角色包偏好。

当前策略保存在 output/imagegen/media-packs/sticker-generation-policy.json，活动批次为 curated-single-10-20261116。planned-manifest.json 的 targetCounts 为 image:10、sticker:10，stickerMode 为 single。旧的 70+70 数量仅保留在历史候选词库和原稿中，不是当前生成目标。

场景精选：早餐吃饭、晚安睡觉、工作摸鱼、打游戏、公园慢跑、溪边看风景放松、想念与孤单、伤心难过、热情开心、夜车窗边。每一张独立绘制，不从图集中拼切。标签覆盖具体动作、环境与情绪，聊天没有相关素材时不强制发送。

表情精选：你好呀、谢谢、开心、想你啦、委屈、抱抱、加油、晚安、开饭啦、开黑吗。每张使用独立的角色身份参考和表情风格参考，重新生成一张完整表情，原来的图集裁图不参与新批次发布。

## 用户本机素材

每个账号、每位伙伴的图片和表情分别最多 200 张，内置素材不占额度。本机库、标签和角色绑定不进入云保险箱；服务端写入也会剥离这些字段。旧云库先保留账号隔离的本机恢复副本，再以版本校验写回去除素材的云记录。本机素材变更不修改共享伙伴时间戳。

本机和内置素材一起按相关性检索，同等相关性优先本机素材，并尽量避免近期重复。聚会图还要求绑定角色在参与名单中，而且用户明确提到大家、聚会或集体活动。

## 生成与续作

生图服务使用用户指定的 [configured image endpoint]，模型 gpt-image-2。密钥只从环境变量 OPENAI_API_KEY 读取，不写入脚本、提示词、日志、客户端或版本库。通过 imagegen 技能自带、未经修改的 image_gen.py edit 调用，不另写 SDK 或 HTTP 生图实现。

在项目根目录运行：

    python scripts/media-packs/regenerate_stickers.py
    python scripts/media-packs/prepare.py --metadata-only
    python scripts/media-packs/run.py --quality high

前两条命令离线准备当前 10+10 方案；同一批次重复准备不会增加修订号或重复计费。队列只包含 140 个场景任务、140 个单张表情任务和已经完成的八个宠物动画任务，表情图集任务为零。prepare.py 识别现有策略，之后重跑也不会重新恢复旧的 70 张表情或图集任务。

新场景请求 2048×1360、high；新表情请求 1536×1536、high。最终以实际返回尺寸和文件验证为准，不仅以请求参数宣称质量。场景重视人物一致、自然手部、服装材质、环境光影与构图；表情逐个指定两条手臂和手势，要求自然掌腕、道具握持、正确手指与完整留白。提示词不能代替看图验收。

全局 API 并发保持 1。场景和单张表情交替推进，角色之间轮换。首张独立表情先用于实际质量检查；失败版本保留但不发布，修正后重新生成。队列在当前请求完成后重读 jobs.json；不会同时另开第二套生图队列。

创建 output/imagegen/media-packs/PAUSE 会让当前付费请求正常结束后暂停。删除该文件、确认旧 runner 已退出后，再运行相同 run.py 命令恢复。不能直接杀死正在生图的 CLI 子进程。已完整验证的文件会跳过；完整暂存图可恢复，避免重复付费。

默认每任务最多三次 CLI 调用；并发/429 连续三次、认证或额度问题会暂停队列。run-events.jsonl 只记录白名单任务元数据、时间、尺寸及散列，不保存原始供应商响应、环境变量或密钥。

## 文件位置

- 单张表情原稿：output/imagegen/media-packs/<characterId>/stickers-single/<reactionId>-r<N>.png
- 单张表情提示词：output/imagegen/media-packs/<characterId>/prompts/sticker-single-<reactionId>-r<N>.txt
- 场景原稿：output/imagegen/media-packs/<characterId>/images/<sceneId>.png
- 场景提示词：output/imagegen/media-packs/<characterId>/prompts/<sceneId>.txt
- 表情成品：public/media-packs/<characterId>/stickers/<reactionId>.webp
- 场景成品：public/media-packs/<characterId>/images/<sceneId>.webp
- 聚会成品：public/media-packs/groups/images/
- 实际可调用目录：public/media-packs/manifest.json

旧原稿、旧图集、原审核证据和批次前元数据均保留。旧大包不再列入新目录；不再使用的运行时文件归档到 output/imagegen/media-packs/runtime-before-curated-single-10-20261116/。历史文件不计入新的 10+10 验收数量。

## 逐张验收与发布

新表情必须检查角色身份、脸部、服饰、手的数量、掌指轮廓、腕臂连接、道具握持、中文文字、完整轮廓与白边；新场景必须检查人物一致、手部和道具接触、构图与光影。自然遮挡或正常 Q 版握拳不要求机械露出五指，但不接受额外手掌、融合手指或被画布截断的手。

看过并通过后，逐项批准：

    python scripts/media-packs/publish.py --approve-single character-dusk-star:hello
    python scripts/media-packs/publish.py --approve-scene character-dusk-star:breakfast

批准分别按完整源图 SHA-256 写入 reviewed-singles.json 与 reviewed-scenes.json。原稿变化后必须重新检查。新批次不接受 --approve-sheet，也不会回退到旧图集或另一批次的旧表情。生成完成但未验收的图片留在原稿目录，不进入会话调用目录。

单张表情失败时，把具体问题写入 status:repair 的审核记录后执行：

    python scripts/media-packs/sticker_repairs.py --audit .cache/hand-audit/curated-rejected.json --retry

只给失败项增加修订号；保留原稿供比较，继续使用独立角色/风格参考，不把失败原稿当作新图输入。不要把已通过的整包重复重试。

表情只对单张画布做完整轮廓归一化，保留文字、手部和饰品，输出带至少 24 像素白边的 480×480 WebP；不会切图集。原稿碰到画布边缘时拒绝发布。场景输出最长约 1200 像素。每项最多 140 KiB，符合现有 data URL 大小限制。表情 URL 的 ?v= 前 12 位成品散列用于刷新缓存。

publication-report.json 的 targets、counts、stickerRefinements、sceneReviews 和 complete 是当前进度依据。只有每个角色实际发布 10 图和 10 表情、所有当前源图均通过验收，complete 才为 true。提示词、任务数量或历史 980 张图集审核不代表新批次完成。

离线发布与持续刷新：

    python scripts/media-packs/publish.py --strict
    python scripts/media-packs/watch.py --watch

watcher 不调用 API，也不自动批准未检查的场景或表情；只发布存在且散列匹配的已批准成品。当前原稿生成、人工验收和实际发布是三个不同状态。

离线测试：

    python -m unittest discover -s scripts/media-packs -p "test_*.py"

## 服务端与构建

运行时读取已有成品，不调用生图 API。public/ 的静态成品随前端构建发布；后端可复制到独立目录，通过 MEDIA_PACK_DIRECTORY 指定（默认 ./media-packs）。管理员可在后台「素材」中添加图片和表情，独立保存在数据库，经过明确发布后动态合并进 /media-packs/manifest.json，不会被脚本重写覆盖。公开目录及已发布文件可匿名 GET/HEAD 读取，草稿预览和管理操作需要后台授权。详细设计与自行部署接入见 [ADMIN_MEDIA.md](ADMIN_MEDIA.md)。

网页与原生客户端在配置 VITE_API_BASE_URL 时均默认使用该 API 的域名，也可指定 VITE_MEDIA_PACK_BASE_URL；用户素材库的「刷新内置素材」可立即重新读取公共目录。本地修改不会自动部署到远端。脚本产出的静态素材需重新构建或同步目录；运行中的后台新发布素材随动态目录提供，无需为每张新增素材重建客户端。现有图片内容已由用户验收，本次功能开发不重复进行画面质量审核。
