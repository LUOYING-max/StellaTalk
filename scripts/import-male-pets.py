#!/usr/bin/env python3
"""Extract static, transparent front-view companions from supplied turnarounds.

No image generation or artificial animation frames are used. The source artwork
is preserved, with only exterior white matte, a drawing baseline, and empty
space removed before one proportional downscale into the runtime canvas.
"""
from __future__ import annotations

import argparse
from collections import deque
import hashlib
import json
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
SLUGS = (
    "jiangshu", "luzhi", "xieguanlan", "knight", "mage", "demonlord",
    "dragknight", "elfprince", "priest", "assassin", "king",
)


def extract(path: Path) -> tuple[Image.Image, dict]:
    with Image.open(path) as opened:
        source = opened.convert("RGB")
    if source.width != 1536 or source.height != 1024:
        raise ValueError(f"Unexpected turnaround dimensions: {path.name}")
    image = source.crop((0, 0, source.width // 3, source.height)).convert("RGBA")
    width, height = image.size
    pixels = image.load()
    # The thin grey drawing baseline is below the shoes. Remove it only when a
    # near-bottom row spans at least three quarters of the entire front panel.
    bottom = height
    for y in range(int(height * .93), height):
        marked = sum(min(pixels[x, y][:3]) < 250 for x in range(width))
        if marked > width * .75:
            bottom = y
            break
    if bottom < height:
        image.paste((255, 255, 255, 255), (0, bottom, width, height))
    # Flood only exterior near-white pixels. White clothes enclosed by their
    # original outlines remain opaque; global white-to-alpha would erase them.
    exterior = bytearray(width * height)
    queue: deque[tuple[int, int]] = deque()

    def visit(x: int, y: int) -> None:
        index = y * width + x
        if exterior[index] or min(pixels[x, y][:3]) < 235:
            return
        exterior[index] = 1
        queue.append((x, y))

    for x in range(width):
        visit(x, 0)
        visit(x, height - 1)
    for y in range(height):
        visit(0, y)
        visit(width - 1, y)
    while queue:
        x, y = queue.popleft()
        if x: visit(x - 1, y)
        if x + 1 < width: visit(x + 1, y)
        if y: visit(x, y - 1)
        if y + 1 < height: visit(x, y + 1)
    for y in range(height):
        for x in range(width):
            if exterior[y * width + x]:
                pixels[x, y] = (0, 0, 0, 0)
    bounds = image.getchannel("A").getbbox()
    if not bounds:
        raise ValueError(f"No visible front view: {path.name}")
    figure = image.crop(bounds)
    figure.thumbnail((270, 273), Image.Resampling.LANCZOS)
    canvas = Image.new("RGBA", (384, 384))
    offset = ((384 - figure.width) // 2, 378 - figure.height)
    canvas.alpha_composite(figure, offset)
    return canvas, {"frontPanel": [0, 0, width, height], "baselineRow": bottom,
                    "sourceBounds": bounds, "visibleSize": figure.size,
                    "canvas": canvas.size, "offset": offset, "layout": "single"}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    args = parser.parse_args()
    records = []
    for slug in SLUGS:
        matches = list(args.source.glob(f"*-{slug}.png"))
        if len(matches) != 1:
            raise ValueError(f"Require exactly one {slug} source")
        source = matches[0]
        image, record = extract(source)
        output = ROOT / "src/assets/pets" / f"male-{slug}.webp"
        image.save(output, "WEBP", lossless=True, method=6)
        record.update(id=f"character-{slug}", source=source.name,
                      sourceSha256=hashlib.sha256(source.read_bytes()).hexdigest(),
                      asset=output.relative_to(ROOT).as_posix(),
                      assetSha256=hashlib.sha256(output.read_bytes()).hexdigest())
        records.append(record)
    (ROOT / "docs/male-pet-import.json").write_text(
        json.dumps({"version": 1, "kind": "static-front-view", "items": records},
                   ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Imported {len(records)} static male companions")


if __name__ == "__main__":
    main()
