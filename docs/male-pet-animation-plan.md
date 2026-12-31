# 男性会话宠物 Q 版基础动作图集：准备与完成记录

当前状态（2026-11-19）：`installed-and-catalog-integrated`。11次真实 `gpt-image-2` 请求已生成11张原稿、88个新绘动作，完成透明抠像、受审计的符号清理、共同等比缩小和主会话明暗底/遮罩验收，现已替换catalog中的男性静态入口。实际源尺寸均1536×1024，成品均1536×768 RGBA。完整可追踪数据见[动画制作记录](male-pet-animation.json)，操作见[离线后处理](male-pet-postprocessing.md)。

以下保留生成前离线准备阶段的输入、约束和审核流程；“尚未执行”“后续授权”等措辞描述准备时点，实际生成与接入状态以上述记录为准。

## 已核对的女性现状

- 当前 14 位女性均使用 `1536×768 RGBA PNG`，4 列 × 2 行、每格 `384×384`。实图确认第一行朝屏幕右方走动，第二行是站立、坐下、被提起、轻点回应。男性目前仍为 `384×384` 透明静态正面 WebP。
- `ConversationPet.vue` 默认坐姿；走动为 `0.5s steps(4, end)`（8 fps），每 4–8 秒安排一次短距离移动；拖动切换 `drag`，点击切换 `react` 约 1100 ms。向左移动由现有镜像处理。键盘和生命周期处理均可复用。
- `activity` 的 typing/thinking 与 `signal` 当前只保留聊天集成契约，不切换图片动作。磁盘另外保留 14 张 `1536×1536` 旧互动图，以及前 10 位各一张 `2048×1024` 的 v2 和 gestures 图；当前 catalog/播放器未引用它们，14 位女性的扩展动作覆盖也不统一。本批按当前实际基础播放器对齐，不将历史扩展图误报为已接入功能。
- `geometry.ts` 中人物格大小按消息区宽度 `<360`、`360–719`、`≥720` 使用 160、184、200 CSS px，并受消息区可用空间约束。`PetPreview.vue` 已支持 atlas，预览第二行第二格坐姿。

达到当前女性基础动作的最小新增原画量为 **11 张图集、88 个真实新绘动作帧**。禁止复制静态立绘凑帧。

## 输入与参考职责

`docs/male-pet-import.json` 是 11 张用户原始三视图文件名与 SHA-256 的核验依据。准备脚本要求原图均为 `1536×1024`，逐一核验原始 hash，再原字节复制到 `output/imagegen/male-pets/references/male-*-identity-turnaround.png`。不裁成正面、不降采样、不丢弃侧面或背面，全部三视图供身份、服装及配饰参考。

共享女性风格参考为 `output/imagegen/male-pets/references/female-dusk-star-standing-style-only.png`：从 `src/assets/pets/character-dusk-star.png` 的零起算第 1 行第 0 列，裁出站立 `idle` 格 `[0, 384, 384, 768]`，保留 384×384 RGBA 和原本透明边界，**仅作画风参考**。不得借用女性的脸、性别特征、服装、发型或星形配饰。输入顺序固定为 Image 1 男性完整三视图、Image 2 女性单格 style-only。源 atlas、裁格和每份输入、提示词的 SHA-256 均记录在 `jobs.json`。

## 统一生成与成品规格

| 项目       | 要求                                                                                                                  |
| ---------- | --------------------------------------------------------------------------------------------------------------------- |
| 目标成品   | 每人独立 `src/assets/pets/male-<slug>-atlas.png`，1536×768 RGBA PNG，真实透明 alpha                                   |
| 排列       | 严格 4×2、384×384 等格，无格线、标签、边框、间隔                                                                      |
| 第一行     | screen-right：左脚着地、右腿经过、右脚着地、左腿经过；四张连续可循环新绘步态                                          |
| 第二行     | `idle` 站立、`sit` 坐姿、`drag` 悬提、`react` 友好回应                                                                |
| 比例与画风 | 约三头身日式 Q 版、女性参考同等线条与平涂柔和阴影；男性身份、服装和配饰忠于各自原图                                   |
| 共同定位   | 人物格 x 中心 192，站走共同基线 y=378；八帧共同可见高度预算 273；所有物件留在格内                                     |
| 缩放       | 八帧同一绘制比例、共同边界、单次等比缩小、固定偏移；不逐帧放大或居中，坐姿自然较矮                                    |
| 生成原稿   | 后续如获明确授权使用 CLI `gpt-image-2`，请求1536×768、不透明纯色底；不要求该模型直接产透明图，不设置 `input_fidelity` |
| 色键       | 龙骑士、精灵王子用 magenta `#FF00FF` 保留服装绿色；其余用 green `#00FF00`；无渐变、投影或溢色                         |

`jobs.json` 的 `generationRequest` 仅为后续审核参数，**不是已经执行的请求或可直接传 CLI 的参数格式**。清单未绑定 endpoint、凭证或 SDK。此脚本没有网络实现，也不执行 skill CLI。实际图片工具/CLI 路径及真实调用需由主会话另行确认；本交付不视为该授权。

| 角色     | slug         | 原稿底色  | 提示词                                                              |
| -------- | ------------ | --------- | ------------------------------------------------------------------- |
| 江述     | `jiangshu`   | `#00FF00` | [male-jiangshu.txt](conversation-pet-prompts/male-jiangshu.txt)     |
| 陆执     | `luzhi`      | `#00FF00` | [male-luzhi.txt](conversation-pet-prompts/male-luzhi.txt)           |
| 谢观澜   | `xieguanlan` | `#00FF00` | [male-xieguanlan.txt](conversation-pet-prompts/male-xieguanlan.txt) |
| 圣骑士   | `knight`     | `#00FF00` | [male-knight.txt](conversation-pet-prompts/male-knight.txt)         |
| 大法师   | `mage`       | `#00FF00` | [male-mage.txt](conversation-pet-prompts/male-mage.txt)             |
| 魔王     | `demonlord`  | `#00FF00` | [male-demonlord.txt](conversation-pet-prompts/male-demonlord.txt)   |
| 龙骑士   | `dragknight` | `#FF00FF` | [male-dragknight.txt](conversation-pet-prompts/male-dragknight.txt) |
| 精灵王子 | `elfprince`  | `#FF00FF` | [male-elfprince.txt](conversation-pet-prompts/male-elfprince.txt)   |
| 神官     | `priest`     | `#00FF00` | [male-priest.txt](conversation-pet-prompts/male-priest.txt)         |
| 刺客     | `assassin`   | `#00FF00` | [male-assassin.txt](conversation-pet-prompts/male-assassin.txt)     |
| 国王     | `king`       | `#00FF00` | [male-king.txt](conversation-pet-prompts/male-king.txt)             |

## 可复现的完全离线准备

```powershell
python scripts/prepare-male-pet-atlases.py '<用户原始男性三视图目录>'
python scripts/prepare-male-pet-atlases.py '<用户原始男性三视图目录>' --check
```

依赖 Pillow。准备操作只写此计划、`docs/conversation-pet-prompts/male-*.txt`、`output/imagegen/male-pets/references/` 和 `jobs.json`。`--check` 重算全部输入、裁格、提示词与作业信息并逐字节检查已准备文件，完全不写文件。准备输出可重复生成；若发现清单已进入后续状态则拒绝重置。项目 `.gitignore` 已忽略整个 `output/imagegen/`，参考与作业清单实际保存在工作区，但不会自动加入版本控制。

## 后续实际原画验收与接入（尚未执行）

1. 人工审核每位男性的三头身设计、身份、配饰和 8 个动作；检查四步脚序、姿态区别与无错误肢体。静态复制或单纯镜像不能通过。
2. 记录服务实际返回尺寸与原稿 hash。若尺寸不同但仍严格等分 4×2，按实际格尺寸后处理，不能把整张图强行拉伸成1536×768或隐瞒返回尺寸。
3. 抠像为真实 RGBA，检查绿色服装、白衣、头发和金属边缘未被误删，明暗底均无色键边或底板。保留原稿与 alpha 中间稿。
4. 可复用 `scripts/normalize-pet-atlas.py --cell-size 384`，先确认透明分格，再以共同边界、单一比例和固定偏移归一化到273高度预算/378基线。核验归一化日志 `uniformScale≤1`；原画分辨率不足须重新绘制，不得放大小图冒充高清。
5. 离线核验 8 格均非空、图像内容 hash 不同、每格四边 alpha=0、没有越格，最终1536×768 RGBA。hash不同不能代替真实动作的人眼验收；以8 fps播放并检查脚底和身体大小无跳变。
6. 真实原画通过后，再将 `catalog.ts` 的相应男性从 `single` 改为 `atlas` 并引用目标 PNG；现有 `ConversationPet.vue`、`geometry.ts`、`PetPreview.vue` 和选择器可复用。更新 `tests/male-pet-assets.test.ts` 中静态格式/hash/layout断言，补齐真实图集资源验收，复跑相关宠物组件和320/390/1280浏览器检查。

本次没有写入任何目标 PNG、生成原稿或 alpha 中间稿，没有修改 catalog、播放器、女性素材、现有男性静态图或前端服务。
