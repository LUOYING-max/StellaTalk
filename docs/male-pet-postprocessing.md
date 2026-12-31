# 男性宠物图集离线后处理

`scripts/process-male-pet-atlases.py` 只执行本机抠像、归一化、检查和预览，不含图片 API 调用。生成任务和身份/风格参考来自 `output/imagegen/male-pets/jobs.json`；原稿由主会话单独生成并审核，脚本不修改这份任务清单。

```powershell
# 原稿存在并经主会话初步审核后，只生成 stage，不安装到应用
python scripts/process-male-pet-atlases.py --slug jiangshu

# 只读：重算源文件/提示词/参考/中间稿/stage/预览 hash，重放归一化及 alpha 检查
python scripts/process-male-pet-atlases.py --slug jiangshu --validate

# 主会话最终看过明暗底和动作后，才显式安装已验收的 stage
python scripts/process-male-pet-atlases.py --slug jiangshu --install
```

不指定 `--slug` 时只处理已到原稿，未到角色列入 `notProcessedPendingInput`，不会标记完成。`--validate` 不指定角色时只核验已有处理报告，未处理角色仍列为待处理。安装必须逐角色指定，不能批量绕过视觉验收。不同成品已存在时，另需 `--replace-installed` 明确替换；此选项不代表已完成人工验收。

抠像调用现有 imagegen skill 的 `remove_chroma_key.py`，不修改 helper。默认读取 `%USERPROFILE%/.codex/skills/.system/imagegen/scripts`，可用 `--skill-scripts` 指定已安装位置。龙骑士和精灵王子的色键固定为品红，其余为绿色；先检查原稿角落颜色符合指定色系，再以 helper 的 `--auto-key border` 识别实际底色，记录计划色与实际采样色。原稿可能出现近似纯色，例如旧女性原稿的绿色含轻微偏色，不能把其残留当成角色轮廓。

抠像保留 RGBA 中间稿，默认 soft matte 阈值为 16/96，开启 helper 的局部溢色清理，不模糊或收缩 alpha。`--alpha-floor` 默认 0，可明确指定经检查的低 alpha 噪声阈值；实际值记录在归一化报告中。脚本不按颜色批量删除金色配饰或表情符号，独立的非角色符号需另行获得精确位置并记录局部编辑。

可通过 `--overrides` 指定受审计的局部修正规则，默认 `output/imagegen/male-pets/cleanup-overrides.json`。每个角色必须匹配实际原稿 `sourceSha256`，否则拒绝执行。轻微渐变底色的修正规则先取明确空白区域的 RGB 范围，只去除与外边界连通、属于同一色键色系、落在样本范围且低 alpha 的背景残留，保留原始抠像稿，并输出逐像素删除遮罩及计数；不会仅通过抬高全图 alpha 阈值让格边检查通过。所有规则、实际颜色范围及最大删除 alpha 都进入报告。

若真实发梢跨过理想行界，可显式设置 `rowSplitY` 到确认全透明的水平行。两行使用同等透明 padding，保持原先 `y - row×原格高` 的局部坐标；核验处理前后 alpha 总和相等，不缩放、不逐帧居中、不裁掉发梢。原稿实际尺寸与重排后的临时格尺寸分别记录。`eraseRectangles` 只接受原稿坐标中的精确孤立符号框及原因，须验证框内图案四周透明，不允许裁断相连的人物。规则变化后原 stage 立即失效，须重新处理才可安装。

若法杖、剑或披风跨过理想列界，`columnSplitsByRow` 可逐行指定3个全透明分隔列。八帧补相同水平透明 padding，保留原先 `x - column×原格宽` 的局部坐标和alpha总和。骑士第二行分隔768改为784；法师第二行384改为383；刺客第三列线分别1151/1148；国王第二行384改为377。江述行界512改为500。所有调整均绑定原稿hash，在归一化前重放并检查，不改变人体或道具比例。

九位绿幕角色另按主会话审核确认的无有意绿色前提处理边缘溢色：原稿 `G-max(R,B)>4` 与七个源像素宽的alpha边缘相交，只把G替换为 `floor((R+B)/2)`，不动R、B或alpha；龙骑士与精灵王子用独立品红分支，保留有意绿色。处理像素数、遮罩hash及不变通道检查均记录在报告。

相邻符号可能侵入候选框，因此正式符号删除优先使用 `eraseComponents`：原稿坐标 `seed`、局部 `searchBox`、受审计的 `expectedBounds` / `expectedPixelCount` / `expectedPixelSha256`。只删除该种子连接到的独立 alpha 分量；连到手指、发梢或搜索边界时直接拒绝。实际范围、像素数或原图颜色/alpha散列变化也拒绝，绝不整框清空或全图清黄色。局部诊断只检查已审核候选附近，不自动扫描全图寻找所有金黄色物件。

实际返回尺寸原样记录，不把 1536×1024 强行拉伸成 1536×768。每张原稿须严格等分为 4×2；复用 `normalize-pet-atlas.py` 的384格、共同边界、同一等比缩小和固定偏移。需上采样、空格、重复可见帧、越格或不透明格边均拒绝。最终成品严格1536×768 RGBA，共同高度预算273、基线378。8个hash不同仅为技术检查，动作顺序、Q版风格、身份和脚底稳定仍须人眼验收。

输出位于 `output/imagegen/male-pets/`：

- `raw/`：已有真实原稿，脚本只读并保留。
- `keyed/`：抠像中间稿。
- `keyed/*-prepared-alpha.png`：经审计的局部清理/行重排后中间稿，原始抠像稿同时保留。
- `processed/`：待验收的1536×768成品。
- `reports/`：真实源尺寸、源/提示词/参考/中间稿/成品hash、工具hash、归一化参数、8帧非空/唯一/透明边检查及安装状态。
- `previews/`：独立明底、暗底、带动作标签的对照图和走动参考GIF。GIF仅作QA，四帧时长120/130/120/130ms、循环500ms，平均严格8fps；不会被应用加载。

```powershell
# 用已有女性真实原稿测试算法，隔离输出到.cache，绝不安装或冒充男性成品
python scripts/process-male-pet-atlases.py --slug jiangshu --qa-only --source output/imagegen/conversation-pets/character-dusk-star-source.png
python scripts/process-male-pet-atlases.py --slug jiangshu --qa-only --validate
```

`--qa-dir` 可指定仓库 `.cache` 内的其他隔离目录。`--source` 和 `--qa-dir` 仅允许与 `--qa-only --slug` 同用；QA报告明确标注 `qa-fixture-only-not-male-artwork`，并拒绝安装。正式安装仅复制已验证 stage 字节到任务指定的 `src/assets/pets/male-*-atlas.png`，不改 catalog。2026-11-19，主会话完成11位明暗底与删除遮罩视觉验收后，已逐个安装并将catalog切换为atlas；可版本控制的摘要见 `docs/male-pet-animation.json`。本地完整原稿、规则及明暗/清理总览保存在 `output/imagegen/male-pets/`。
