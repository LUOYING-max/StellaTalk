#!/usr/bin/env python3
"""Re-export the original human pet art at 3x pixel density, without API calls."""

import hashlib
import importlib.util
import json
import shutil
from datetime import datetime, timezone
from pathlib import Path

from PIL import Image, ImageChops, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "output/imagegen/conversation-pet-legacy-hd"
CACHE = ROOT / ".cache/pet-legacy-hd"
CELL = 384
CHARACTERS = (
    "dusk-star", "tide-maid", "crystal-cat", "frost-dragon", "crimson-moon",
    "snowbell", "silver-cross", "jade-rose", "amber-bloom", "ruby-hood",
)
WARM = {"crimson-moon", "amber-bloom", "ruby-hood"}
DESPILL = WARM | {"dusk-star", "silver-cross"}
STRICT_GREEN_DESPILL = {"crystal-cat", "frost-dragon"}


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def module(name, file):
    spec = importlib.util.spec_from_file_location(name, ROOT / "scripts" / file)
    result = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(result)
    return result


def clean_edge(image, original_rgb, slug, floor):
    """Correct known key spill in non-green designs; preserve the entire alpha."""
    if slug not in DESPILL | STRICT_GREEN_DESPILL:
        return image, {"method": "preserve original colours", "changedPixels": 0}
    red, green, blue, alpha = image.split()
    original_alpha = hashlib.sha256(alpha.tobytes()).hexdigest()
    raw_red, raw_green, raw_blue = original_rgb.convert("RGB").split()
    anchor = ImageChops.lighter(raw_red, raw_blue)
    threshold = 20 if slug in STRICT_GREEN_DESPILL else 4
    excess = ImageChops.subtract(raw_green, anchor).point(lambda v: 255 if v > threshold else 0)
    edge = alpha.filter(ImageFilter.MinFilter(15)).point(lambda v: 255 if v < 252 else 0)
    visible = alpha.point(lambda v: 255 if v > floor else 0)
    # The keyer may have already capped G, leaving an opaque yellow/olive rim
    # that is no longer identifiable in the keyed RGB. Identify spill in the
    # untouched source instead. Green-free designs permit this mask throughout
    # visible artwork; cool designs retain the stricter narrow-edge mask.
    mask = ImageChops.multiply(excess, visible)
    if slug in STRICT_GREEN_DESPILL:
        mask = ImageChops.multiply(mask, edge)
    replacement = Image.blend(red, blue, 0.5)
    result = Image.merge("RGBA", (red, Image.composite(replacement, green, mask), blue, alpha))
    assert hashlib.sha256(result.getchannel("A").tobytes()).hexdigest() == original_alpha
    return result, {
        "method": f"Untouched source G-max(R,B)>{threshold} intersected with visible keyed alpha"
                  + (" and its seven-source-pixel edge" if slug in STRICT_GREEN_DESPILL else " in designs without intentional green")
                  + "; keyed G=(R+B)/2, R/B/alpha preserved; intrinsic cyan/blue where B>=G is not selected.",
        "changedPixels": mask.histogram()[255],
        "alphaUnchanged": True,
    }


def audit_image(image, rows):
    frames = [image.crop((c * CELL, r * CELL, (c + 1) * CELL, (r + 1) * CELL))
              for r in range(rows) for c in range(4)]
    digests, bounds = [], []
    for cell in frames:
        alpha = cell.getchannel("A")
        box = alpha.getbbox()
        assert box, "empty frame"
        for edge in ((0, 0, CELL, 1), (0, CELL - 1, CELL, CELL),
                     (0, 0, 1, CELL), (CELL - 1, 0, CELL, CELL)):
            assert alpha.crop(edge).getextrema()[1] == 0, "nontransparent frame edge"
        digests.append(hashlib.sha256(cell.tobytes()).hexdigest())
        bounds.append(box)
    assert len(set(digests)) == len(frames), "duplicate frames"
    return {"frames": len(frames), "distinctFrames": len(set(digests)),
            "frameAlphaBounds": bounds, "fourEdgesTransparent": True,
            "maxVisibleHeight": max(b[3] - b[1] for b in bounds)}


def comparison(old, new, rows):
    """Compare the old and new idle/typing frame at the same 200 CSS px, DPR 2."""
    column, row = (0, 1) if rows == 2 else (0, 0)
    old_cell = old.crop((column * 128, row * 128, (column + 1) * 128, (row + 1) * 128))
    new_cell = new.crop((column * CELL, row * CELL, (column + 1) * CELL, (row + 1) * CELL))
    canvas = Image.new("RGB", (800, 800))
    for panel, background in enumerate(((247, 247, 247), (30, 34, 44))):
        for index, cell in enumerate((old_cell, new_cell)):
            tile = Image.new("RGBA", (400, 400), background + (255,))
            tile.alpha_composite(cell.resize((400, 400), Image.Resampling.BICUBIC))
            canvas.paste(tile.convert("RGB"), (index * 400, panel * 400))
    return canvas


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    (CACHE / "before").mkdir(parents=True, exist_ok=True)
    base = module("pet_base_hd", "normalize-pet-atlas.py")
    interaction = module("pet_interaction_hd", "normalize-pet-interactions.py")
    previous_path = OUT / "manifest.json"
    previous = json.loads(previous_path.read_text(encoding="utf-8")) if previous_path.exists() else {}
    previous_entries = {e["output"]: e for e in previous.get("assets", [])}
    entries = []
    for slug in CHARACTERS:
        character = f"character-{slug}"
        for kind, rows in (("base", 2), ("interaction", 4)):
            stem = character if kind == "base" else f"{character}-interactions"
            directory = "conversation-pets" if kind == "base" else "conversation-pet-interactions"
            source_path = ROOT / f"output/imagegen/{directory}/{stem}-source.png"
            alpha_path = ROOT / f"output/imagegen/{directory}/{stem}-alpha.png"
            runtime_path = ROOT / f"src/assets/pets/{stem}.png"
            backup = CACHE / "before" / runtime_path.name
            if not backup.exists():
                shutil.copy2(runtime_path, backup)
            floor = (15 if kind == "base" else 24) if slug == "jade-rose" else 9
            if kind == "base" and slug in {"dusk-star", "tide-maid", "crimson-moon", "snowbell"}:
                floor = 0
            with Image.open(alpha_path) as original, Image.open(source_path) as raw:
                image, despill = clean_edge(original.convert("RGBA"), raw, slug, floor)
            if kind == "base":
                seams = [[0, 384, 768, 1148, 1536], [0, 384, 768, 1152, 1536]] if slug == "crystal-cat" else None
                atlas, report = base.normalize(image, floor, seams, cell_size=CELL)
                preview = base.contact_sheet(atlas, cell_size=CELL)
            else:
                atlas, report = interaction.normalize(image, floor, columns=4, rows=4,
                                                      cell_size=CELL, registration="grid")
                preview = interaction.preview(atlas, columns=4, rows=4, cell_size=CELL)
            assert report["uniformScale"] <= 1, f"refusing artwork enlargement: {stem}"
            technical = audit_image(atlas, rows)
            atlas.save(runtime_path, optimize=True)
            preview.save(CACHE / f"{stem}-preview.png", optimize=True)
            with Image.open(backup) as old:
                comparison(old, atlas, rows).save(CACHE / f"{stem}-comparison.png", optimize=True)
            report.update({"source": source_path.relative_to(ROOT).as_posix(),
                           "alphaSource": alpha_path.relative_to(ROOT).as_posix(),
                           "output": runtime_path.relative_to(ROOT).as_posix(),
                           "edgeDespill": despill, "registration": "grid",
                           "method": "Original source pixels, one shared scale/crop/offset for the entire sheet. "
                                     "No per-frame resize, recentering or foot registration.",
                           "audit": technical})
            report_path = OUT / f"{stem}-normalization.json"
            report_path.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
            key = runtime_path.relative_to(ROOT).as_posix()
            old = previous_entries.get(key, {})
            entries.append({"character": character, "kind": kind, "output": key,
                            "source": source_path.relative_to(ROOT).as_posix(), "sourceSha256": sha(source_path),
                            "alphaSource": alpha_path.relative_to(ROOT).as_posix(), "alphaSourceSha256": sha(alpha_path),
                            "actualSourceSize": list(image.size), "finalSize": list(atlas.size),
                            "columns": 4, "rows": rows, "cellSize": CELL,
                            "previousCellSize": 128, "previousSha256": old.get("previousSha256", sha(backup)),
                            "sha256": sha(runtime_path), "bytes": runtime_path.stat().st_size,
                            "uniformScale": report["uniformScale"], "alphaFloor": floor,
                            "normalizationReport": report_path.relative_to(ROOT).as_posix(),
                            "edgeDespill": despill, "audit": technical,
                            "status": "processed-awaiting-visual-acceptance"})
    manifest = {"status": "processed-awaiting-visual-acceptance", "updatedAt": datetime.now(timezone.utc).isoformat(),
                "method": "Local re-export from preserved original source/alpha; no image API calls.",
                "cellSize": CELL, "visibleHeightBudget": 273, "baseline": 378,
                "cssFrameSizes": [160, 184, 200], "artworkNeverUpscaled": True,
                "registration": "grid", "processedAssets": len(entries),
                "processedFrames": sum(e["audit"]["frames"] for e in entries),
                "totalRuntimeBytes": sum(e["bytes"] for e in entries), "assets": entries}
    previous_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({k: v for k, v in manifest.items() if k != "assets"}))


if __name__ == "__main__":
    main()
