#!/usr/bin/env python3
"""Build the user supplied basic sticker pack without changing its sources."""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import math
from pathlib import Path

from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parents[1]
PACK = "builtin-stickers-1119"


def prepare(path: Path) -> tuple[bytes, str, dict]:
    with Image.open(path) as source:
        if source.format == "GIF" and getattr(source, "n_frames", 1) > 1:
            frames, durations = [], []
            step = math.ceil(source.n_frames / 180)
            for index in range(source.n_frames):
                source.seek(index)
                duration = max(10, int(source.info.get("duration", 100)))
                if index % step == 0:
                    frame = source.convert("RGBA")
                    frame.thumbnail((96, 96), Image.Resampling.LANCZOS)
                    frames.append(frame.quantize(colors=64, method=Image.Quantize.FASTOCTREE))
                    durations.append(duration)
                else:
                    durations[-1] += duration
            output = io.BytesIO()
            frames[0].save(output, "GIF", save_all=True, append_images=frames[1:],
                           duration=durations, loop=source.info.get("loop", 0),
                           disposal=2, optimize=True)
            data = output.getvalue()
            with Image.open(io.BytesIO(data)) as encoded:
                actual_duration = 0
                actual_frames = encoded.n_frames
                for index in range(actual_frames):
                    encoded.seek(index)
                    actual_duration += encoded.info.get("duration", 0)
            if actual_duration != sum(durations):
                raise ValueError("GIF timing changed during optimization")
            return data, "gif", {"frames": actual_frames, "sourceFrames": source.n_frames,
                    "durationMs": actual_duration, "size": frames[0].size}
        image = ImageOps.exif_transpose(source).convert("RGBA")
        image.thumbnail((768, 768), Image.Resampling.LANCZOS)
        output = io.BytesIO()
        image.save(output, "WEBP", quality=88, method=6)
        return output.getvalue(), "webp", {"frames": 1, "size": image.size}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    args = parser.parse_args()
    files = sorted((p for p in args.source.iterdir()
                    if p.suffix.lower() in {".png", ".jpg", ".jpeg", ".webp", ".gif"}),
                   key=lambda p: (int(p.stem.split("-")[0]), p.name))
    output = ROOT / "public/media-packs/sticker-packs" / PACK / "items"
    output.mkdir(parents=True, exist_ok=True)
    items, records = [], []
    for index, path in enumerate(files, 1):
        data, ext, info = prepare(path)
        if len(data) > 512 * 1024 or info["frames"] > 200:
            raise ValueError(f"Sticker exceeds limits: {path.name}")
        sha = hashlib.sha256(data).hexdigest()
        asset = output / f"{sha}.{ext}"
        asset.write_bytes(data)
        items.append({"id": f"basic-{index:02}", "name": f"基础表情{index:02}",
                      "url": "/" + asset.relative_to(ROOT / "public").as_posix(),
                      "mimeType": "image/" + ext, "byteSize": len(data),
                      "width": info["size"][0], "height": info["size"][1],
                      "sha256": sha, "tags": ["基础表情"]})
        records.append({"source": path.name,
                        "sourceSha256": hashlib.sha256(path.read_bytes()).hexdigest(),
                        "assetSha256": sha, **info})
    pack = {"id": PACK, "name": "日常基础表情", "description": "69 个日常聊天表情，下载后可离线使用。",
            "revision": 1, "updatedAt": "2026-11-19T12:00:00Z", "coverUrl": items[0]["url"],
            "itemCount": len(items), "byteSize": sum(i["byteSize"] for i in items), "items": items}
    (output.parent.parent / "manifest.json").write_text(
        json.dumps({"version": 1, "packs": [pack]}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    (ROOT / "docs/basic-sticker-import.json").write_text(
        json.dumps({"version": 1, "packId": PACK, "items": records}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Imported {len(items)} stickers, {pack['byteSize']} bytes")


if __name__ == "__main__":
    main()
