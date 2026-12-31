# 四个新增会话宠物：生成与接入记录

2026-11-13，根据用户附件 2–5 的单人三视图生成银祈、青蔷、琥珀、赤璃，并接入会话宠物选择和互动逻辑。用户明确确认使用 API/CLI 后，调用 imagegen 技能的 `image_gen.py edit`，模型 `gpt-image-2`，质量 `high`，通过项目此前使用的 `[configured image endpoint]` 服务生成。没有修改技能 CLI，也没有使用手绘占位图替代生成素材。显示名仅用于应用内区分角色。

每位人物包含独立的八帧基础图集和十六帧互动图集，四位共八张运行素材、96 帧。运行时仅加载本地 PNG，不调用生图服务。

## 角色、参考和实际提示词

| 附件 | 显示名 | 稳定 ID | 原始参考文件名 | 主要身份特征 | 基础提示词 | 互动提示词 |
| --- | --- | --- | --- | --- | --- | --- |
| 2 | 银祈 | `character-silver-cross` | `2fcc2f2214d15d9fcc6272841cbe4f2d.jpg` | 银紫长发、黑色十字光环、黑白露肩夹克、不对称长袜 | [八帧](conversation-pet-prompts/character-silver-cross.txt) | [十六帧](conversation-pet-interaction-prompts/character-silver-cross-interactions.txt) |
| 3 | 青蔷 | `character-jade-rose` | `8cd0f052376cccf03cdb990dd1da9b13.jpg` | 银白长发、绿眼、黑玫瑰与绿丝带、黑白服装和银链 | [八帧](conversation-pet-prompts/character-jade-rose.txt) | [十六帧](conversation-pet-interaction-prompts/character-jade-rose-interactions.txt) |
| 4 | 琥珀 | `character-amber-bloom` | `e91e7c8e6a8a50c69bfc468f05b6bc90.jpg` | 橙色长卷发、奶油色花纹蕾丝裙、黑色束腰、不对称袜装 | [八帧](conversation-pet-prompts/character-amber-bloom.txt) | [十六帧](conversation-pet-interaction-prompts/character-amber-bloom-interactions.txt) |
| 5 | 赤璃 | `character-ruby-hood` | `4fdefaff2f1dba10ace8763199787ab0.jpg` | 深棕长发、红眼、红黑连帽夹克、黑色连裤袜、红色高帮鞋 | [八帧](conversation-pet-prompts/character-ruby-hood.txt) | [十六帧](conversation-pet-interaction-prompts/character-ruby-hood-interactions.txt) |

三视图本地副本保存在忽略目录 `.cache/petdex-import/character-references/`，依次为 `07-silver-cross.jpg`、`08-jade-rose.jpg`、`09-amber-bloom.jpg`、`10-ruby-hood.jpg`。基础图集的 Image 1 是对应的单人三视图；Image 2 是既有暮星原稿 `output/imagegen/conversation-pets/character-dusk-star-source.png`，只用于 Q 版画风、比例和图集排布参考。

互动请求使用从各自新基础原稿 `idle` 格提取的完整人物，等比放入 1024 × 1024 单人参考图，人物高 720 px。参考图保存在 `output/imagegen/conversation-pet-interactions/character-<slug>-reference-source.png`。不把八格排布作为互动参考，以免模型复制旧网格。

## 最终运行素材

| 角色 | 基础图集（1536 × 768 RGBA） | 互动图集（1536 × 1536 RGBA） |
| --- | --- | --- |
| 银祈 | [character-silver-cross.png](../src/assets/pets/character-silver-cross.png) | [character-silver-cross-interactions.png](../src/assets/pets/character-silver-cross-interactions.png) |
| 青蔷 | [character-jade-rose.png](../src/assets/pets/character-jade-rose.png) | [character-jade-rose-interactions.png](../src/assets/pets/character-jade-rose-interactions.png) |
| 琥珀 | [character-amber-bloom.png](../src/assets/pets/character-amber-bloom.png) | [character-amber-bloom-interactions.png](../src/assets/pets/character-amber-bloom-interactions.png) |
| 赤璃 | [character-ruby-hood.png](../src/assets/pets/character-ruby-hood.png) | [character-ruby-hood-interactions.png](../src/assets/pets/character-ruby-hood-interactions.png) |

四位站姿预览：[additional-characters-preview.png](../output/imagegen/conversation-pets/additional-characters-preview.png)。原稿尺寸、源文件及最终素材的 SHA-256、归一化范围和参数另见[生成清单](../output/imagegen/conversation-pets/additional-character-manifest.json)。

基础图集为 4 列 × 2 行：第一行四个连续朝右走动帧，第二行为 `idle`、`sit`、`drag`、`react`。请求原稿 1536 × 768，实际服务返回 1536 × 1024，按实际 384 × 512 矩形源格处理，不拉伸成正方形。互动图集为 4 列 × 4 行，实际原稿 1536 × 1536，四行分别是 `typing`、`thinking`、`poke`、`happy`。

首次导出单格为 128 × 128 px，随后已从相同保留原稿重新导出为 384 × 384 px，提升放大显示时的清晰度。每张图集使用全帧共同 alpha 边界、同一等比缩放和固定偏移，当前共同动作范围高度预算 273 px、底部基线 378 px，不逐帧单独缩放或重新居中。屏幕显示沿用现有的 160／184／200 CSS px 人物框，窄小消息区自动限制位置和大小。角色预览、选框收起、开关、会话保存和备份恢复都沿用已有逻辑。当前像素尺寸、参数和散列另见[高清重导清单](../output/imagegen/conversation-pet-legacy-hd/manifest.json)。

## 去底、归一化与检查

银祈、琥珀、赤璃使用绿色 `#00FF00` 背景；青蔷使用品红 `#FF00FF`，保护绿眼与绿色丝带。统一通过技能自带的 `remove_chroma_key.py` 从画布边缘自动采样键色，软蒙版阈值为 16／96 并清理溢色，不能给青蔷硬编码绿色去底。浅底和深底接触图分别检查发丝、衣边、绿色配饰和透明边界。

基础图集使用 `scripts/normalize-pet-atlas.py`；互动图集使用 `scripts/normalize-pet-interactions.py`。基础青蔷的画布底角有低透明背景残留，使用 `--alpha-floor 15`；互动青蔷同类残留使用 `--alpha-floor 24`，其余使用 `--alpha-floor 9`。这些选项只丢弃低 alpha 的去底残留，不改变人物颜色。

当前高清重导直接运行 `python scripts/process-pet-legacy-hd.py`，复用原稿和透明中间图，不调用生图服务。以下为首次 128 px 处理命令留档（在项目根目录，`$petSlug` 替换为四个角色 slug）：

```powershell
$imageSkill = '%USERPROFILE%\.codex\skills\.system\imagegen\scripts'
$petSlug = 'silver-cross'
python "$imageSkill/remove_chroma_key.py" --input "output/imagegen/conversation-pets/character-$petSlug-source.png" --out "output/imagegen/conversation-pets/character-$petSlug-alpha.png" --auto-key border --soft-matte --transparent-threshold 16 --opaque-threshold 96 --spill-cleanup
python scripts/normalize-pet-atlas.py "output/imagegen/conversation-pets/character-$petSlug-alpha.png" "src/assets/pets/character-$petSlug.png" --alpha-floor 9 --preview ".cache/petdex-import/character-$petSlug-preview.png"
python "$imageSkill/remove_chroma_key.py" --input "output/imagegen/conversation-pet-interactions/character-$petSlug-interactions-source.png" --out "output/imagegen/conversation-pet-interactions/character-$petSlug-interactions-alpha.png" --auto-key border --soft-matte --transparent-threshold 16 --opaque-threshold 96 --spill-cleanup
python scripts/normalize-pet-interactions.py "output/imagegen/conversation-pet-interactions/character-$petSlug-interactions-alpha.png" "src/assets/pets/character-$petSlug-interactions.png" --alpha-floor 9 --preview ".cache/petdex-import/character-$petSlug-interactions-preview.png" --report ".cache/petdex-import/character-$petSlug-interactions-report.json"
```

青蔷执行时分别将基础和互动的 alpha floor 改为 15、24。四份基础归一化记录和互动记录保存在 `.cache/petdex-import/character-<slug>[-interactions]-report.json`，生成清单保留了交付版本的实际参数。

琥珀第一版互动原稿出现逐列向左漂移，虽然没有裁切，也不用于最终交付。保留[第一版提示词](conversation-pet-interaction-prompts/character-amber-bloom-interactions-rejected-grid.txt)和本地 `*-rejected-grid-source.png`，随后仅强化固定列中心和脚基线的注册要求重新生成，没有通过逐帧居中掩盖漂移。

默认官方接口连接超时后，沿用项目原有图片服务；第一轮四请求同时执行触及服务并发限制，未成功的琥珀基础请求在降低并发后重试。没有切换图像模型。原稿、alpha 和单人参考留在上述 `output/imagegen/` 目录，符合各目录现有 ignore 规则；应用不依赖这些中间文件。
