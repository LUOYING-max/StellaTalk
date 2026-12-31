# 人物会话宠物生成记录

六位人物的八帧图集已完成生成、去绿幕和尺寸归一化，运行素材保存于 `src/assets/pets/character-*.png`。本次根据用户授权，通过 imagegen 的 fallback CLI 调用 `[configured image endpoint]`，使用 `gpt-image-2` 模型生成。下文保留角色设计依据、实际运行提示词与后处理记录；显示名用于应用内区分角色，不代表参考图已有官方名称。

六份人物素材均重新绘制了八个动作帧，并非直接裁切用户的三视图。首次导出每份图集为 512 × 256 RGBA PNG、每格 128 × 128 px，人物八帧共同动作范围按 91 px 可见高度归一化。2026-11-13 调整显示尺寸：人物触摸框改为 160、184、200 CSS px，Pusheen 保留 56、64、72 CSS px。

随后针对放大显示后的模糊问题，十位人物的旧基础与旧互动均从保留原稿重新导出为每格 384 × 384 px：基础图集现为 1536 × 768，旧互动为 1536 × 1536。共同高度预算为 273 px、基线 378 px，保持原有显示比例和网格锚点；人物仅缩小，没有放大旧 PNG。使用 `python scripts/process-pet-legacy-hd.py` 可复现，实际尺寸、参数、散列与验收状态见[高清重导清单](../output/imagegen/conversation-pet-legacy-hd/manifest.json)。下文 128 px 导出命令、设计提示词和尺寸表保留为首次处理的历史记录。

2026-11-13 另新增银祈、青蔷、琥珀、赤璃四位人物，各有八帧基础图集和十六帧专属互动图集。实际参考、提示词、运行素材与后处理记录见[新增四位人物](conversation-pet-additional-characters.md)；下文六位的生成历史保持原样。

## 参考与角色对应

参考图已复制至忽略目录 `.cache/petdex-import/character-references/`。该目录仅用于本次设计和生成输入，不是运行时依赖。实际生成暮星时只传入她的单人三视图；余下五位各传入对应的单人三视图作为身份和服装依据，再传入首张暮星原稿 `character-dusk-star-source.png` 作为画风与图集排布参考。合照 `group-reference.png` 只用于前期人工比较，未作为本次实际生成输入。

| 显示名 | 稳定 ID                  | 本地参考副本          | 用户原图文件名                         | 身份特征                                                                                                                               |
| ------ | ------------------------ | --------------------- | -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| 暮星   | `character-dusk-star`    | `01-dusk-star.png`    | `37adce3e1748bcead5b445c05bb1aa13.png` | 灰粉色长卷发、玫瑰色眼睛、金铜星形发饰和领饰、黑色露肩短披肩、白色宽袖衬衣、黑色百褶短裙、黑色短靴、垂坠星饰。                         |
| 蓝汐   | `character-tide-maid`    | `02-tide-maid.png`    | `022eb614894b86cf66748a78a90457b7.png` | 深蓝至浅蓝渐变长卷发、蓝眼睛、弧形呆毛、白色女仆发箍、蓝白女仆裙和鲸鱼图案围裙、背后白色蝴蝶结、白色长袜、蓝色鞋、深蓝鲸尾。           |
| 紫晶   | `character-crystal-cat`  | `03-crystal-cat.png`  | `e3cb5f4d27c801981f953c7914c0ccfe.png` | 淡紫长卷发、紫眼睛、猫耳和猫尾、蓝紫棱晶星形发饰、银白与紫色晶体层叠短裙、黑色腰带与袖带、紫白短靴。                                   |
| 霜珑   | `character-frost-dragon` | `04-frost-dragon.png` | `0336dccf33251fa674f0f3fdab92f045.png` | 银白长卷发、浅紫眼睛、成对弯曲龙角、尖耳、白银花结配饰、白色立领长裙、薄紫龙翼、白色鳞片龙尾。                                         |
| 绯月   | `character-crimson-moon` | `05-crimson-moon.png` | `9b80444de4d6549cafdaa4461a0c693d.png` | 金色长卷双马尾、蓝眼睛、黑色蝴蝶结与蝙蝠翼发饰、小型黑金月冠、尖耳、酒红立领、黑金纹饰的不对称长裙、酒红裙衬、黑袜黑鞋。               |
| 雪铃   | `character-snowbell`     | `06-snowbell.png`     | `dee1898ee95a1b9262de7bc0e7c31138.png` | 冰蓝银白长卷发、浅蓝眼睛、白色褶边发箍和深蓝蝴蝶结、深蓝月纹短披肩、白色衬衣、深蓝束腰马甲、浅色层叠短裙、银色链饰、白色长袜、深蓝鞋。 |

六人均按参考保持同一身份；不混用相似的蓝发角色服装，尤其区分蓝汐的鲸鱼围裙与鲸尾、雪铃的月纹披肩与深蓝束腰。

## 实际生成与提示词存档

实际运行采用纯绿 `#00FF00` 背景以便统一提取 alpha，通过 fallback CLI 的 `image_gen.py edit` 命令传入参考图。命令未显式传入 `--api-mode`，使用默认 Images API 的 `/images/edits` 接口。请求尺寸为 1536 × 768 px；服务实际返回的六份原稿均为 1536 × 1024 px，仍保持 4 列 × 2 行，因此按 384 × 512 px 的矩形源格处理。运行时不请求生成服务，应用只加载归一化后的本地图集。

以下六份提示词由 `tmp/imagegen/` 中本次实际运行的文件逐字节归档，保存前后 SHA-256 一致，包含实际绿幕、参考图和尺寸要求。文档后面的透明背景提示词属于最初设计稿，两者用途不同。

| 人物 | 最终图集                     | 实际运行提示词                                                                    | 实际参考输入                  |
| ---- | ---------------------------- | --------------------------------------------------------------------------------- | ----------------------------- |
| 暮星 | `character-dusk-star.png`    | [character-dusk-star.txt](conversation-pet-prompts/character-dusk-star.txt)       | 暮星单人三视图                |
| 蓝汐 | `character-tide-maid.png`    | [character-tide-maid.txt](conversation-pet-prompts/character-tide-maid.txt)       | 蓝汐单人三视图 + 暮星生成原稿 |
| 紫晶 | `character-crystal-cat.png`  | [character-crystal-cat.txt](conversation-pet-prompts/character-crystal-cat.txt)   | 紫晶单人三视图 + 暮星生成原稿 |
| 霜珑 | `character-frost-dragon.png` | [character-frost-dragon.txt](conversation-pet-prompts/character-frost-dragon.txt) | 霜珑单人三视图 + 暮星生成原稿 |
| 绯月 | `character-crimson-moon.png` | [character-crimson-moon.txt](conversation-pet-prompts/character-crimson-moon.txt) | 绯月单人三视图 + 暮星生成原稿 |
| 雪铃 | `character-snowbell.png`     | [character-snowbell.txt](conversation-pet-prompts/character-snowbell.txt)         | 雪铃单人三视图 + 暮星生成原稿 |

## 统一图集与显示规格

| 项目         | 约定                                                                                                                                                                                                      |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 最终文件     | 每角色独立 RGBA PNG，512 × 256 px。原稿须等分为 4 列 × 2 行，源格可为矩形或正方形；例如 1536 × 768 原稿对应 384 × 384 格，1536 × 1024 原稿对应 384 × 512 格。按实际源格裁切并等比缩放，不能强行拉伸原稿。 |
| 排列         | 4 列 × 2 行，严格等分，无格线、标签、外边框或额外间隙；最终每格 128 × 128 px。                                                                                                                            |
| 第一行       | 四帧朝屏幕右方的连续走动：左脚接触、经过姿态、右脚接触、经过姿态，脚序和重心组成可循环的步态。左行由现有渲染镜像处理。                                                                                    |
| 第二行       | 第 1 格 `idle` 自然站立，第 2 格 `sit` 放松坐下，第 3 格 `drag` 被提起时的轻微悬空姿态，第 4 格 `react` 轻点后的友好回应。                                                                                |
| 人物比例     | 六人统一 Q 版约三头身，完整身体；保持参考图可识别的发色、眼色、服装主色、耳角尾翼和标志性配饰。                                                                                                           |
| 线条和上色   | 清晰细轮廓、干净的日式 Q 版平涂加柔和二级阴影；保留轮廓和主要色块，细碎刺绣概括成少量可读纹样。                                                                                                           |
| 摄影与尺度   | 正交感的平视全身视角，不改变相机、镜头或绘制尺度；四个走动帧统一朝右的三分之四侧面，其余动作可朝正面三分之四。                                                                                            |
| 透明背景     | 需要真实 alpha；不把白底、棋盘格、底板或投影烘焙进图片。地面阴影由现有组件绘制。                                                                                                                          |
| 组边界与缩放 | 每角色先计算八帧共同的非透明边界框，再使用同一等比缩放和固定偏移。禁止逐帧独立放大、居中或拉伸。角色八帧的整体可见高度目标 91 px，整体宽度不超过 121 px。                                                 |
| 基线         | 128 px 单格的共同底部基线为 `y = 126`，站立时头顶大致位于 `y = 35`；长发、裙摆、耳角、尾翼必须容纳在共同边界内。坐姿和拖动态可自然变矮或抬脚，不能为追求贴底而改变人物大小。                              |
| 尺寸参照     | 现有 Pusheen 坐姿 alpha 范围为 `(21, 35, 98, 126)`，可见高度 91 px。人物图集保留相同归一化标准，实际渲染使用更大的触摸框，让服饰和表情可辨认。                                                              |

消息区宽度与人物触摸框由 `src/core/pet/geometry.ts` 决定，以消息区实际宽度而非整屏宽度判定：

| 消息区宽度        | 触摸框边长 | 91 px 可见高度折算 |
| ----------------- | ---------- | ------------------ |
| 小于 360 CSS px   | 160 CSS px | 约 113.8 CSS px    |
| 360 至 719 CSS px | 184 CSS px | 约 130.8 CSS px    |
| 至少 720 CSS px   | 200 CSS px | 约 142.2 CSS px    |

表中的可见高度为八帧共同动作范围折算，坐姿会自然矮一些。键盘或小窗口压缩消息区时，人物触摸框自动限制在消息区宽高减去两侧各 8 px 的范围内。所有角色继续受消息区边界和最小 160 × 160 px 可见区域限制；不越过标题栏或输入区，不为人物宠物扩大消息区留白。选择页的人物预览按 104 CSS px 源格缩放，放入最高 88 CSS px 的预览窗，仅裁去共同透明留白，让窄屏三列也能看清人物。静止、减少动态、后台暂停、拖动与轻点的行为继续使用现有组件，不为人物另起动画引擎。

当前角色列表移除了奶茶水獭、纸箱猫、字节兔、冰淇淋和小微波炉，保留 Pusheen 和十个人物（原有六位及新增四位）。旧会话启动时及旧备份校验时，将这些已移除角色回退到 Pusheen，保持原有开关状态与聊天内容。

## 动作个性

| 人物 | 走动                                 | `idle` / `sit`                                       | `drag` / `react`                                                                   |
| ---- | ------------------------------------ | ---------------------------------------------------- | ---------------------------------------------------------------------------------- |
| 暮星 | 缓慢小步，长发和披肩轻微滞后。       | 安静站立；收拢裙摆坐下，双手放在膝前。               | 双手微张、惊讶但平静；小幅举手，柔和微笑。星饰始终是原有饰物，不增加满屏粒子。     |
| 蓝汐 | 轻快小步，鲸尾自然反向摆动。         | 双手在围裙前交叠；尾巴收在身侧的端正坐姿。           | 抬脚、鲸尾轻卷；一手在脸侧招呼、友好微笑。鲸尾必须与身体连接。                     |
| 紫晶 | 灵巧轻步，猫尾做小幅平衡。           | 猫耳竖起，双手放松；猫尾绕至身旁的坐姿。             | 双手轻轻抬起、耳朵向外偏；一手作猫爪式招呼、眯眼笑。保留猫耳，不增加额外宠物。     |
| 霜珑 | 沉稳的小步，裙摆与尾巴轻轻跟随。     | 双手自然交叠；长裙收拢坐下，尾巴盘在身侧，双翼略收。 | 双翼略展开保持平衡；小幅抬手问候、温和微笑。翼展受格子边界约束，不靠缩小人物补救。 |
| 绯月 | 自信轻步，双马尾和不对称裙摆微摆。   | 一手轻扶裙边；端正坐下、裙摆向身侧收拢。             | 双手抬起保持平衡、短暂惊讶；俏皮挥手和眨眼。原有蝙蝠翼是发饰，不扩展成新大翅膀。   |
| 雪铃 | 轻而整齐的小步，披肩和卷发小幅摆动。 | 双手轻合、安静站立；整理短裙的端坐姿。               | 双手略张、鞋尖轻抬；一手小幅招呼、含蓄微笑。月纹披肩保持同款，不换成女仆围裙。     |

## 原始设计提示词（理想透明输出）

本节保留前期设计使用的理想透明输出提示词，供追溯设计意图；它们不是本次实际提交给服务的提示词。原设计以单人三视图为输入图 1、合照为输入图 2；实际执行改为上节存档的绿幕版本，暮星只用单人图，其余五位使用对应单人图与暮星生成原稿。提示词中的“八次出现”指同一角色的八个动画帧。

### 暮星 / `character-dusk-star`

```text
Use case: stylized-concept
Asset type: production animation sprite atlas for a tiny chat companion.
Primary request: create exactly eight newly drawn animation frames of the SAME female fantasy character from Image 1, in one clean 4-column by 2-row sprite sheet on a genuinely transparent background. Image 1 is the identity and costume reference; Image 2 is a supporting cast/style reference only. Do not reproduce the reference turnarounds, group, measurement chart, or white background.
Identity invariants: preserve her long softly wavy dusty rose/ash-pink hair, rose eyes, copper-gold star hair ornament on the same side as the reference, star collar ornament, black off-shoulder short capelet with fine gold star accents, white puff-sleeve blouse, black pleated short skirt with hanging star charms, and black ankle boots. Preserve these features in every frame, simplifying tiny trim for readability without redesigning the outfit. No ears, horns, wings, tails, props, or new accessories.
Style: polished Japanese chibi illustration, consistently about three heads tall, readable rounded face, clean delicate dark outline, flat color blocks with restrained soft cel shadows, harmonious muted rose/black/ivory/gold palette. Match the same line weight, head-to-body ratio, lighting, and finish across all eight frames. Keep the figure fully visible, with a compact silhouette suited to a 56–72 CSS pixel display.
Layout: one landscape canvas with exactly four equal cells across and two down; source cells may be rectangular or square, no gutters. Row 1 from left to right: four sequential, loopable walking poses facing screen right in a fixed three-quarter side view: left-foot contact, passing pose, right-foot contact, passing pose. Gentle small steps; the long hair and cape follow the movement subtly. Row 2 from left to right: relaxed standing idle; calm seated pose with skirt gathered and hands near knees; a gently lifted drag pose with feet slightly raised and hands balancing; friendly small wave with a quiet smile.
Registration: fixed orthographic-like eye-level camera, identical drawing scale and center anchor in every cell, common floor baseline near the bottom, generous transparent headroom. Confine hair, boots, cape and all ornaments within each cell. Keep one consistent three-head-tall anatomy; do not resize the seated frame to fill its cell. Reserve motion room so final normalization can fit the common eight-frame silhouette to 91 pixels tall within each 128-pixel cell.
Constraints: actual transparent alpha, no ground plane, no baked-in shadow, no text, numbers, labels, grid lines, borders, logos or watermark. Exactly one complete instance of this character per cell; no crops, extra limbs, costume drift, duplicated static poses, tilted camera, blur, glossy 3D rendering, or unrelated effects.
```

### 蓝汐 / `character-tide-maid`

```text
Use case: stylized-concept
Asset type: production animation sprite atlas for a tiny chat companion.
Primary request: create exactly eight newly drawn animation frames of the SAME blue-haired whale-tailed female character from Image 1, in one exact 4-column by 2-row sprite sheet on a genuinely transparent background. Image 1 is the identity and costume reference; Image 2 is a supporting cast/style reference only. Do not reproduce the reference turnarounds, other people, measurement chart, or white background.
Identity invariants: preserve her long wavy deep-blue-to-light-blue hair, blue eyes, curved hair tuft, white frilled maid headband with blue bows, navy-and-white maid dress, white apron carrying the small blue whale motif, white back bow, white thigh-high stockings, blue strap shoes, and one attached navy whale tail with a pale scalloped underside. Preserve the tail's whale shape and the same costume in every frame. Do not confuse her with the ice-blue character wearing a moon cape and waistcoat. No new props or accessories.
Style: polished Japanese chibi illustration, consistently about three heads tall, readable rounded face, clean delicate dark outline, flat color blocks with restrained soft cel shadows, harmonious deep-blue/pale-blue/white palette. Match line weight, head-to-body ratio, lighting, and finish across every frame. Full body visible, with large readable eyes and a compact silhouette suited to a 56–72 CSS pixel display.
Layout: one landscape canvas with four equal cells across and two down; source cells may be rectangular or square, no gutters. Row 1 left to right: four sequential, loopable walking poses facing screen right in a fixed three-quarter side view: left-foot contact, passing pose, right-foot contact, passing pose. Small lively steps; whale tail counter-swings gently while remaining attached. Row 2 left to right: standing idle with hands neatly folded at the apron; tidy seated pose with tail tucked to the side; gently lifted drag pose with shoes raised, hands balancing and tail lightly curled; a cheerful small wave near her cheek with a warm smile.
Registration: fixed orthographic-like eye-level camera, same drawing scale and center anchor, common floor baseline near the bottom, generous transparent headroom. Fit hair, headband, shoes, and the entire whale tail within each cell. Preserve one consistent three-head-tall anatomy; do not enlarge seated poses. Leave room around the tail so final normalization can fit the shared eight-frame silhouette to 91 pixels tall inside a 128-pixel cell.
Constraints: actual transparent alpha, no ground plane or baked-in shadow; no text, labels, numbers, grid lines, borders, logos or watermark. Exactly one complete character per cell. No cropped or detached tail, fish legs, extra fins, extra limbs, costume changes, duplicated static frames, camera drift, blur, glossy 3D rendering, or new visual effects.
```

### 紫晶 / `character-crystal-cat`

```text
Use case: stylized-concept
Asset type: production animation sprite atlas for a tiny chat companion.
Primary request: draw exactly eight new animation frames of the SAME lavender crystal-themed catgirl from Image 1, as one precise 4-column by 2-row sprite sheet with a genuinely transparent background. Image 1 is the identity/costume reference; Image 2 is a supporting cast/style reference only. Generate new chibi poses rather than copying the reference turnarounds or group image.
Identity invariants: preserve her long lavender wavy hair, violet eyes, two pale lavender cat ears, attached lavender cat tail, faceted blue-violet crystal star hair ornament on the same side as the reference, white-and-lilac layered crystal dress, dark waist belt and sleeve bands, star-shaped crystalline chest/waist ornaments, and lavender-white ankle boots. Keep the same face, ear shape, hair silhouette, dress and crystal colors across every frame. Simplify small crystal facets into readable clean shapes; do not redesign the costume or add tools, weapons, pets, or jewelry.
Style: polished Japanese chibi illustration with a consistent approximately three-head-tall body, rounded expressive face, clean delicate dark linework, flat colors and restrained soft cel shadows. Lavender/lilac/white with blue crystal highlights; identical line weight, anatomy, rendering, and light direction across all frames. Entire body visible, visually clear when displayed inside a 56–72 CSS pixel control.
Layout: one landscape canvas with four equal cells across and two down; source cells may be rectangular or square, no gutters. Row 1 left to right: four connected frames of a light playful walk facing screen right in a fixed three-quarter side view: left-foot contact, passing pose, right-foot contact, passing pose. Tail provides subtle balance; ears stay structurally consistent. Row 2 left to right: curious relaxed standing idle with ears upright; soft seated pose with tail around her side; gently lifted drag pose with both hands slightly raised, toes off the floor and ears angled out; friendly cat-paw greeting with one hand and a delighted closed-eye smile.
Registration: fixed orthographic-like eye-level camera, identical scale and center anchor in every cell, common low floor baseline, generous transparent headroom. All hair, ears, crystals, boots and tail must fit within each individual cell. Keep a stable three-head-tall anatomy; never enlarge a seated frame. Leave enough surrounding alpha to normalize the common eight-frame silhouette to 91 pixels tall inside a 128-pixel cell.
Constraints: real transparent alpha; no baked-in shadows, scene, ground, text, labels, grid, frames, watermark or logos. Exactly one complete instance of the same character per cell, with actual pose differences. No extra ears, detached tail, missing legs, extra fingers or limbs, costume drift, camera changes, cropped hair, glow clouds, blur, glossy 3D or unrelated particles.
```

### 霜珑 / `character-frost-dragon`

```text
Use case: stylized-concept
Asset type: production animation sprite atlas for a tiny chat companion.
Primary request: create eight newly drawn chibi animation frames of the SAME silver-white dragon woman in Image 1, presented as a single exact 4-column by 2-row sprite sheet on a genuinely transparent background. Image 1 is the identity/costume reference; Image 2 provides supporting cast/style comparison only. Do not copy the turnaround layout, group, height chart, or original white backdrop.
Identity invariants: preserve her very long silver-white wavy hair, pale violet eyes, two curved pale dragon horns, pointed ears, silver-white floral knot ornaments, elegant white high-collar long dress with silver patterned trims, one pair of pale lavender membranous dragon wings, and one attached white scaled dragon tail. Keep the same garment silhouette and symbolic details, simplifying elaborate fabric into clear broad shapes at tiny scale. Maintain horns, wings and tail as matching anatomy in every frame. No new crown, weapons, staff, or accessories.
Style: polished Japanese chibi illustration, consistently approximately three heads tall, gentle readable face, clean delicate dark outlines, flat white/silver/lilac color blocks with restrained soft cel shadows. Use enough cool outline contrast to read against both dark and light chat backgrounds. Identical light direction, line weight, anatomy and rendering across the eight frames. Full-body compact design, suitable for a 56–72 CSS pixel companion.
Layout: one landscape canvas with four equal cells by two rows; source cells may be rectangular or square, no gutters. Row 1 left to right: four sequential loopable, small dignified steps facing screen right in a fixed three-quarter side view: left-foot contact, passing pose, right-foot contact, passing pose. Dress and tail follow slightly; wings stay folded close to keep a compact silhouette. Row 2 left to right: composed standing idle with hands loosely together; seated pose with long dress gathered, tail curled at her side and wings tucked; gently lifted drag pose with toes raised and wings opening just a little for balance; gentle small-hand greeting and a warm smile.
Registration: fixed orthographic-like eye-level camera, equal character scale and center anchor, common low floor baseline, generous alpha around horns and hair. Every horn tip, wing, tail and hem must stay inside its cell. Do not shrink the body in wing poses, stretch the dress, or enlarge sitting poses. Keep one three-head-tall anatomy and reserve enough motion space to normalize the common eight-frame silhouette to 91 pixels tall inside a 128-pixel cell.
Constraints: genuine alpha transparency; no floor, baked-in shadow, snow, particles, aura, caption, labels, numbers, grid lines, border, watermark or logo. One complete instance of this same character per cell; no extra wings, extra horns, detached tail, cropped dress, costume redesign, static duplicates, camera drift, glossy 3D or blur.
```

### 绯月 / `character-crimson-moon`

```text
Use case: stylized-concept
Asset type: production animation sprite atlas for a tiny chat companion.
Primary request: draw eight fresh animation poses of the SAME blonde gothic fantasy woman from Image 1, as a single exact 4-column by 2-row sprite sheet on a genuinely transparent background. Image 1 locks character identity and costume; Image 2 is only a supporting cast/style reference. Do not recreate the source turnaround, group, measurement marks, or white background.
Identity invariants: preserve her golden-blonde long curled twin tails, bright blue eyes, pointed ears, black hair bows with small bat-wing ornaments, tiny black-and-gold crescent crown, burgundy standing collar, black-and-gold asymmetric layered dress with burgundy lining, dark stockings and black shoes. Keep the same dress construction, hair silhouette, crown and symbolic gold trim in all frames, simplifying small embroidery into a few readable motifs. The tiny bat wings are hair accessories, not large body wings. No added cape, staff, weapons, fangs, or props.
Style: polished Japanese chibi illustration, consistently about three heads tall, rounded expressive face, clean delicate dark contour, flat color blocks and restrained soft cel shadows. Warm golden hair with black/gold/burgundy clothes; same line weight, light direction, proportions, and finish in all eight frames. Full body shown with a compact readable silhouette suitable for a 56–72 CSS pixel chat companion.
Layout: one landscape canvas with four equally sized cells across and two down; source cells may be rectangular or square, no gutters. Row 1 left to right: four sequential loopable confident small steps facing screen right in a fixed three-quarter side view: left-foot contact, passing pose, right-foot contact, passing pose. Twin tails and the asymmetric hem swing subtly with the steps. Row 2 left to right: confident standing idle with one hand gently holding the skirt edge; composed seated pose with the skirt gathered at her side; gently lifted drag pose with feet raised and hands lifted for balance, mildly surprised; a playful small wave with a wink.
Registration: fixed orthographic-like eye-level camera, identical scale and center anchor, common low floor baseline and generous transparent headroom. Keep every hair curl, crown point, bat ornament and dress hem inside its own cell. The same three-head-tall anatomy must persist; do not enlarge a seated frame or change body size to fit a gesture. Leave enough alpha around the shared eight-frame silhouette to normalize it to 91 pixels tall inside a 128-pixel cell.
Constraints: actual transparent alpha, no scene or ground, no baked-in shadow, no red mist, no floating bats, no text, labels, grid, border, watermark or logo. Exactly one complete version of this character per cell. Avoid extra limbs, oversized wings, hair color changes, costume drift, static duplicates, cuts at the frame edges, moving camera, glossy 3D rendering or blur.
```

### 雪铃 / `character-snowbell`

```text
Use case: stylized-concept
Asset type: production animation sprite atlas for a tiny chat companion.
Primary request: create exactly eight newly drawn animation frames of the SAME ice-blue-haired moon-cape woman from Image 1, as a single exact 4-column by 2-row sprite sheet with a genuinely transparent background. Image 1 is the identity and costume reference; Image 2 is a supporting cast/style comparison only. Do not reproduce the turnaround, the other blue-haired maid, the group image, the height chart, or the white backdrop.
Identity invariants: preserve her very long ice-blue/silver wavy hair, pale blue eyes, white frilled headband with dark navy bows, short navy capelet with the pale crescent-moon motif, white blouse, dark navy fitted waistcoat with silver buttons and chain details, light layered short skirt, white thigh-high stockings, navy bow accents and navy shoes. Keep the small round collar brooch and the same outfit structure across every pose; simplify tiny metal details for readability. She has no whale apron or tail, no cat ears, no horns, no wings and no extra accessories.
Style: polished Japanese chibi illustration, consistently approximately three heads tall, rounded gentle face, clean delicate dark linework, flat ice-blue/white/navy color blocks and restrained soft cel shadows. Use cool edge contrast so pale hair reads on both light and dark chat backgrounds. Match light direction, line weight, facial design, and body proportions across all eight frames. Full body visible, with a compact silhouette that reads well at 56–72 CSS pixels.
Layout: one landscape canvas with four equal cells across and two down; source cells may be rectangular or square, no gutters. Row 1 left to right: four sequential loopable neat small steps facing screen right in a fixed three-quarter side view: left-foot contact, passing pose, right-foot contact, passing pose. The short cape and hair curls follow the gait subtly. Row 2 left to right: quiet standing idle with hands softly together; tidy seated pose gathering the skirt; gently lifted drag pose with hands slightly open and shoe tips raised; a small reserved wave and a shy warm smile.
Registration: fixed orthographic-like eye-level camera, same drawing scale and center anchor, common floor baseline near the bottom, generous transparent headroom. Entire hair, headband, cape and shoes must fit in every cell. Maintain the same three-head-tall anatomy; never scale seated poses up to fill the cell. Leave enough motion room to normalize the shared eight-frame silhouette to 91 pixels tall inside each 128-pixel cell.
Constraints: real alpha transparency, no floor, no baked-in shadow, no new typography, text, labels, grid lines, borders, watermark or logos. Exactly one complete instance of the same character per cell. No whale features, altered dress, extra limbs, missing hands, cropped hair, duplicated static poses, changing camera, icy particle clouds, glossy 3D or blur.
```

## 素材验收口径

- 每个图集确实含八个动作帧，四帧走动能顺序循环，脚序和服装配饰不跳变；站立、坐下、拖动和互动各有独立姿态。
- 比较三视图检查发饰方位、耳角尾翼、发色眼色和服装；小屏简化细节应保留身份识别点。
- 检查真实透明 alpha、连贯边缘、无白边、无烘焙投影、无参考图刻度、格线或标签；对浅色和深色背景分别预览。
- 验证最终 512 × 256 RGBA、格内无越界；用共同 alpha 边界等比缩放和固定偏移，核对基线与 91 px 高度标准。
- 在 56、64、72 CSS px 触摸框逐个预览；龙翼、鲸尾、长发和裙摆不能使主体过小或遮挡输入区。
- 只有实际素材验收完成后才加入 `src/assets/pets/`、角色目录、保存校验和界面，并验证角色选择持久化及旧会话兼容。

## 实际原稿与后处理

六份生成原稿均为 1536 × 1024 px，与提示词请求的 1536 × 768 px 不同。后处理按实际 4 列 × 2 行和 384 × 512 px 源格分割，保持原始人物宽高比；没有把矩形格强行拉成正方形。

先使用 imagegen 附带的 `remove_chroma_key.py` 对纯绿底原稿提取透明通道，采用自动取样边缘底色、软蒙版和去溢色；再运行本仓库 `scripts/normalize-pet-atlas.py`，对八帧使用共同 alpha 边界、统一等比缩放与固定偏移。输出为 512 × 256 RGBA，人物共同动作范围可见高度为 91 px、共同基线为 126 px。脚本会拒绝空帧、没有透明像素的图像、不能整分为四列两行的尺寸，以及在显式残留清理和分隔线调整后仍接触源格边界的可见像素；分隔线本身必须通过透明列。

霜珑和紫晶使用 `--alpha-floor 9` 清除 alpha ≤ 9 的微弱绿幕或背景残留。霜珑左上格原先接触边界的内容仅为 alpha 9 残留，人物没有被裁切。紫晶第一行第三、四格间的分隔线由 `x = 1152` 移到已核验透明的 `x = 1148`，保留完整卷发；第二行沿用默认分隔线。脚本对紫晶所有帧统一增加 5 px 水平留白，保留原始网格锚点，然后才计算共同边界并等比缩放，没有逐帧独立居中或调整大小。

| 人物 | 归一化共同动作范围 | 每格固定偏移 |
| ---- | ------------------ | ------------ |
| 暮星 | 64 × 91 px         | `(32, 35)`   |
| 蓝汐 | 60 × 91 px         | `(34, 35)`   |
| 紫晶 | 67 × 91 px         | `(30, 35)`   |
| 霜珑 | 63 × 91 px         | `(32, 35)`   |
| 绯月 | 64 × 91 px         | `(32, 35)`   |
| 雪铃 | 65 × 91 px         | `(31, 35)`   |

原始绿幕文件 `*-source.png` 与去绿幕文件 `*-alpha.png` 保留在 `output/imagegen/conversation-pets/`，由该目录自己的 `.gitignore` 仅忽略这两种原稿文件名；未全局忽略 `output/`，也未删除生成原稿。应用使用的归一化 PNG 与实际提示词存档正常纳入版本管理。

```powershell
python scripts/normalize-pet-atlas.py output/imagegen/conversation-pets/character-dusk-star-alpha.png src/assets/pets/character-dusk-star.png --preview .cache/petdex-import/character-dusk-star-preview.png
```

霜珑与紫晶的实际归一化命令：

```powershell
python scripts/normalize-pet-atlas.py output/imagegen/conversation-pets/character-frost-dragon-alpha.png src/assets/pets/character-frost-dragon.png --alpha-floor 9 --preview .cache/petdex-import/character-frost-dragon-preview.png
```

```powershell
python scripts/normalize-pet-atlas.py output/imagegen/conversation-pets/character-crystal-cat-alpha.png src/assets/pets/character-crystal-cat.png --alpha-floor 9 --row-seams '[[0,384,768,1148,1536],[0,384,768,1152,1536]]' --preview .cache/petdex-import/character-crystal-cat-preview.png
```
