#!/usr/bin/env python3
"""Normalize keyed character actions using one scale and anchor for all frames.

The input must already have an alpha channel. Defaults retain the original 4x4
atlas in 128px cells. Configurable columns/rows/cell size also support joining
two 8x4 sheets and normalizing all 64 frames together before splitting them.
Requires Pillow; never changes the supplied source file.
"""

import argparse
import json
from pathlib import Path

from PIL import Image, ImageDraw

GRID = 4
CELL = 128
MAX_HEIGHT = 91
MAX_WIDTH = 121
BASELINE = 126
ACTIONS = ("typing", "thinking", "poke", "happy")


def normalize(source: Image.Image, alpha_floor: int = 9, *, columns: int = GRID,
              rows: int = GRID, cell_size: int = CELL,
              max_height: int | None = None, max_width: int | None = None,
              baseline: int | None = None, registration: str = "grid"):
    if source.mode != "RGBA":
        raise ValueError("input must be keyed RGBA; remove its chroma background first")
    if not 0 <= alpha_floor < 255:
        raise ValueError("alpha floor must be between 0 and 254")
    if not 1 <= columns <= 32 or not 1 <= rows <= 32 or not 16 <= cell_size <= 1024:
        raise ValueError("columns/rows must be 1..32; cell size must be 16..1024")
    if registration not in ("grid", "feet"):
        raise ValueError("registration must be grid or feet")
    max_height = max_height if max_height is not None else round(MAX_HEIGHT * cell_size / CELL)
    max_width = max_width if max_width is not None else round(MAX_WIDTH * cell_size / CELL)
    baseline = baseline if baseline is not None else round(BASELINE * cell_size / CELL)
    if not 1 <= max_height < baseline < cell_size or not 1 <= max_width < cell_size:
        raise ValueError("require 1 <= height < baseline < cell size and 1 <= width < cell size")
    width, height = source.size
    if width % columns or height % rows:
        raise ValueError(f"source dimensions must divide exactly into a {columns}x{rows} grid")
    fw, fh = width // columns, height // rows
    if min(fw, fh) < 3:
        raise ValueError("source cells are too small")
    source = source.copy()
    source.putalpha(source.getchannel("A").point(lambda a: 0 if a <= alpha_floor else a))
    alpha = source.getchannel("A")
    source_bounds = alpha.getbbox()
    if not source_bounds or source_bounds[0] <= 0 or source_bounds[1] <= 0 or source_bounds[2] >= width or source_bounds[3] >= height:
        raise ValueError("source artwork touches the outside canvas edge; regenerate with more margin")
    row_boundaries = [0]
    for row in range(1, rows):
        ideal = row * fh
        radius = max(1, fh // 8)
        candidates = sorted(range(ideal - radius, ideal + radius + 1), key=lambda y: abs(y - ideal))
        boundary = next((y for y in candidates if not alpha.crop((0, y, width, y + 1)).getbbox()), None)
        if boundary is None:
            raise ValueError(f"no transparent horizontal seam near row {row + 1}; fix source layout")
        row_boundaries.append(boundary)
    row_boundaries.append(height)
    seams = []
    # Find a nearby clear column when wisps cross an ideal grid boundary. Cuts
    # must be entirely transparent; the original equal-grid anchors stay fixed.
    for row in range(rows):
        boundaries = [0]
        for column in range(1, columns):
            ideal = column * fw
            radius = max(1, fw // 8)
            candidates = sorted(range(ideal - radius, ideal + radius + 1), key=lambda x: abs(x - ideal))
            boundary = next((x for x in candidates if not alpha.crop((x, row_boundaries[row], x + 1, row_boundaries[row + 1])).getbbox()), None)
            if boundary is None:
                raise ValueError(f"no transparent seam near row {row + 1}, column {column + 1}; fix source layout")
            boundaries.append(boundary)
        boundaries.append(width)
        seams.append(boundaries)
    padding = max(abs(x - column * fw) for row in seams for column, x in enumerate(row))
    # Even an exact transparent cut may have artwork in the immediately
    # adjacent pixel. A shared one-pixel gutter preserves it without treating
    # the cell's temporary canvas edge as evidence of source clipping.
    padding += 1
    vertical_padding = max(abs(y - row * fh) for row, y in enumerate(row_boundaries))
    vertical_padding += 1
    frames = []
    bounds = []
    registrations = []
    for row in range(rows):
        for column in range(columns):
            left, right = seams[row][column:column + 2]
            top, bottom = row_boundaries[row:row + 2]
            frame = Image.new("RGBA", (fw + 2 * padding, fh + 2 * vertical_padding))
            frame.alpha_composite(source.crop((left, top, right, bottom)), (padding + left - column * fw, vertical_padding + top - row * fh))
            box = frame.getchannel("A").getbbox()
            if not box:
                raise ValueError(f"empty frame {row + 1}:{column + 1}")
            if box[0] <= 0 or box[1] <= 0 or box[2] >= frame.width or box[3] >= frame.height:
                raise ValueError(f"frame {row + 1}:{column + 1} touches its cell border; inspect source cropping")
            if registration == "feet":
                # These rows contain planted standing poses. Register the opaque
                # central shoe region, never the changing hair/hand silhouette.
                # All frames retain one shared scale; only source translations
                # correct unequal model-generated cell placement.
                central_left = padding + round(fw * 0.22)
                central_right = padding + round(fw * 0.78)
                opaque = frame.getchannel("A").point(lambda a: 255 if a >= 192 else 0)
                central = opaque.crop((central_left, 0, central_right, frame.height))
                body_box = central.getbbox()
                if not body_box:
                    raise ValueError(f"frame {row + 1}:{column + 1} has no opaque central body")
                foot_bottom = body_box[3]
                foot_top = max(body_box[1], foot_bottom - max(4, round((box[3] - box[1]) * 0.08)))
                shoe_box = central.crop((0, foot_top, central.width, foot_bottom)).getbbox()
                if not shoe_box:
                    raise ValueError(f"frame {row + 1}:{column + 1} has no shoe anchor")
                shoe_x = central_left + (shoe_box[0] + shoe_box[2]) / 2
                target_x, target_y = fw * 1.5, fh * 1.9
                dx, dy = round(target_x - shoe_x), round(target_y - foot_bottom)
                registered = Image.new("RGBA", (fw * 3, fh * 3))
                registered.alpha_composite(frame, (dx, dy))
                frame = registered
                box = frame.getchannel("A").getbbox()
                registrations.append({"row": row, "column": column,
                                      "sourceShoeAnchor": [shoe_x, foot_bottom],
                                      "translation": [dx, dy]})
            frames.append(frame)
            bounds.append(box)
    union = (min(b[0] for b in bounds), min(b[1] for b in bounds), max(b[2] for b in bounds), max(b[3] for b in bounds))
    uw, uh = union[2] - union[0], union[3] - union[1]
    scale = min(max_width / uw, max_height / uh)
    size = (max(1, min(max_width, round(uw * scale))), max(1, min(max_height, round(uh * scale))))
    offset = ((cell_size - size[0]) // 2, baseline - size[1])
    atlas = Image.new("RGBA", (columns * cell_size, rows * cell_size))
    output_bounds = []
    for index, frame in enumerate(frames):
        cell = Image.new("RGBA", (cell_size, cell_size))
        cell.alpha_composite(frame.crop(union).resize(size, Image.Resampling.LANCZOS), offset)
        box = cell.getchannel("A").getbbox()
        if not box or box[0] <= 0 or box[1] <= 0 or box[2] >= cell_size or box[3] >= cell_size:
            raise ValueError(f"output frame {index + 1} has incomplete transparent border")
        output_bounds.append(box)
        atlas.alpha_composite(cell, (index % columns * cell_size, index // columns * cell_size))
    return atlas, {
        "inputSize": source.size,
        "columns": columns,
        "rows": rows,
        "cellSize": cell_size,
        "baseline": baseline,
        "registration": registration,
        "frameRegistrations": registrations,
        "sourceCellSize": (fw, fh),
        "alphaFloor": alpha_floor,
        "rowSeams": seams,
        "rowBoundaries": row_boundaries,
        "sharedHorizontalPadding": padding,
        "sharedVerticalPadding": vertical_padding,
        "sharedAlphaBounds": union,
        "uniformScale": scale,
        "normalizedGroupSize": size,
        "cellOffset": offset,
        "outputSize": atlas.size,
        "frameAlphaBounds": output_bounds,
    }


def preview(atlas: Image.Image, *, columns: int = GRID, rows: int = GRID,
            cell_size: int = CELL, actions: tuple[str, ...] = ACTIONS):
    gap, label = 12, 22
    panel_height = rows * (cell_size + label)
    image = Image.new("RGB", (atlas.width + gap * 2, panel_height * 2 + gap * 3), (128, 128, 128))
    draw = ImageDraw.Draw(image)
    for panel, background in enumerate(((247, 247, 247), (30, 34, 44))):
        top = gap + panel * (panel_height + gap)
        draw.rectangle((gap, top, image.width - gap, top + panel_height), fill=background)
        text_color = (35, 35, 35) if panel == 0 else (235, 235, 235)
        for row in range(rows):
            action = actions[row] if row < len(actions) else f"row {row + 1}"
            for column in range(columns):
                x, y = gap + column * cell_size, top + row * (cell_size + label)
                draw.text((x + 4, y + 3), f"{action} {column + 1}", fill=text_color)
                cell = atlas.crop((column * cell_size, row * cell_size, (column + 1) * cell_size, (row + 1) * cell_size))
                image.paste(cell, (x, y + label), cell)
    return image


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--preview", type=Path)
    parser.add_argument("--report", type=Path)
    parser.add_argument("--alpha-floor", type=int, default=9)
    parser.add_argument("--columns", type=int, default=GRID)
    parser.add_argument("--rows", type=int, default=GRID)
    parser.add_argument("--cell-size", type=int, default=CELL)
    parser.add_argument("--max-height", type=int)
    parser.add_argument("--max-width", type=int)
    parser.add_argument("--baseline", type=int)
    parser.add_argument("--registration", choices=("grid", "feet"), default="grid",
                        help="feet corrects grid placement for planted standing poses, preserving one shared scale")
    parser.add_argument("--actions", default=",".join(ACTIONS), help="comma-separated row labels for previews")
    args = parser.parse_args()
    destinations = [p.resolve() for p in (args.input, args.output, args.preview, args.report) if p]
    if len(set(destinations)) != len(destinations):
        parser.error("input/output/preview/report must use separate paths")
    try:
        with Image.open(args.input) as source:
            if getattr(source, "is_animated", False):
                raise ValueError("input must be one atlas, not an animated file")
            atlas, report = normalize(source, args.alpha_floor, columns=args.columns,
                                      rows=args.rows, cell_size=args.cell_size,
                                      max_height=args.max_height, max_width=args.max_width,
                                      baseline=args.baseline, registration=args.registration)
        args.output.parent.mkdir(parents=True, exist_ok=True)
        atlas.save(args.output, optimize=True)
        if args.preview:
            args.preview.parent.mkdir(parents=True, exist_ok=True)
            preview(atlas, columns=args.columns, rows=args.rows, cell_size=args.cell_size,
                    actions=tuple(args.actions.split(","))).save(args.preview, optimize=True)
        report["output"] = str(args.output)
        if args.report:
            args.report.parent.mkdir(parents=True, exist_ok=True)
            args.report.write_text(json.dumps(report, indent=2), encoding="utf-8")
        print(json.dumps(report))
    except (OSError, ValueError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
