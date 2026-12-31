#!/usr/bin/env python3
"""Key, normalize and audit real male pet atlases without network access.

Default processing writes a staged atlas and QA artifacts, never the catalog.
Installation is a separate explicit operation after visual acceptance:

    python scripts/process-male-pet-atlases.py --slug jiangshu
    python scripts/process-male-pet-atlases.py --slug jiangshu --validate
    python scripts/process-male-pet-atlases.py --slug jiangshu --install

An existing female source can exercise the pipeline in an isolated QA folder:

    python scripts/process-male-pet-atlases.py --slug jiangshu --qa-only \
        --source output/imagegen/conversation-pets/character-dusk-star-source.png

QA fixtures can never be installed or counted as generated male artwork.
Requires Pillow and the existing imagegen remove_chroma_key.py helper.
"""
from __future__ import annotations

import argparse
from collections import deque
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import re
from statistics import median
import subprocess
import sys

from PIL import Image, ImageChops, ImageDraw, ImageFilter


ROOT = Path(__file__).resolve().parents[1]
JOBS_PATH = ROOT / "output/imagegen/male-pets/jobs.json"
BASE = ROOT / "output/imagegen/male-pets"
CELL = 384
SIZE = (1536, 768)
LABELS = ("walk 1", "walk 2", "walk 3", "walk 4", "idle", "sit", "drag", "react")
GIF_DURATIONS = [120, 130, 120, 130]  # GIF is centisecond-based; 4 frames / 0.5s = 8 fps.
sys.dont_write_bytecode = True  # In particular, --validate must not write .pyc files.


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def file_sha(path: Path) -> str:
    return sha(path.read_bytes())


def display_path(path: Path) -> str:
    try:
        return path.resolve().relative_to(ROOT).as_posix()
    except ValueError:
        return path.resolve().as_posix()


def repo_path(value: str) -> Path:
    path = (ROOT / value).resolve()
    if not path.is_relative_to(ROOT):
        raise ValueError(f"Manifest path escapes the repository: {value}")
    return path


def normalizer():
    spec = importlib.util.spec_from_file_location("male_pet_normalizer", ROOT / "scripts/normalize-pet-atlas.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def read_image(path: Path, *, rgba: bool = False) -> Image.Image:
    with Image.open(path) as source:
        if source.format != "PNG" or getattr(source, "is_animated", False):
            raise ValueError(f"Require a single PNG image: {display_path(path)}")
        source.load()
        if rgba and source.mode != "RGBA":
            raise ValueError(f"Require genuine RGBA PNG: {display_path(path)}")
        return source.copy()


def write_json(path: Path, record: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(record, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def save_png(image: Image.Image, path: Path) -> dict:
    data = io.BytesIO()
    image.save(data, format="PNG", optimize=True)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data.getvalue())
    return artifact(path)


def artifact(path: Path) -> dict:
    return {"path": display_path(path), "sha256": file_sha(path), "bytes": path.stat().st_size}


def audit_grid(image: Image.Image, *, final: bool) -> dict:
    if image.mode != "RGBA":
        raise ValueError("Atlas must contain a real RGBA channel")
    width, height = image.size
    if width % 4 or height % 2 or width < 12 or height < 6:
        raise ValueError("Actual source dimensions must divide into exactly four columns and two rows")
    if final and image.size != SIZE:
        raise ValueError(f"Runtime atlas must be {SIZE}, got {image.size}")
    fw, fh = width // 4, height // 2
    boxes, hashes = [], []
    for index, label in enumerate(LABELS):
        column, row = index % 4, index // 4
        frame = image.crop((column * fw, row * fh, (column + 1) * fw, (row + 1) * fh))
        alpha = frame.getchannel("A")
        bounds = alpha.getbbox()
        if bounds is None:
            raise ValueError(f"Missing/empty frame {index + 1}: {label}")
        edges = ((0, 0, fw, 1), (0, fh - 1, fw, fh), (0, 0, 1, fh), (fw - 1, 0, fw, fh))
        if any(alpha.crop(edge).getextrema()[1] != 0 for edge in edges):
            raise ValueError(f"Frame {index + 1} ({label}) crosses/touches a cell boundary")
        # Ignore hidden RGB noise when deciding whether poses are distinct.
        canonical = Image.new("RGBA", frame.size)
        canonical.alpha_composite(frame)
        hashes.append(sha(canonical.tobytes()))
        boxes.append(list(bounds))
    if len(set(hashes)) != 8:
        raise ValueError("Require eight distinct visible frames; repeated static poses are rejected")
    shared = [min(box[0] for box in boxes), min(box[1] for box in boxes),
              max(box[2] for box in boxes), max(box[3] for box in boxes)]
    if final and (shared[3] > 378 or shared[3] - shared[1] > 273 or shared[2] - shared[0] > 363):
        raise ValueError("Runtime motion envelope exceeds the shared 273px height/378 baseline/363px width")
    return {"frames": 8, "distinctVisibleFrames": 8, "frameSha256": hashes,
            "frameAlphaBounds": boxes, "sharedAlphaBounds": shared,
            "fourEdgesAlphaZero": True, "sourceCellSize": [fw, fh],
            "maxFrameVisibleHeight": max(box[3] - box[1] for box in boxes),
            "visualActionCorrectness": "requires-human-review-hashes-are-not-proof-of-motion"}


def key_family(rgb: tuple, color: str) -> bool:
    red, green, blue = rgb
    if color.upper() == "#00FF00":
        return green >= 160 and green - max(red, blue) >= 100
    return min(red, blue) >= 160 and min(red, blue) - green >= 100


def isolated_component(image: Image.Image, raw: Image.Image, entry: dict) -> tuple[list[tuple[int, int]], dict]:
    """Inspect one bounded component; never scan or erase a whole symbol bbox."""
    box = entry["searchBox"]
    seed = tuple(entry["seed"])
    if len(box) != 4 or not (0 <= box[0] < box[2] <= image.width and 0 <= box[1] < box[3] <= image.height):
        raise ValueError("Invalid isolated-component search box")
    if not (box[0] < seed[0] < box[2] - 1 and box[1] < seed[1] < box[3] - 1):
        raise ValueError("Symbol seed must be inside its bounded search region")
    alpha = image.getchannel("A").load()
    if not alpha[seed]:
        raise ValueError("Symbol seed is transparent; audited component no longer matches")
    pending = [seed]
    visited = {seed}
    pixels = []
    while pending:
        x, y = pending.pop()
        if x in (box[0], box[2] - 1) or y in (box[1], box[3] - 1):
            raise ValueError("Symbol component reaches its search border or is connected to character artwork")
        pixels.append((x, y))
        if len(pixels) > 1500:
            raise ValueError("Symbol component is too large; refusing to remove possible character artwork")
        for point in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
            if point not in visited and alpha[point]:
                visited.add(point)
                pending.append(point)
    bounds = [min(x for x, _ in pixels), min(y for _, y in pixels),
              max(x for x, _ in pixels) + 1, max(y for _, y in pixels) + 1]
    # Bind the exact mask shape, alpha and original RGB to this component.
    patch = Image.new("RGBA", (bounds[2] - bounds[0], bounds[3] - bounds[1]))
    source = raw.convert("RGB").load()
    for x, y in pixels:
        patch.putpixel((x - bounds[0], y - bounds[1]), source[x, y] + (alpha[x, y],))
    result = {"bounds": bounds, "pixelCount": len(pixels),
              "pixelSha256": sha(json.dumps(bounds).encode() + patch.tobytes())}
    return pixels, result


def override_for(args, job: dict, source: Path) -> dict:
    if args.qa_only or not args.overrides.is_file():
        return {}
    document = json.loads(args.overrides.read_text(encoding="utf-8"))
    rule = document.get("assets", {}).get(job["slug"], {})
    if rule and rule.get("sourceSha256") != file_sha(source):
        raise ValueError("Cleanup override does not match this exact original source SHA-256")
    return rule


def cleanup_alpha(alpha: Image.Image, raw: Image.Image, rule: dict, color: str) -> tuple[Image.Image, dict, Image.Image]:
    """Remove only audited, exterior background residue or isolated exact masks."""
    output = alpha.copy()
    removed = Image.new("L", alpha.size)
    report = {"background": None, "isolatedComponents": [], "isolatedRectangles": []}
    background = rule.get("backgroundCleanup")
    if background:
        boxes = background["sampleBoxes"]
        samples = []
        for box in boxes:
            if len(box) != 4 or not (0 <= box[0] < box[2] <= raw.width and 0 <= box[1] < box[3] <= raw.height):
                raise ValueError("Background sample box is outside the original source")
            samples.extend(raw.convert("RGB").crop(tuple(box)).get_flattened_data())
        if not samples or not all(key_family(pixel, color) for pixel in samples):
            raise ValueError("Audited background sample includes colors outside the planned key family")
        padding = background.get("colorEnvelopePadding", 12)
        max_alpha = background.get("maxResidualAlpha", 64)
        if not 0 <= padding <= 24 or not 0 <= max_alpha <= 64:
            raise ValueError("Background cleanup exceeds the audited narrow color/alpha limits")
        bounds = [[max(0, min(pixel[channel] for pixel in samples) - padding),
                   min(255, max(pixel[channel] for pixel in samples) + padding)] for channel in range(3)]
        original = raw.convert("RGB").load()
        pixels = output.load()
        mask = removed.load()
        width, height = raw.size
        candidate = bytearray(width * height)
        for y in range(height):
            for x in range(width):
                value = pixels[x, y][3]
                rgb = original[x, y]
                candidate[y * width + x] = int(value == 0 or (
                    value <= max_alpha and key_family(rgb, color)
                    and all(low <= value <= high for value, (low, high) in zip(rgb, bounds))
                ))
        seen = bytearray(width * height)
        queue = deque()

        def visit(x: int, y: int) -> None:
            index = y * width + x
            if candidate[index] and not seen[index]:
                seen[index] = 1
                queue.append((x, y))

        for x in range(width):
            visit(x, 0)
            visit(x, height - 1)
        for y in range(height):
            visit(0, y)
            visit(width - 1, y)
        count, highest = 0, 0
        while queue:
            x, y = queue.popleft()
            value = pixels[x, y][3]
            if value:
                mask[x, y] = value
                pixels[x, y] = (0, 0, 0, 0)
                count += 1
                highest = max(highest, value)
            if x:
                visit(x - 1, y)
            if x + 1 < width:
                visit(x + 1, y)
            if y:
                visit(x, y - 1)
            if y + 1 < height:
                visit(x, y + 1)
        report["background"] = {"method": "edge-connected-sampled-key-family-residue-only",
                                 "sampleBoxes": boxes, "observedRgbEnvelope": bounds,
                                 "colorEnvelopePadding": padding, "maxResidualAlphaAllowed": max_alpha,
                                 "removedPixels": count, "maximumRemovedAlpha": highest,
                                 "opaqueArtworkRemovalAllowed": False}
    for entry in rule.get("eraseComponents", []):
        pixels, actual = isolated_component(output, raw, entry)
        expected = {"bounds": entry["expectedBounds"], "pixelCount": entry["expectedPixelCount"],
                    "pixelSha256": entry["expectedPixelSha256"]}
        if not entry.get("reason") or actual != expected:
            raise ValueError("Exact isolated symbol component does not match its audited bounds/count/hash")
        alpha_pixels = output.load()
        mask_pixels = removed.load()
        for x, y in pixels:
            mask_pixels[x, y] = alpha_pixels[x, y][3]
            alpha_pixels[x, y] = (0, 0, 0, 0)
        report["isolatedComponents"].append({**entry, "actual": actual,
                                               "method": "bounded-seeded-connected-component-only"})
    for entry in rule.get("eraseRectangles", []):
        box = entry["box"]
        if not entry.get("reason") or len(box) != 4 or not (0 <= box[0] < box[2] <= alpha.width and 0 <= box[1] < box[3] <= alpha.height):
            raise ValueError("Each exact isolated mask needs a valid original-source bbox and reason")
        crop = output.crop(tuple(box)).getchannel("A")
        bounds = crop.getbbox()
        if not bounds or bounds[0] == 0 or bounds[1] == 0 or bounds[2] == crop.width or bounds[3] == crop.height:
            raise ValueError("Exact symbol mask must contain isolated artwork with a transparent border, without cutting a character")
        before = output.crop(tuple(box))
        removed.paste(crop, (box[0], box[1]))
        output.paste((0, 0, 0, 0), tuple(box))
        report["isolatedRectangles"].append({**entry, "removedCropSha256": sha(before.tobytes()),
                                              "nonzeroPixelsRemoved": sum(value > 0 for value in crop.get_flattened_data()),
                                              "transparentBorderVerified": True})
    return output, report, removed


def repartition_rows(image: Image.Image, split: int | None) -> tuple[Image.Image, dict]:
    """Use a verified transparent seam while preserving ideal per-row coordinates."""
    ideal = image.height // 2
    split = ideal if split is None else split
    if type(split) is not int or not 1 <= split < image.height:
        raise ValueError("rowSplitY must be an integer inside the actual source")
    if image.getchannel("A").crop((0, split, image.width, split + 1)).getbbox():
        raise ValueError("Chosen horizontal row seam crosses visible artwork")
    if split == ideal:
        return image.copy(), {"idealRowSplitY": ideal, "actualRowSplitY": split,
                              "sharedVerticalPadding": 0, "preparedSize": list(image.size)}
    padding = abs(split - ideal) + 1
    cell_height = ideal + padding * 2
    output = Image.new("RGBA", (image.width, cell_height * 2))
    for row, (top, bottom) in enumerate(((0, split), (split, image.height))):
        # The same padding is added to each ideal local coordinate y-row*ideal.
        # Only the verified-empty seam moves; no drawing is cropped or recentered.
        offset = row * cell_height + padding + top - row * ideal
        output.alpha_composite(image.crop((0, top, image.width, bottom)), (0, offset))
    if sum(output.getchannel("A").get_flattened_data()) != sum(image.getchannel("A").get_flattened_data()):
        raise ValueError("Row repartition lost or duplicated visible alpha")
    return output, {"idealRowSplitY": ideal, "actualRowSplitY": split,
                    "sharedVerticalPadding": padding, "preparedSize": list(output.size),
                    "originalLocalCoordinatesPreserved": True,
                    "rowAlphaSumPreserved": True, "chosenSeamFullyTransparent": True}


def repartition_columns(image: Image.Image, splits: list | None) -> tuple[Image.Image, dict]:
    """Move only verified transparent separators, with equal padding on all eight cells."""
    ideal_width, row_height = image.width // 4, image.height // 2
    ideal_splits = [ideal_width * column for column in (1, 2, 3)]
    splits = [ideal_splits.copy(), ideal_splits.copy()] if splits is None else splits
    if len(splits) != 2 or any(len(row) != 3 for row in splits):
        raise ValueError("columnSplitsByRow must contain three separator columns for each row")
    padding = 0
    for row, boundaries in enumerate(splits):
        if any(type(value) is not int for value in boundaries) or not 0 < boundaries[0] < boundaries[1] < boundaries[2] < image.width:
            raise ValueError("Column separator positions must be ordered integers inside the source")
        for actual, ideal in zip(boundaries, ideal_splits):
            if image.getchannel("A").crop((actual, row * row_height, actual + 1, (row + 1) * row_height)).getbbox():
                raise ValueError("Chosen vertical column seam crosses visible artwork")
            padding = max(padding, abs(actual - ideal))
    if not padding:
        return image.copy(), {"idealColumnSplits": ideal_splits, "actualColumnSplitsByRow": splits,
                              "sharedHorizontalPadding": 0, "preparedSize": list(image.size)}
    padding += 1
    cell_width = ideal_width + padding * 2
    output = Image.new("RGBA", (cell_width * 4, image.height))
    for row, boundaries in enumerate(splits):
        edges = [0, *boundaries, image.width]
        for column in range(4):
            left, right = edges[column:column + 2]
            offset = column * cell_width + padding + left - column * ideal_width
            output.alpha_composite(image.crop((left, row * row_height, right, (row + 1) * row_height)),
                                   (offset, row * row_height))
    if sum(output.getchannel("A").get_flattened_data()) != sum(image.getchannel("A").get_flattened_data()):
        raise ValueError("Column repartition lost or duplicated visible alpha")
    return output, {"idealColumnSplits": ideal_splits, "actualColumnSplitsByRow": splits,
                    "sharedHorizontalPadding": padding, "preparedSize": list(output.size),
                    "originalLocalCoordinatesPreserved": True, "columnAlphaSumPreserved": True,
                    "chosenSeamsFullyTransparent": True}


def clean_green_edge(image: Image.Image, raw: Image.Image, key: str) -> tuple[Image.Image, dict]:
    if key.upper() != "#00FF00":
        return image.copy(), {"method": "preserve-intentional-green-on-magenta-designs", "changedPixels": 0}
    red, green, blue, alpha = image.split()
    original_red, original_green, original_blue = raw.convert("RGB").split()
    excess = ImageChops.subtract(original_green, ImageChops.lighter(original_red, original_blue)).point(lambda value: 255 if value > 4 else 0)
    edge = alpha.filter(ImageFilter.MinFilter(15)).point(lambda value: 255 if value < 252 else 0)
    visible = alpha.point(lambda value: 255 if value > 0 else 0)
    mask = ImageChops.multiply(ImageChops.multiply(excess, edge), visible)
    replacement = ImageChops.add(red, blue, scale=2)
    output = Image.merge("RGBA", (red, Image.composite(replacement, green, mask), blue, alpha))
    if output.getchannel("A").tobytes() != alpha.tobytes():
        raise ValueError("Edge despill changed alpha")
    return output, {"method": "Original source G-max(R,B)>4 intersected with seven-source-pixel alpha edge and visible alpha; replace only G by floor((R+B)/2)",
                    "changedPixels": mask.histogram()[255], "alphaUnchanged": True,
                    "redAndBlueUnchanged": True, "alphaSha256": sha(alpha.tobytes()),
                    "maskSha256": sha(mask.tobytes())}


def normalize_checked(image: Image.Image, floor: int, module) -> tuple[Image.Image, dict, dict]:
    prepared = image.copy()
    if floor:
        prepared.putalpha(prepared.getchannel("A").point(lambda alpha: 0 if alpha <= floor else alpha))
    source_audit = audit_grid(prepared, final=False)
    left, top, right, bottom = source_audit["sharedAlphaBounds"]
    expected_scale = min(363 / (right - left), 273 / (bottom - top))
    if expected_scale > 1:
        raise ValueError(f"Refusing source upsampling: required uniformScale={expected_scale:.6f} > 1")
    atlas, report = module.normalize(image, floor, cell_size=CELL)
    if report["uniformScale"] > 1 or abs(report["uniformScale"] - expected_scale) > 1e-12:
        raise ValueError("Normalizer changed the expected shared downscale")
    report["sourceAudit"] = source_audit
    report["artworkNeverUpscaled"] = True
    report["registration"] = "one-shared-union-one-uniform-scale-one-fixed-offset"
    return atlas, report, audit_grid(atlas, final=True)


def verify_inputs(job: dict) -> dict:
    slug = job["slug"]
    if not slug or any(char not in "abcdefghijklmnopqrstuvwxyz0123456789-" for char in slug):
        raise ValueError("Invalid male slug")
    if job["target"] != f"src/assets/pets/male-{slug}-atlas.png":
        raise ValueError("Unexpected runtime target in jobs manifest")
    key = "#FF00FF" if slug in {"dragknight", "elfprince"} else "#00FF00"
    if job["backgroundKey"].upper() != key:
        raise ValueError("Incorrect chroma key: green clothing must use magenta")
    expected = job["finalSpecification"]
    if (expected["size"] != list(SIZE) or expected["cellSize"] != [CELL, CELL]
            or expected["columns"] != 4 or expected["rows"] != 2
            or expected["sharedVisibleHeightBudget"] != 273 or expected["baseline"] != 378):
        raise ValueError("Unexpected final atlas specification")
    prompt = repo_path(job["prompt"])
    if file_sha(prompt) != job["promptSha256"]:
        raise ValueError("Prompt hash does not match the reviewed generation job")
    refs = []
    for expected_ref in job["inputImages"]:
        path = repo_path(expected_ref["path"])
        if file_sha(path) != expected_ref["sha256"]:
            raise ValueError(f"Reference hash mismatch: {path.name}")
        refs.append({"index": expected_ref["index"], "role": expected_ref["role"], **artifact(path)})
    if len(refs) != 2 or [ref["index"] for ref in refs] != [1, 2]:
        raise ValueError("Require complete male identity and separate female style references, in that order")
    return {"prompt": artifact(prompt), "references": refs}


def paths_for(job: dict, qa: bool, qa_dir: Path | None) -> dict[str, Path]:
    slug = job["slug"]
    base = (qa_dir or ROOT / ".cache/male-pet-postprocess-self-test").resolve() if qa else BASE
    if qa and not base.is_relative_to(ROOT / ".cache"):
        raise ValueError("QA outputs must remain under this repository's .cache directory")
    return {
        "alpha": base / f"keyed/male-{slug}-alpha.png",
        "prepared": base / f"keyed/male-{slug}-prepared-alpha.png",
        "cleanup_mask": base / f"previews/male-{slug}-cleanup-mask.png",
        "staged": base / f"processed/male-{slug}-atlas.png",
        "report": base / f"reports/male-{slug}-normalization.json",
        "light": base / f"previews/male-{slug}-light.png",
        "dark": base / f"previews/male-{slug}-dark.png",
        "contact": base / f"previews/male-{slug}-contact.png",
        "gif": base / f"previews/male-{slug}-walk-8fps.gif",
        "runtime": repo_path(job["target"]),
    }


def key_source(source: Path, output: Path, color: str, skill_dir: Path) -> dict:
    helper = (skill_dir / "remove_chroma_key.py").resolve()
    if not helper.is_file():
        raise ValueError(f"Existing imagegen chroma helper not found: {helper}")
    cache_path = output.with_suffix(".keying.json")
    signature = {"sourceSha256": file_sha(source), "helperSha256": file_sha(helper),
                 "plannedKeyColor": color.upper(), "autoKey": "border",
                 "transparentThreshold": 16, "opaqueThreshold": 96,
                 "spillCleanup": True, "edgeFeather": 0, "edgeContract": 0}
    if cache_path.is_file() and output.is_file():
        cached = json.loads(cache_path.read_text(encoding="utf-8"))
        if cached.get("signature") == signature and cached.get("alphaSha256") == file_sha(output):
            return cached["keying"]
    source_image = read_image(source)
    if source_image.width % 4 or source_image.height % 2:
        raise ValueError("Returned source dimensions do not divide into 4x2 cells")
    rgb = source_image.convert("RGB")
    samples = [rgb.getpixel((x, y))
               for x, y in ((0, 0), (rgb.width - 1, 0), (0, rgb.height - 1),
                            (rgb.width - 1, rgb.height - 1))]
    sampled = tuple(int(median(pixel[channel] for pixel in samples)) for channel in range(3))
    expected = tuple(int(color[index:index + 2], 16) for index in (1, 3, 5))
    if not key_family(sampled, color):
        raise ValueError(f"Source corner key {sampled} does not match planned {color}; inspect the source")
    command = [sys.executable, str(helper), "--input", str(source), "--out", str(output),
               "--key-color", color, "--auto-key", "border", "--soft-matte",
               "--transparent-threshold", "16", "--opaque-threshold", "96",
               "--spill-cleanup", "--edge-feather", "0", "--edge-contract", "0", "--force"]
    result = subprocess.run(command, check=True, capture_output=True, text=True)
    used = re.search(r"Key color: (#[0-9a-fA-F]{6})", result.stdout)
    if not used:
        raise ValueError("Chroma helper did not report its actual sampled key color")
    report = {"helper": display_path(helper), "helperSha256": file_sha(helper),
            "plannedKeyColor": color, "actualKeyColor": used.group(1).upper(),
            "sampledCornerMedian": list(sampled), "distanceFromIdealKey": max(abs(a - b) for a, b in zip(sampled, expected)),
            "keyFamilyVerified": True, "autoKey": "border",
            "softMatte": True, "transparentThreshold": 16, "opaqueThreshold": 96,
            "spillCleanup": True, "edgeFeather": 0, "edgeContract": 0}
    write_json(cache_path, {"signature": signature, "alphaSha256": file_sha(output), "keying": report})
    return report


def save_qa(atlas: Image.Image, paths: dict, module) -> dict:
    previews = []
    for key, color in (("light", (245, 245, 245)), ("dark", (30, 34, 44))):
        background = Image.new("RGBA", atlas.size, color + (255,))
        background.alpha_composite(atlas)
        previews.append(save_png(background.convert("RGB"), paths[key]))
    previews.append(save_png(module.contact_sheet(atlas, cell_size=CELL), paths["contact"]))
    frames = []
    for column in range(4):
        frame = atlas.crop((column * CELL, 0, (column + 1) * CELL, CELL))
        panel = Image.new("RGB", (CELL * 2, CELL + 24))
        draw = ImageDraw.Draw(panel)
        for index, (color, title) in enumerate((((245, 245, 245), "Light / walk at 8 fps"),
                                                ((30, 34, 44), "Dark / walk at 8 fps"))):
            tile = Image.new("RGBA", (CELL, CELL), color + (255,))
            tile.alpha_composite(frame)
            panel.paste(tile.convert("RGB"), (index * CELL, 24))
            draw.rectangle((index * CELL, 0, (index + 1) * CELL, 23), fill=color)
            draw.text((index * CELL + 8, 6), title,
                      fill=(35, 35, 35) if index == 0 else (235, 235, 235))
        frames.append(panel)
    # Share a palette between frames to avoid palette flicker. GIF timing has
    # only 10ms precision, so alternate 120/130ms for an exact 500ms cycle.
    palette_source = Image.new("RGB", (frames[0].width, frames[0].height * 4))
    for index, frame in enumerate(frames):
        palette_source.paste(frame, (0, index * frame.height))
    palette = palette_source.quantize(colors=256)
    converted = [frame.quantize(palette=palette, dither=Image.Dither.NONE) for frame in frames]
    paths["gif"].parent.mkdir(parents=True, exist_ok=True)
    converted[0].save(paths["gif"], format="GIF", save_all=True, append_images=converted[1:],
                      duration=GIF_DURATIONS, loop=0, disposal=2, optimize=False)
    previews.append({**artifact(paths["gif"]), "qaOnly": True, "frames": 4,
                     "frameDurationsMs": GIF_DURATIONS, "cycleMs": 500, "averageFps": 8})
    return {"artifacts": previews, "gifIsRuntimeAsset": False}


def process(job: dict, paths: dict, source: Path, qa: bool, args, module) -> dict:
    inputs = verify_inputs(job)
    if not source.is_file():
        raise ValueError(f"Source has not arrived: {display_path(source)}")
    source_before = file_sha(source)
    source_image = read_image(source)
    keying = key_source(source, paths["alpha"], job["backgroundKey"], args.skill_scripts)
    alpha = read_image(paths["alpha"], rgba=True)
    if alpha.size != source_image.size:
        raise ValueError("Chroma helper changed the actual source dimensions")
    rule = override_for(args, job, source)
    cleaned, cleanup, mask = cleanup_alpha(alpha, source_image, rule, job["backgroundKey"])
    cleaned, despill = clean_green_edge(cleaned, source_image, job["backgroundKey"])
    prepared, rows = repartition_rows(cleaned, rule.get("rowSplitY"))
    prepared, columns = repartition_columns(prepared, rule.get("columnSplitsByRow"))
    prepared_artifact = save_png(prepared, paths["prepared"])
    mask_artifact = save_png(mask, paths["cleanup_mask"])
    atlas, normalization, audit = normalize_checked(prepared, args.alpha_floor, module)
    if file_sha(source) != source_before:
        raise ValueError("Source changed during processing; refusing to publish a report")
    staged = save_png(atlas, paths["staged"])
    previews = save_qa(atlas, paths, module)
    record = {
        "version": 1, "slug": job["slug"], "characterId": job["characterId"],
        "state": "qa-fixture-only-not-male-artwork" if qa else "processed-awaiting-visual-acceptance",
        "qaFixtureOnly": qa, "maleArtworkCompleted": False, "installed": False,
        "networkCalls": 0, "source": {**artifact(source), "actualSize": list(source_image.size),
                                     "mode": source_image.mode, "originalPreserved": True},
        "jobsManifestSha256AtProcessing": file_sha(JOBS_PATH),
        **inputs, "keying": keying, "alphaIntermediate": artifact(paths["alpha"]),
        "cleanupOverrides": rule, "cleanupOverridesSha256": sha(json.dumps(rule, sort_keys=True).encode()),
        "cleanupOverridesPath": display_path(args.overrides) if rule else None,
        "cleanup": cleanup, "cleanupMask": mask_artifact,
        "edgeDespill": despill,
        "rowRepartition": rows, "columnRepartition": columns, "preparedAlpha": prepared_artifact,
        "normalizer": artifact(ROOT / "scripts/normalize-pet-atlas.py"),
        "normalization": normalization, "audit": audit,
        "stagedAtlas": {**staged, "size": list(atlas.size), "mode": atlas.mode},
        "target": job["target"], "runtime": None, "previews": previews,
        "visualAcceptance": "pending-human-identity-chibi-gait-pose-and-edge-review",
    }
    write_json(paths["report"], record)
    return record


def validate(job: dict, paths: dict, qa: bool) -> dict:
    inputs = verify_inputs(job)
    record = json.loads(paths["report"].read_text(encoding="utf-8"))
    if record.get("slug") != job["slug"] or record.get("qaFixtureOnly") != qa or record.get("target") != job["target"]:
        raise ValueError("Processing report does not belong to this slug/mode/target")
    if record["prompt"] != inputs["prompt"] or record["references"] != inputs["references"]:
        raise ValueError("Prompt or identity/style references changed after processing")
    tracked = [record["source"], record["alphaIntermediate"], record["preparedAlpha"], record["cleanupMask"], record["stagedAtlas"],
               record["normalizer"], *record["previews"]["artifacts"]]
    for entry in tracked:
        path = repo_path(entry["path"])
        if file_sha(path) != entry["sha256"]:
            raise ValueError(f"Changed/missing processing artifact: {entry['path']}")
    if repo_path(record["alphaIntermediate"]["path"]) != paths["alpha"] or repo_path(record["stagedAtlas"]["path"]) != paths["staged"]:
        raise ValueError("Processing report references an unexpected staging location")
    scale = record["normalization"]["uniformScale"]
    if not 0 < scale <= 1 or record["normalization"]["cellSize"] != CELL:
        raise ValueError("Invalid uniform downscale in processing record")
    alpha = read_image(paths["alpha"], rgba=True)
    atlas = read_image(paths["staged"], rgba=True)
    raw = read_image(repo_path(record["source"]["path"]))
    rule = record["cleanupOverrides"]
    override_path = record.get("cleanupOverridesPath") or (display_path(BASE / "cleanup-overrides.json") if rule else None)
    if override_path:
        override_document = json.loads(repo_path(override_path).read_text(encoding="utf-8"))
        current_rule = override_document.get("assets", {}).get(job["slug"], {})
        if current_rule != rule:
            raise ValueError("Cleanup/seam rules changed after processing; reprocess before validation or installation")
    if rule and rule.get("sourceSha256") != file_sha(repo_path(record["source"]["path"])):
        raise ValueError("Recorded cleanup mask does not match the original source")
    cleaned, cleanup, mask = cleanup_alpha(alpha, raw, rule, job["backgroundKey"])
    cleaned, despill = clean_green_edge(cleaned, raw, job["backgroundKey"])
    prepared, row_report = repartition_rows(cleaned, rule.get("rowSplitY"))
    prepared, column_report = repartition_columns(prepared, rule.get("columnSplitsByRow"))
    if prepared.tobytes() != read_image(paths["prepared"], rgba=True).tobytes() or row_report != record["rowRepartition"] or column_report != record["columnRepartition"] or cleanup != record["cleanup"] or despill != record["edgeDespill"]:
        raise ValueError("Audited cleanup/repartition no longer matches the prepared pixels")
    # Recompute in memory as well as checking hashes, without writing anything.
    expected, normalization, actual_audit = normalize_checked(prepared, record["normalization"]["alphaFloor"], normalizer())
    if expected.tobytes() != atlas.tobytes() or actual_audit != record["audit"]:
        raise ValueError("Staged atlas no longer matches a fresh shared normalization/audit")
    if normalization["uniformScale"] != scale:
        raise ValueError("Recorded normalization scale is inconsistent")
    source = read_image(repo_path(record["source"]["path"]))
    if list(source.size) != record["source"]["actualSize"] or source.size != alpha.size:
        raise ValueError("Actual returned source dimensions no longer match the report")
    with Image.open(paths["gif"]) as gif:
        durations = []
        for index in range(gif.n_frames):
            gif.seek(index)
            durations.append(gif.info.get("duration"))
        if durations != GIF_DURATIONS or gif.n_frames != 4:
            raise ValueError("QA GIF does not preserve four frames and the 8fps average cycle")
    if record.get("installed"):
        runtime = record.get("runtime")
        if qa or not runtime or repo_path(runtime["path"]) != paths["runtime"] or file_sha(paths["runtime"]) != runtime["sha256"]:
            raise ValueError("Installed runtime is missing, changed, or belongs to a QA fixture")
        if runtime["sha256"] != record["stagedAtlas"]["sha256"]:
            raise ValueError("Installed runtime differs from the validated staged atlas")
    return record


def install(job: dict, paths: dict, args) -> dict:
    record = validate(job, paths, qa=False)
    target = paths["runtime"]
    if target.exists() and file_sha(target) != record["stagedAtlas"]["sha256"] and not args.replace_installed:
        raise ValueError("Different runtime artwork exists; use --replace-installed only after reviewing the replacement")
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(paths["staged"].read_bytes())
    if file_sha(target) != record["stagedAtlas"]["sha256"]:
        raise ValueError("Installed bytes failed read-back verification")
    record.update(state="installed-awaiting-catalog-integration", installed=True,
                  runtime=artifact(target),
                  visualAcceptance="installation-explicitly-requested-after-root-visual-review")
    write_json(paths["report"], record)
    validate(job, paths, qa=False)
    return record


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--slug", help="Process or validate one male; otherwise consider arrived jobs only")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--validate", action="store_true", help="Read-only hash, pixel, alpha-border, normalization and GIF audit")
    mode.add_argument("--install", action="store_true", help="Install one already-staged male after explicit visual acceptance")
    parser.add_argument("--qa-only", action="store_true", help="Use isolated fixture outputs; can never install male artwork")
    parser.add_argument("--source", type=Path, help="QA-only source override; requires one slug and --qa-only")
    parser.add_argument("--qa-dir", type=Path, help="Optional isolated fixture directory under repository .cache")
    parser.add_argument("--alpha-floor", type=int, default=0, help="Discard only alpha <= this documented noise floor before shared normalization")
    parser.add_argument("--skill-scripts", type=Path, default=Path.home() / ".codex/skills/.system/imagegen/scripts")
    parser.add_argument("--overrides", type=Path, default=BASE / "cleanup-overrides.json", help="Audited per-slug cleanup and row seam rules, bound to exact source SHA-256")
    parser.add_argument("--replace-installed", action="store_true", help="Allow replacing different installed bytes with reviewed staged art")
    args = parser.parse_args()
    try:
        if not 0 <= args.alpha_floor <= 254:
            raise ValueError("--alpha-floor must be from 0 to 254")
        if args.qa_only and args.install:
            raise ValueError("QA fixtures cannot be installed")
        if (args.source or args.qa_dir) and (not args.qa_only or not args.slug):
            raise ValueError("Source/directory overrides require --qa-only and one --slug")
        if args.install and not args.slug:
            raise ValueError("Install exactly one visually reviewed male with --slug")
        manifest = json.loads(JOBS_PATH.read_text(encoding="utf-8"))
        all_jobs = manifest["jobs"]
        jobs = [job for job in all_jobs if not args.slug or job["slug"] == args.slug]
        if not jobs or len({job["slug"] for job in jobs}) != len(jobs):
            raise ValueError("Missing or duplicate male slug in jobs manifest")
        completed, pending = [], []
        for job in jobs:
            paths = paths_for(job, args.qa_only, args.qa_dir)
            source = args.source.resolve() if args.source else repo_path(job["rawSourceTarget"])
            required = paths["report"] if args.validate or args.install else source
            if not required.is_file() and not args.slug:
                pending.append(job["slug"])
                continue
            if args.install:
                record = install(job, paths, args)
            elif args.validate:
                record = validate(job, paths, args.qa_only)
            else:
                record = process(job, paths, source, args.qa_only, args, normalizer())
                validate(job, paths, args.qa_only)
            completed.append({"slug": job["slug"], "state": record["state"],
                              "actualSourceSize": record["source"]["actualSize"],
                              "uniformScale": record["normalization"]["uniformScale"],
                              "distinctFrames": record["audit"]["distinctVisibleFrames"],
                              "report": display_path(paths["report"])})
        print(json.dumps({"action": "validated-read-only" if args.validate else "installed" if args.install else "processed-offline",
                          "qaFixtureOnly": args.qa_only, "networkCalls": 0,
                          "completedThisOperation": completed, "notProcessedPendingInput": pending,
                          "catalogChanged": False}, ensure_ascii=False))
    except (OSError, ValueError, KeyError, TypeError, subprocess.CalledProcessError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
