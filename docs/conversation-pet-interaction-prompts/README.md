# 人物宠物互动动作

2026-11-13 的新动作版本为每人两张 8 列 × 4 行图集：`character-*-interactions-v2.txt` 对应输入、思考、轻戳、开心；`character-*-gestures.txt` 对应招呼、亲近、困倦、微恼。每行包含 8 个独立姿势，每人 64 帧，旧版 16 帧保留用于加载失败回退。

新图继续使用已授权的 imagegen 技能原装 `image_gen.py edit`，模型 `gpt-image-2`、质量 `high`，请求 3072 × 1536；服务实际返回尺寸与最终处理结果以[生成清单](../../output/imagegen/conversation-pet-motion-v2/manifest.json)为准。输出均为 2048 × 1024 RGBA，256 px 透明格、可见人物高不超过 182 px；人物不放大。同尺寸原稿共用一次 64 帧缩放，实际返回尺寸不一致时按整张 32 帧图集分别校准到同一尺寸预算，禁止逐帧改变大小。新图使用鞋部锚点平移注册消除站姿网格漂移，每位人物的共用缩放与逐帧平移记录保存在同目录 `*-normalization.json`，其适用范围和与旧方法的区别见[互动说明](../conversation-pet-interactions.md)。

以下为原版四帧动作的生成记录，继续保留。

十个人物的原版互动图集首次导出为 512 × 512 RGBA，四列四行，每格 128 × 128；现已从保留原稿重新导出为 1536 × 1536，每格 384 × 384，提高放大显示时的清晰度。原有走路、站立、坐下、拖动和招手基础图也已重导为 1536 × 768，每格同为 384 px。人物显示比例不变，仅缩小原稿，不放大旧 PNG，参数和散列见[高清重导清单](../../output/imagegen/conversation-pet-legacy-hd/manifest.json)。这里保留实际发送给生图服务的提示词及首次处理记录，不包含密钥。2026-11-13 新增四位的参考、处理参数和全部路径见[生成记录](../conversation-pet-additional-characters.md)。

| 行（从 0 开始） | 动作     | 四帧内容                                             |
| --------------- | -------- | ---------------------------------------------------- |
| 0               | typing   | 专心看用户、指尖轻点、眨眼和小幅点头，首尾可循环     |
| 1               | thinking | 抬手托腮、歪头思考、轻眨眼和恢复，首尾可循环         |
| 2               | poke     | 轻微惊讶、抬手、害羞闭眼、温和恢复；后两帧可用于摸头 |
| 3               | happy    | 期待、抬手挥舞、笑着回应、放松恢复                   |

| 角色 | 提示词                                                                             | 运行素材                                                  |
| ---- | ---------------------------------------------------------------------------------- | --------------------------------------------------------- |
| 暮星 | [character-dusk-star-interactions.txt](character-dusk-star-interactions.txt)       | `src/assets/pets/character-dusk-star-interactions.png`    |
| 蓝汐 | [character-tide-maid-interactions.txt](character-tide-maid-interactions.txt)       | `src/assets/pets/character-tide-maid-interactions.png`    |
| 紫晶 | [character-crystal-cat-interactions.txt](character-crystal-cat-interactions.txt)   | `src/assets/pets/character-crystal-cat-interactions.png`  |
| 霜珑 | [character-frost-dragon-interactions.txt](character-frost-dragon-interactions.txt) | `src/assets/pets/character-frost-dragon-interactions.png` |
| 绯月 | [character-crimson-moon-interactions.txt](character-crimson-moon-interactions.txt) | `src/assets/pets/character-crimson-moon-interactions.png` |
| 雪铃 | [character-snowbell-interactions.txt](character-snowbell-interactions.txt)         | `src/assets/pets/character-snowbell-interactions.png`     |
| 银祈 | [character-silver-cross-interactions.txt](character-silver-cross-interactions.txt) | `src/assets/pets/character-silver-cross-interactions.png` |
| 青蔷 | [character-jade-rose-interactions.txt](character-jade-rose-interactions.txt) | `src/assets/pets/character-jade-rose-interactions.png` |
| 琥珀 | [character-amber-bloom-interactions.txt](character-amber-bloom-interactions.txt) | `src/assets/pets/character-amber-bloom-interactions.png` |
| 赤璃 | [character-ruby-hood-interactions.txt](character-ruby-hood-interactions.txt) | `src/assets/pets/character-ruby-hood-interactions.png` |

使用用户已授权的 imagegen fallback CLI：`image_gen.py edit`、模型 `gpt-image-2`、地址 `[configured image endpoint]`、请求尺寸 `1536x1536`、质量 `high`。实际输出按四列四行处理，不依赖服务在运行时生成图片。

最初六份最终原稿实际均为 1536 × 1536，每个源格为 384 × 384。16 帧在浅、深背景分别检查后，通过了非空帧、透明边界、四行四列和共同高度检查；每人 16 格均为独立画面。这六位的最终共同动作范围与固定偏移如下，新增四位的参数见各自生成清单：

| 角色 | 共同动作范围 | 每格固定偏移 |
| ---- | ------------ | ------------ |
| 暮星 | 73 × 91 px   | `(27, 35)`   |
| 蓝汐 | 61 × 91 px   | `(33, 35)`   |
| 紫晶 | 68 × 91 px   | `(30, 35)`   |
| 霜珑 | 70 × 91 px   | `(29, 35)`   |
| 绯月 | 81 × 91 px   | `(23, 35)`   |
| 雪铃 | 72 × 91 px   | `(28, 35)`   |

每人的参考图从原有生成原稿的站立格提取完整 alpha 角色，再等比放在 1024 × 1024 的绿底参考图中央，人物高 720 px，上下各留 152 px。这张单人图只用于锁定身份、服装和画风，避免模型复制旧图集的八格排布。参考副本保存在忽略目录 `.cache/pet-interaction-generation/references/`，来源仍是用户提供的角色设计。

原稿采用纯绿底；使用 imagegen 自带 `remove_chroma_key.py` 的自动边缘取样、软蒙版、16/96 阈值和溢色清理提取 alpha。随后使用 [normalize-pet-interactions.py](../../scripts/normalize-pet-interactions.py)，对 16 帧统一取 alpha 边界、统一等比缩放和固定偏移，将共同动作范围限制为高 91 px、宽不超过 121 px、底部基线 126。源格可为矩形，人物不会被拉伸；不逐帧居中或独立改变大小。脚本只会沿透明列/行修正邻格分界，并保留原始网格锚点；源图外沿存在裁切时直接拒绝。

暮星第一次原稿的末行鞋底触及画布底边，未用于应用。调整为单人物参考并强化格内留白后重新生成，其余角色使用相同的最终规格。被拒原稿保留在本地生成目录，便于追溯。

生成原稿与 alpha 中间文件保存在 `output/imagegen/conversation-pet-interactions/`，该目录的 `.gitignore` 仅忽略 `*-source.png` 与 `*-alpha.png`。应用只引用 `src/assets/pets/` 下的最终图集。按需加载与实际显示尺寸由会话宠物组件负责，人物现使用 160／184／200 CSS px；Pusheen 保留 56／64／72 CSS px。

处理命令示例：

```powershell
python '%USERPROFILE%\.codex\skills\.system\imagegen\scripts\remove_chroma_key.py' --input output/imagegen/conversation-pet-interactions/character-dusk-star-interactions-source.png --out output/imagegen/conversation-pet-interactions/character-dusk-star-interactions-alpha.png --auto-key border --soft-matte --transparent-threshold 16 --opaque-threshold 96 --spill-cleanup
python scripts/normalize-pet-interactions.py output/imagegen/conversation-pet-interactions/character-dusk-star-interactions-alpha.png src/assets/pets/character-dusk-star-interactions.png --preview .cache/petdex-import/character-dusk-star-interactions-preview.png --report .cache/petdex-import/character-dusk-star-interactions-report.json
```

## 八帧连续动作与扩充手势

本轮已完成并验收十位角色的全部 20 张新图集，共 640 帧，使用用户授权的 imagegen CLI、`gpt-image-2`、`high` 质量和既有 API 地址。每位角色有两张新的 8 列 × 4 行图集，单格 256 × 256，最终整图 2048 × 1024 RGBA。每行是八张新绘的连续动作帧，每位共 64 帧，保留原有基础及四帧互动图作为加载失败回退。

| 图集后缀 | 第 0 行 | 第 1 行 | 第 2 行 | 第 3 行 |
| --- | --- | --- | --- | --- |
| `interactions-v2` | typing：倾听、指尖轻点 | thinking：抬手、托腮思考 | poke：惊讶、害羞、恢复 | happy：开心、轻跃、恢复 |
| `gestures` | greet：抬手招呼 | cuddle：展开手臂、亲近 | sleepy：眨眼、掩嘴打哈欠 | pout：轻微鼓脸、释然 |

| 角色 | A 图实际提示词 | B 图实际提示词 |
| --- | --- | --- |
| 暮星 | [A](character-dusk-star-interactions-v2.txt) | [B](character-dusk-star-gestures.txt) |
| 蓝汐 | [A](character-tide-maid-interactions-v2.txt) | [B](character-tide-maid-gestures.txt) |
| 紫晶 | [A](character-crystal-cat-interactions-v2.txt) | [B](character-crystal-cat-gestures.txt) |
| 霜珑 | [A](character-frost-dragon-interactions-v2.txt) | [B](character-frost-dragon-gestures.txt) |
| 绯月 | [A](character-crimson-moon-interactions-v2.txt) | [B](character-crimson-moon-gestures.txt) |
| 雪铃 | [A](character-snowbell-interactions-v2.txt) | [B](character-snowbell-gestures.txt) |
| 银祈 | [A](character-silver-cross-interactions-v2.txt) | [B](character-silver-cross-gestures.txt) |
| 青蔷 | [A](character-jade-rose-interactions-v2.txt) | [B](character-jade-rose-gestures.txt) |
| 琥珀 | [A](character-amber-bloom-interactions-v2.txt) | [B](character-amber-bloom-gestures.txt) |
| 赤璃 | [A](character-ruby-hood-interactions-v2.txt) | [B](character-ruby-hood-gestures.txt) |

初次请求使用单人完整角色参考，仅锁定脸、发型、服装与画风，不把旧图集排布作为生成模板，请求尺寸为 3072 × 1536。绯月 B 两个初稿分别因裁边、错误的 7 列 × 3 行排布被拒，最终修正版额外使用原 32 格图作为布局参考，保留单人身份参考，请求改为 3072 × 2048。服务实际返回尺寸逐张记录在[清单](../../output/imagegen/conversation-pet-motion-v2/manifest.json)，不能把请求尺寸当作真实分辨率。矩形源格按实际像素切分，不拉伸人物。运行图的角色共同高度最多 182 px、基线 252，与旧图的 91／126 保持相同比例。所有已处理角色均经缩小进入最终透明格，没有放大源图冒充高清。

新图的站立动作使用**脚部注册平移**修正模型生成时的网格位置误差：从每格中央下部的不透明鞋部获取锚点，平移完整画面固定脚底，不按头发、手臂或整个轮廓的重心居中；保留身体倾斜和手臂表情。两张同尺寸原稿先合并，64 帧使用一个共同等比缩放；不同返回像素密度的两张图各用一个整图缩放并匹配相同高度预算，逐帧不单独缩放。完整源锚点、平移、透明分界、真实尺寸及散列记录于 `*-normalization.json`。该注册不应用于旧走路图。

青蔷继续用洋红底以保留绿眼与丝带。其余使用绿底；对于没有绿色设计细节的角色，仅对 alpha 边缘的绿色溢色做颜色修正，保留 alpha 与发丝。绯月、琥珀、赤璃的暖色卷发还会使用原稿中绿色超出红蓝最大值 4 的像素与 7 源像素边带交集，把 G 校正为 `(R+B)/2`，保留 R／B／alpha；这六张图修色前后的 alpha SHA-256 完全一致。绿色、青蓝色设计的角色不作这项去绿色修正。处理时会拒绝裁切外边缘、找不到透明分界、空帧、相同帧和最终非透明格边。绯月 B 的裁边及错误网格初稿保留于本地 `*-rejected-edge-*`、`*-rejected-grid-*`，对应提示词也单独归档。

生成仍仅通过技能自带 `image_gen.py edit`，处理脚本不调用 API。后处理可复现：

```powershell
python scripts/process-pet-motion.py character-dusk-star
```

这会复用 `output/imagegen/conversation-pet-motion-v2/` 中的原稿和已去底中间件，将最终 A／B 写入 `src/assets/pets/`，更新每人归一化报告和总清单，浅深背景接触图写入 `.cache/pet-motion-v2/`。技能安装位置不同可传 `--skill-scripts`。默认 `normalize-pet-interactions.py` 的旧 4 × 4／128 格行为保持兼容；新图通过 `--columns 8 --rows 8 --cell-size 256 --registration feet` 等价处理联合原稿。
