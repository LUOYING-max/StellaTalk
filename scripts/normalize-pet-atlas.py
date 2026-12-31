#!/usr/bin/env python3
"""Normalize an already keyed RGBA 4x2 atlas without changing per-frame scale.

Source cells may be rectangular (for example, 384x512 in a 1536x1024 atlas).
Output cells default to 128x128; --cell-size retains the same proportions
when exporting more of the original detail at a higher pixel density.

Requires Pillow. Remove the chroma-key background before running this script:
    python scripts/normalize-pet-atlas.py input-rgba.png output.png --preview preview.png
"""

import argparse
import json
from pathlib import Path

from PIL import Image, ImageDraw


COLUMNS = 4
ROWS = 2
CELL_SIZE = 128
MAX_VISIBLE_HEIGHT = 91
MAX_VISIBLE_WIDTH = 121
BASELINE = 126
FRAME_LABELS = ("walk 1", "walk 2", "walk 3", "walk 4", "idle", "sit", "drag", "react")


def checked_bounds(frame: Image.Image, index: int) -> tuple[int, int, int, int]:
    """Require nonempty artwork and an empty border separating adjacent cells."""
    alpha = frame.getchannel("A")
    bounds = alpha.getbbox()
    label = f"frame {index + 1} ({FRAME_LABELS[index]})"
    if bounds is None:
        raise ValueError(f"{label} is empty")
    if alpha.getextrema()[0] > 0:
        raise ValueError(f"{label} has no fully transparent pixels; remove its background first")
    width, height = frame.size
    left, top, right, bottom = bounds
    if left <= 0 or top <= 0 or right >= width or bottom >= height:
        raise ValueError(
            f"{label} touches a cell boundary; artwork may be clipped or bleed into an "
            "adjacent frame. Fix the source before normalization."
        )
    return bounds


def normalize(
    source: Image.Image,
    alpha_floor: int = 0,
    row_seams: list[list[int]] | None = None,
    *,
    cell_size: int = CELL_SIZE,
) -> tuple[Image.Image, dict]:
    if source.mode != "RGBA":
        raise ValueError("input must be an already keyed RGBA image; this script does not remove backgrounds")
    width, height = source.size
    if width % COLUMNS or height % ROWS:
        raise ValueError("input dimensions must divide exactly into 4 columns and 2 rows")
    frame_width, frame_height = width // COLUMNS, height // ROWS
    if frame_width < 3 or frame_height < 3:
        raise ValueError("input must contain eight equal cells at least 3x3 pixels in a 4x2 layout")
    if not 0 <= alpha_floor < 255:
        raise ValueError("alpha floor must be between 0 and 254")
    if not 16 <= cell_size <= 1024:
        raise ValueError("cell size must be between 16 and 1024")
    max_height = round(MAX_VISIBLE_HEIGHT * cell_size / CELL_SIZE)
    max_width = round(MAX_VISIBLE_WIDTH * cell_size / CELL_SIZE)
    baseline = round(BASELINE * cell_size / CELL_SIZE)
    if alpha_floor:
        source = source.copy()
        source.putalpha(source.getchannel("A").point(lambda alpha: 0 if alpha <= alpha_floor else alpha))

    seams = row_seams if row_seams is not None else [
        [column * frame_width for column in range(COLUMNS + 1)] for _ in range(ROWS)
    ]
    if (
        not isinstance(seams, list)
        or len(seams) != ROWS
        or any(
            not isinstance(row, list)
            or len(row) != COLUMNS + 1
            or any(type(value) is not int for value in row)
            or row[0] != 0
            or row[-1] != width
            or any(left >= right for left, right in zip(row, row[1:]))
            for row in seams
        )
    ):
        raise ValueError("row seams must contain two increasing lists of five integer boundaries from 0 to image width")
    # A character may cross an ideal grid boundary while still being separated
    # from its neighbor. Cut only through verified transparent columns, adding
    # the same padding to every frame to preserve the original grid anchors.
    padding = max(
        abs(value - column * frame_width)
        for row in seams for column, value in enumerate(row)
    )
    if padding:
        padding += 1
    frames = []
    for row, boundaries in enumerate(seams):
        top = row * frame_height
        for boundary in boundaries[1:-1]:
            if source.getchannel("A").crop((boundary, top, boundary + 1, top + frame_height)).getbbox():
                raise ValueError(f"row {row + 1} seam at {boundary} crosses visible artwork")
        for column in range(COLUMNS):
            left, right = boundaries[column:column + 2]
            frame = Image.new("RGBA", (frame_width + padding * 2, frame_height))
            frame.alpha_composite(
                source.crop((left, top, right, top + frame_height)),
                (padding + left - column * frame_width, 0),
            )
            frames.append(frame)
    bounds = [checked_bounds(frame, index) for index, frame in enumerate(frames)]
    shared = (
        min(box[0] for box in bounds),
        min(box[1] for box in bounds),
        max(box[2] for box in bounds),
        max(box[3] for box in bounds),
    )
    shared_width, shared_height = shared[2] - shared[0], shared[3] - shared[1]
    scale = min(max_width / shared_width, max_height / shared_height)
    resized = (
        max(1, min(max_width, round(shared_width * scale))),
        max(1, min(max_height, round(shared_height * scale))),
    )
    # One crop, scale and offset are shared across all eight frames. Integer
    # placement centers odd-width artwork within half a pixel of x=64.
    offset = ((cell_size - resized[0]) // 2, baseline - resized[1])
    atlas = Image.new("RGBA", (COLUMNS * cell_size, ROWS * cell_size))
    output_bounds = []
    for index, frame in enumerate(frames):
        reduced = frame.crop(shared).resize(resized, Image.Resampling.LANCZOS)
        cell = Image.new("RGBA", (cell_size, cell_size))
        cell.alpha_composite(reduced, offset)
        output_bounds.append(checked_bounds(cell, index))
        atlas.alpha_composite(
            cell,
            ((index % COLUMNS) * cell_size, (index // COLUMNS) * cell_size),
        )
    return atlas, {
        "inputSize": source.size,
        "sourceCellSize": (frame_width, frame_height),
        "cellSize": cell_size,
        "baseline": baseline,
        "alphaFloor": alpha_floor,
        "rowSeams": seams,
        "sharedHorizontalPadding": padding,
        "sharedAlphaBounds": shared,
        "uniformScale": scale,
        "normalizedGroupSize": resized,
        "cellOffset": offset,
        "outputSize": atlas.size,
        "frameAlphaBounds": output_bounds,
    }


def contact_sheet(atlas: Image.Image, *, cell_size: int = CELL_SIZE) -> Image.Image:
    """Show actual-size cells against light and dark backgrounds for review."""
    gutter, header = 12, 24
    panel_width = atlas.width
    panel_height = ROWS * (cell_size + header)
    preview = Image.new("RGB", (panel_width + gutter * 2, panel_height * 2 + gutter * 3))
    draw = ImageDraw.Draw(preview)
    draw.rectangle((0, 0, preview.width, preview.height), fill=(128, 128, 128))
    for panel, background in enumerate(((245, 245, 245), (30, 34, 44))):
        top = gutter + panel * (panel_height + gutter)
        foreground = (35, 35, 35) if panel == 0 else (235, 235, 235)
        draw.rectangle((gutter, top, gutter + panel_width, top + panel_height), fill=background)
        for index, label in enumerate(FRAME_LABELS):
            x = gutter + (index % COLUMNS) * cell_size
            y = top + (index // COLUMNS) * (cell_size + header)
            draw.text((x + 4, y + 4), label, fill=foreground)
            cell = atlas.crop(
                (
                    (index % COLUMNS) * cell_size,
                    (index // COLUMNS) * cell_size,
                    (index % COLUMNS + 1) * cell_size,
                    (index // COLUMNS + 1) * cell_size,
                )
            )
            preview.paste(cell, (x, y + header), cell)
    return preview


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path, help="already keyed RGBA atlas with 4x2 equal rectangular or square cells")
    parser.add_argument("output", type=Path, help="normalized 4x2 RGBA PNG")
    parser.add_argument("--cell-size", type=int, default=CELL_SIZE, help="output frame size; 128 for the original export, 384 for high density")
    parser.add_argument("--preview", type=Path, help="optional PNG contact sheet on light/dark backgrounds")
    parser.add_argument("--alpha-floor", type=int, default=0, help="discard keyed background residue up to this alpha value (default: 0)")
    parser.add_argument("--row-seams", type=json.loads, help="JSON lists of five transparent x boundaries per row; preserves original grid anchors")
    args = parser.parse_args()
    destinations = [args.input.resolve(), args.output.resolve()]
    if args.preview:
        destinations.append(args.preview.resolve())
    if len(destinations) != len(set(destinations)):
        parser.error("input, output and preview must have different paths")
    try:
        with Image.open(args.input) as source:
            if getattr(source, "is_animated", False):
                raise ValueError("input must be a single atlas image, not an animated image")
            atlas, report = normalize(source, args.alpha_floor, args.row_seams, cell_size=args.cell_size)
        args.output.parent.mkdir(parents=True, exist_ok=True)
        atlas.save(args.output, format="PNG", optimize=True)
        if args.preview:
            args.preview.parent.mkdir(parents=True, exist_ok=True)
            contact_sheet(atlas, cell_size=args.cell_size).save(args.preview, format="PNG", optimize=True)
        print(json.dumps({"output": str(args.output), "preview": str(args.preview) if args.preview else None, **report}))
    except (OSError, ValueError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
