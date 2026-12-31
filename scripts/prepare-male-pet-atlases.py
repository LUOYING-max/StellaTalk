#!/usr/bin/env python3
"""Prepare reference images, prompts and jobs for male pet atlases, offline.

This script never calls an image service, imports an SDK, changes the catalog,
or manufactures animation frames from static art. It only copies the complete
supplied turnarounds, extracts one existing style-reference frame, and writes
the reviewable generation plan. Pillow is the only non-standard dependency.

    python scripts/prepare-male-pet-atlases.py <turnaround-directory>
    python scripts/prepare-male-pet-atlases.py <turnaround-directory> --check
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
from pathlib import Path
import unicodedata

from PIL import Image


ROOT = Path(__file__).resolve().parents[1]
PREPARED = "prepared-awaiting-image-generation"
OUTPUT = Path("output/imagegen/male-pets")
STYLE_ATLAS = Path("src/assets/pets/character-dusk-star.png")
STYLE_REFERENCE = OUTPUT / "references/female-dusk-star-standing-style-only.png"
STYLE_CROP = (0, 384, 384, 768)  # zero-based row 1, column 0: standing idle
CELL = 384
FRAMES = ("walk-left-contact", "walk-passing-right", "walk-right-contact",
          "walk-passing-left", "idle", "sit", "drag", "react")

# These notes clarify identity cues; the complete Image 1 remains authoritative.
CHARACTERS = {
    "jiangshu": ("江述", "short tousled black hair, rectangular dark glasses, a pale short-sleeved button-up shirt, dark necktie, dark trousers, and white sneakers"),
    "luzhi": ("陆执", "short tousled brown hair, an open black overshirt, a white sleeveless top, gold necklace, high-waisted beige pleated trousers, and white sneakers"),
    "xieguanlan": ("谢观澜", "very long silver-white hair, a black layered long robe with burgundy inner lapels and sleeve lining, a broad black waist sash, and dark boots"),
    "knight": ("圣骑士", "short silver hair, white-and-gold plate armor with prominent sun motifs, a red cape with gold trim, armored boots and gauntlets, and the reference's ornate sword"),
    "mage": ("大法师", "long pale lavender-silver hair, a deep blue-violet and gold high-collared robe with celestial motifs and layered draping sleeves, the reference's jewelry and hanging ornaments, and the blue-centered ornate staff"),
    "demonlord": ("魔王", "short wavy black hair and the reference's dark curved horns, a black and burgundy long gold-trimmed outfit, a dark feathered or fur-textured shoulder mantle, gold fastenings, and dark boots"),
    "dragknight": ("龙骑士", "short layered green-gray hair and the reference's dark dragon horns, dark green-black armor with gold dragon detailing, a green cape, armored gloves and boots, and the reference's back-mounted weapon and dragon features"),
    "elfprince": ("精灵王子", "long blond hair, long pointed elf ears, an emerald-green and gold cloak and fitted layered outfit, leather belts and tall boots, and the reference's bow, quiver, and arrows"),
    "priest": ("神官", "long pale blond hair, flowing white and ivory robes and cape with gold ornament and sun motifs, the reference's neck ornament and layered vestments, white-and-gold boots, and a hanging gold lantern"),
    "assassin": ("刺客", "short tousled purple hair, a violet scarf and hooded dark cloak, dark fitted sleeveless leather layers with purple and gold details, crossed belts and the reference's blades, fingerless gloves, and dark boots"),
    "king": ("国王", "short dark navy hair, a gold crown with blue gems, an ornate black-and-gold royal uniform, a red and gold cape with pale fur collar and cuffs, tall black boots, and the reference's sword"),
}


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def json_bytes(value: object) -> bytes:
    return (json.dumps(value, ensure_ascii=False, indent=2) + "\n").encode("utf-8")


def format_tables(value: str) -> str:
    """Keep generated Markdown tables aligned, including full-width Chinese."""
    def width(text: str) -> int:
        return sum(2 if unicodedata.east_asian_width(char) in "WF" else 1 for char in text)

    lines = value.splitlines()
    index = 0
    while index < len(lines):
        if not lines[index].startswith("|"):
            index += 1
            continue
        end = index
        while end < len(lines) and lines[end].startswith("|"):
            end += 1
        rows = [[cell.strip() for cell in line.strip("|").split("|")]
                for line in lines[index:end]]
        sizes = [max(3, *(width(row[column]) for number, row in enumerate(rows) if number != 1))
                 for column in range(len(rows[0]))]
        formatted = []
        for number, row in enumerate(rows):
            cells = ["-" * size if number == 1 else cell + " " * (size - width(cell))
                     for cell, size in zip(row, sizes)]
            formatted.append("| " + " | ".join(cells) + " |")
        lines[index:end] = formatted
        index = end
    return "\n".join(lines) + "\n"


def prompt(slug: str, name: str, identity: str, key: str) -> bytes:
    green_costume = slug in {"dragknight", "elfprince"}
    key_rule = (
        "The character has intentional green costume elements: preserve every green, olive, emerald, and teal detail from Image 1. Reserve pure magenta for the background only."
        if green_costume else
        "Reserve the pure green key color for the background only. Preserve the character's reference palette; do not introduce green spill or new green accessories."
    )
    value = f"""\
Use case: stylized-concept

Asset type: newly illustrated production animation sprite atlas for the male chat companion {name} ({slug}).

Primary request: draw exactly EIGHT NEW, DISTINCT, genuine action poses of the SAME male character in ONE strict 4-column by 2-row sprite atlas. Redesign his proportions as polished approximately THREE-HEADS-TALL Japanese chibi to match Image 2's rendering quality. This requires newly drawn animation poses; do not crop, stretch, copy, mirror, or repeat the static turnaround as animation. Preserve his male identity and recognizable outfit.

Input images: Image 1 is the COMPLETE original front-side-back turnaround of this ONE male character. Use all three views as the sole authority for his face, hair, eye colors, costume construction, accessories, materials, and any existing props or appendages. Do not reproduce its turnaround layout, white backdrop, baseline, or tall adult proportions. Image 2 is ONE standing female chibi frame extracted from the existing pet atlas, supplied ONLY for linework, coloring, finish, three-head proportions, and registration. Do not copy her face, female anatomy, long hair, star ornaments, skirt, costume, or character identity. Draw only the male character from Image 1.

Identity invariants: retain {identity}. When a tiny detail is uncertain, follow Image 1 rather than inventing it. Simplify minute embroidery into readable shapes while retaining the main silhouette, outfit layers, colors, and signature accessories in every frame. Keep existing weapons, staff, bow, quiver, lantern, horns, ears, tail, or cape only where they exist in Image 1; add no new equipment or anatomy. Compact the pose and keep reference props safely inside each cell, without removing a signature prop or shrinking the character independently in one frame.

Style/medium: polished Japanese chibi illustration, a consistently rounded readable face, clean delicate dark outlines, crisp flat local colors and restrained soft cel shadows, with Image 2's line weight and finish. Approximately three heads tall in every pose, with the SAME head size, anatomy, camera distance, and drawing scale. Full-body eye-level orthographic-like framing. Keep his masculine identity readable while matching the female pets' chibi treatment. No realistic adult proportions, glossy 3D, photographic texture, or painterly blur.

Scene/backdrop: an OPAQUE, completely uniform pure chroma-key background {key} over the entire canvas, including all gaps between sprites. {key_rule} No gradient, floor, ground plane, ground shadow, vignette, texture, lighting spill, checkerboard, white border, scene, or transparency simulation. This is a keyed SOURCE illustration for later alpha extraction; final production RGBA transparency will be created in a separate reviewed offline step.

Layout: exact 1536 x 768 pixels, exactly FOUR equal columns by TWO equal rows, exactly 384 x 384 pixels per cell, no gutters, grid lines, borders, text, labels, or numbers. Exactly one complete instance of this SAME male in each cell. Row 1 left to right: four sequential LOOPABLE walking frames, all facing SCREEN RIGHT in the same three-quarter side view: left-foot contact; right leg passing the planted left leg; right-foot contact; left leg passing the planted right leg. Show clear alternating leg positions, opposite arm motion, and subtle follow-through in hair, cape, robe, or attached gear. Keep a small coherent step cycle and consistent facing; never use four identical standing figures.

Row 2 left to right: (1) idle: relaxed full standing pose; (2) sit: calm visibly seated pose, with knees bent and long garments naturally gathered; (3) drag: gently lifted pose, BOTH feet visibly off the common floor, knees softly bent and arms balancing, with a small surprised expression; (4) react: a friendly small wave, salute, or clear pleased response suited to this same male, retaining his props and costume. All eight poses must be newly drawn and visibly different. Sitting must be anatomically seated, and drag must read as lifted rather than standing.

Registration: one fixed shared coordinate system, centered at x=192 within each 384-pixel cell; common standing/walking shoe-contact baseline y=378. The shared eight-frame visible motion envelope has a maximum height of 273 pixels (approximately y=105 through y=377), including hair, horns, crown, staff, cape, weapon tips, and every accessory. Keep all artwork strictly INSIDE its own cell with empty key-colored separation at all four edges. Use the SAME scale and anchor across all eight drawings. Seated poses naturally become shorter; NEVER enlarge them. Drag lifts the feet without zooming the body. Do not recenter each silhouette, change head size, introduce camera drift, or stretch a figure to fill a cell. Final normalization will use ONE shared eight-frame union, ONE proportional downscale, and ONE fixed offset; never per-frame resizing or recentering.

Constraints: exactly eight newly illustrated poses, one same male identity, exact order and 4x2 layout, full body and complete props, clean key background {key}, no character redesign, missing accessories, extra limbs, cropped hair, clipped equipment, duplicate poses, female-character borrowing, additional characters, motion trails, decorative effects, floating hearts, symbols, text, watermark, or logos. The runtime adds its own reaction heart. Maintain clear character edges for later chroma extraction.
"""
    return value.encode("utf-8")


def plan(jobs: list[dict], style: dict) -> bytes:
    rows = "\n".join(
        f"| {job['name']} | `{job['slug']}` | `{job['backgroundKey']}` | "
        f"[{job['prompt'].split('/')[-1]}](conversation-pet-prompts/{job['prompt'].split('/')[-1]}) |"
        for job in jobs
    )
    value = f"""\
# 男性会话宠物 Q 版基础动作图集：离线准备

状态：`{PREPARED}`。本次交付只有完整身份参考副本、女性风格参考、11 份提示词和作业清单；尚未调用图片模型，尚未产生、抠像、验收或接入男性动作原画。

## 已核对的女性现状

- 当前 14 位女性均使用 `1536×768 RGBA PNG`，4 列 × 2 行、每格 `384×384`。实图确认第一行朝屏幕右方走动，第二行是站立、坐下、被提起、轻点回应。男性目前仍为 `384×384` 透明静态正面 WebP。
- `ConversationPet.vue` 默认坐姿；走动为 `0.5s steps(4, end)`（8 fps），每 4–8 秒安排一次短距离移动；拖动切换 `drag`，点击切换 `react` 约 1100 ms。向左移动由现有镜像处理。键盘和生命周期处理均可复用。
- `activity` 的 typing/thinking 与 `signal` 当前只保留聊天集成契约，不切换图片动作。磁盘另外保留 14 张 `1536×1536` 旧互动图，以及前 10 位各一张 `2048×1024` 的 v2 和 gestures 图；当前 catalog/播放器未引用它们，14 位女性的扩展动作覆盖也不统一。本批按当前实际基础播放器对齐，不将历史扩展图误报为已接入功能。
- `geometry.ts` 中人物格大小按消息区宽度 `<360`、`360–719`、`≥720` 使用 160、184、200 CSS px，并受消息区可用空间约束。`PetPreview.vue` 已支持 atlas，预览第二行第二格坐姿。

达到当前女性基础动作的最小新增原画量为 **11 张图集、88 个真实新绘动作帧**。禁止复制静态立绘凑帧。

## 输入与参考职责

`docs/male-pet-import.json` 是 11 张用户原始三视图文件名与 SHA-256 的核验依据。准备脚本要求原图均为 `1536×1024`，逐一核验原始 hash，再原字节复制到 `output/imagegen/male-pets/references/male-*-identity-turnaround.png`。不裁成正面、不降采样、不丢弃侧面或背面，全部三视图供身份、服装及配饰参考。

共享女性风格参考为 `{style['path']}`：从 `{style['source']}` 的零起算第 1 行第 0 列，裁出站立 `idle` 格 `{style['crop']}`，保留 384×384 RGBA 和原本透明边界，**仅作画风参考**。不得借用女性的脸、性别特征、服装、发型或星形配饰。输入顺序固定为 Image 1 男性完整三视图、Image 2 女性单格 style-only。源 atlas、裁格和每份输入、提示词的 SHA-256 均记录在 `jobs.json`。

## 统一生成与成品规格

| 项目 | 要求 |
| --- | --- |
| 目标成品 | 每人独立 `src/assets/pets/male-<slug>-atlas.png`，1536×768 RGBA PNG，真实透明 alpha |
| 排列 | 严格 4×2、384×384 等格，无格线、标签、边框、间隔 |
| 第一行 | screen-right：左脚着地、右腿经过、右脚着地、左腿经过；四张连续可循环新绘步态 |
| 第二行 | `idle` 站立、`sit` 坐姿、`drag` 悬提、`react` 友好回应 |
| 比例与画风 | 约三头身日式 Q 版、女性参考同等线条与平涂柔和阴影；男性身份、服装和配饰忠于各自原图 |
| 共同定位 | 人物格 x 中心 192，站走共同基线 y=378；八帧共同可见高度预算 273；所有物件留在格内 |
| 缩放 | 八帧同一绘制比例、共同边界、单次等比缩小、固定偏移；不逐帧放大或居中，坐姿自然较矮 |
| 生成原稿 | 后续如获明确授权使用 CLI `gpt-image-2`，请求1536×768、不透明纯色底；不要求该模型直接产透明图，不设置 `input_fidelity` |
| 色键 | 龙骑士、精灵王子用 magenta `#FF00FF` 保留服装绿色；其余用 green `#00FF00`；无渐变、投影或溢色 |

`jobs.json` 的 `generationRequest` 仅为后续审核参数，**不是已经执行的请求或可直接传 CLI 的参数格式**。清单未绑定 endpoint、凭证或 SDK。此脚本没有网络实现，也不执行 skill CLI。实际图片工具/CLI 路径及真实调用需由主会话另行确认；本交付不视为该授权。

| 角色 | slug | 原稿底色 | 提示词 |
| --- | --- | --- | --- |
{rows}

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
"""
    return format_tables(value).encode("utf-8")


def prepare(source_dir: Path) -> tuple[dict[Path, bytes], dict]:
    imported = json.loads((ROOT / "docs/male-pet-import.json").read_text(encoding="utf-8"))
    records = imported.get("items", [])
    if imported.get("kind") != "static-front-view" or len(records) != 11:
        raise ValueError("Expected the existing eleven-source static import manifest")
    source_slugs = [record["id"].removeprefix("character-") for record in records]
    if source_slugs != list(CHARACTERS):
        raise ValueError("Source ids or order do not match the eleven reviewed male characters")
    if not source_dir.is_dir():
        raise ValueError(f"Turnaround source directory not found: {source_dir}")

    style_data = (ROOT / STYLE_ATLAS).read_bytes()
    with Image.open(io.BytesIO(style_data)) as atlas:
        if atlas.size != (1536, 768) or atlas.mode != "RGBA":
            raise ValueError("Style source must be the existing 1536x768 RGBA base atlas")
        standing = atlas.crop(STYLE_CROP)
        bounds = standing.getchannel("A").getbbox()
        if not bounds or bounds[3] != 378 or bounds[3] - bounds[1] != 273:
            raise ValueError("Standing style frame no longer matches the reviewed registration")
        png = io.BytesIO()
        standing.save(png, format="PNG", optimize=True)
    style_reference = png.getvalue()
    style = {
        "role": "style-only-not-character-identity",
        "path": STYLE_REFERENCE.as_posix(),
        "sha256": digest(style_reference),
        "source": STYLE_ATLAS.as_posix(),
        "sourceSha256": digest(style_data),
        "sourceFrame": {"row": 1, "column": 0, "state": "idle"},
        "crop": list(STYLE_CROP),
        "size": [CELL, CELL],
        "mode": "RGBA",
        "alphaBounds": list(bounds),
        "derivation": "Exact unscaled crop; no compositing, recoloring, or frame synthesis",
    }
    artifacts = {STYLE_REFERENCE: style_reference}
    jobs = []
    for slug, record in zip(source_slugs, records):
        name, identity = CHARACTERS[slug]
        if Path(record["source"]).name != record["source"]:
            raise ValueError("Source manifest must contain simple filenames")
        source = source_dir / record["source"]
        data = source.read_bytes()
        if digest(data) != record["sourceSha256"]:
            raise ValueError(f"Original turnaround SHA-256 mismatch: {source.name}")
        with Image.open(io.BytesIO(data)) as image:
            if image.format != "PNG" or image.size != (1536, 1024) or getattr(image, "is_animated", False):
                raise ValueError(f"Require one complete 1536x1024 PNG turnaround: {source.name}")
            source_mode = image.mode
        reference = OUTPUT / f"references/male-{slug}-identity-turnaround.png"
        prompt_path = Path(f"docs/conversation-pet-prompts/male-{slug}.txt")
        key = "#FF00FF" if slug in {"dragknight", "elfprince"} else "#00FF00"
        prompt_data = prompt(slug, name, identity, key)
        artifacts[reference] = data  # Preserve the original file byte for byte.
        artifacts[prompt_path] = prompt_data
        jobs.append({
            "id": f"male-{slug}-atlas",
            "characterId": record["id"],
            "slug": slug,
            "name": name,
            "state": PREPARED,
            "inputSource": {"fileName": source.name, "sha256": digest(data),
                            "size": [1536, 1024], "mode": source_mode,
                            "validatedAgainst": "docs/male-pet-import.json"},
            "inputImages": [
                {"index": 1, "role": "complete-male-identity-turnaround",
                 "path": reference.as_posix(), "sha256": digest(data),
                 "preservation": "Complete original bytes; all three views; no crop or downscale"},
                {"index": 2, "role": style["role"],
                 "path": style["path"], "sha256": style["sha256"]},
            ],
            "prompt": prompt_path.as_posix(),
            "promptSha256": digest(prompt_data),
            "backgroundKey": key,
            "generationRequest": {
                "status": "not-started-requires-separate-generation-authorization",
                "modelHint": "gpt-image-2",
                "quality": "high",
                "requestedSize": "1536x768",
                "sourceBackground": "opaque-chroma-key",
                "imageCount": 1,
                "note": "Planning metadata only, not a direct CLI payload; no input_fidelity for gpt-image-2",
            },
            "generationInvocation": None,
            "rawSourceTarget": (OUTPUT / f"raw/male-{slug}-source.png").as_posix(),
            "keyedIntermediateTarget": (OUTPUT / f"keyed/male-{slug}-alpha.png").as_posix(),
            "target": f"src/assets/pets/male-{slug}-atlas.png",
            "finalSpecification": {
                "size": [1536, 768], "mode": "RGBA", "format": "PNG",
                "columns": 4, "rows": 2, "cellSize": [CELL, CELL],
                "framesRowMajor": list(FRAMES), "walkingFacing": "screen-right",
                "bodyProportions": "approximately-three-heads-tall-chibi",
                "sharedVisibleHeightBudget": 273, "baseline": 378,
                "centerX": 192, "uniformScaleAcrossFrames": True,
                "perFrameResizeOrRecenteringAllowed": False,
                "genuineNewDistinctPosesRequired": 8,
                "transparentFourEdgesPerCellRequired": True,
            },
            "acceptance": {"generatedArtwork": "pending", "identityAndChibiStyle": "pending",
                           "genuineActionsAndLoop": "pending", "keyingAndAlpha": "pending",
                           "registrationAndBorders": "pending", "runtimeIntegration": "pending"},
        })
    manifest = {
        "version": 1, "kind": "male-chibi-base-atlas-generation-plan",
        "state": PREPARED,
        "offlinePreparationOnly": True,
        "imageGenerationPerformed": False,
        "networkCalls": 0,
        "jobCount": len(jobs), "requiredNewIllustratedFrames": len(jobs) * 8,
        "sourceManifest": "docs/male-pet-import.json",
        "sourceManifestSha256": digest((ROOT / "docs/male-pet-import.json").read_bytes()),
        "styleReference": style,
        "runtimeBaseline": {"femaleBaseAtlases": 14, "layout": "4x2",
                            "expandedInteractionSheetsCurrentlyLoaded": False},
        "jobs": jobs,
    }
    artifacts[OUTPUT / "jobs.json"] = json_bytes(manifest)
    artifacts[Path("docs/male-pet-animation-plan.md")] = plan(jobs, style)
    return artifacts, manifest


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="Directory containing the eleven unchanged original turnarounds")
    parser.add_argument("--check", action="store_true", help="Verify every prepared artifact without writing anything")
    args = parser.parse_args()
    try:
        artifacts, manifest = prepare(args.source.resolve())
        jobs_path = ROOT / OUTPUT / "jobs.json"
        if jobs_path.exists():
            existing = json.loads(jobs_path.read_text(encoding="utf-8"))
            if existing.get("state") != PREPARED or any(
                item.get("state") != PREPARED or item.get("generationInvocation") is not None
                for item in existing.get("jobs", [])
            ):
                raise ValueError("Existing jobs have progressed; refusing to reset generation state")
        if args.check:
            for relative, data in artifacts.items():
                path = ROOT / relative
                if not path.is_file() or path.read_bytes() != data:
                    raise ValueError(f"Missing or changed prepared artifact: {relative.as_posix()}")
        else:
            # Validate every input before beginning any output. Never touch raw,
            # alpha, runtime artwork, the catalog, or the supplied source files.
            for relative, data in artifacts.items():
                path = ROOT / relative
                path.parent.mkdir(parents=True, exist_ok=True)
                if not path.exists() or path.read_bytes() != data:
                    path.write_bytes(data)
        print(json.dumps({
            "action": "verified-offline" if args.check else "prepared-offline",
            "state": PREPARED, "jobs": manifest["jobCount"],
            "newIllustratedFramesRequired": manifest["requiredNewIllustratedFrames"],
            "completeIdentityReferences": 11, "styleOnlyReferences": 1,
            "preparedFiles": len(artifacts), "networkCalls": 0,
            "generatedArtwork": 0, "catalogChanged": False,
            "jobsFile": (OUTPUT / "jobs.json").as_posix(),
        }, ensure_ascii=False))
    except (OSError, ValueError, KeyError, TypeError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
