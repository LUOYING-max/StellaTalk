"""Split model-drawn 5x7 sheets at real whitespace, never assumed equal cells."""
from __future__ import annotations
import numpy as np
from PIL import Image, ImageOps

CROP_VERSION = 2
OUTPUT_SIZE = 480
OUTPUT_PADDING = 24


def _gutter_boundaries(activity: np.ndarray, count: int, *, label: str) -> list[int]:
    length = len(activity)
    pitch = length / count
    boundaries = [0]
    for index in range(1, count):
        expected = index * pitch
        lo = max(boundaries[-1] + round(pitch * .55), round(expected - pitch * .44))
        hi = min(length - round(pitch * .55), round(expected + pitch * .44))
        # Exact whitespace is preferred. A few isolated model specks are only
        # considered when no truly empty separator exists in the whole window.
        candidates = []
        for limit in (0, 1, 2, 4):
            clear = np.asarray(activity[lo:hi] <= limit, dtype=np.int8)
            padded = np.pad(clear, (1, 1))
            starts = np.flatnonzero(np.diff(padded) == 1) + lo
            ends = np.flatnonzero(np.diff(padded) == -1) + lo
            for left, right in zip(starts, ends):
                if right - left < 4:
                    continue
                center = (int(left) + int(right)) // 2
                cost = abs(center - expected) / pitch + .04 * pitch / (right - left)
                candidates.append((cost, center))
            if candidates:
                break
        if not candidates:
            raise ValueError(f"No safe white gutter at {label} {index}; inspect source instead of cutting artwork")
        boundaries.append(min(candidates)[1])
    boundaries.append(length)
    return boundaries


def cut_sticker_sheet(sheet: Image.Image) -> list[tuple[Image.Image, dict]]:
    """Keep each caption/pose intact and center it inside a padded square."""
    sheet = sheet.convert("RGB")
    pixels = np.asarray(sheet)
    ink = np.min(pixels, axis=2) < 235
    rows = _gutter_boundaries(ink.sum(axis=1), 7, label="row")
    result = []
    for row, (top, bottom) in enumerate(zip(rows, rows[1:])):
        columns = _gutter_boundaries(ink[top:bottom].sum(axis=0), 5, label=f"row {row + 1} column")
        for column, (left, right) in enumerate(zip(columns, columns[1:])):
            mask = ink[top:bottom, left:right]
            ys, xs = np.nonzero(mask)
            if not len(xs):
                raise ValueError(f"Empty sticker at {row + 1}:{column + 1}")
            # A little source context preserves pale outlines and antialiasing
            # beyond the strong-ink mask. Output padding is independent of this.
            bounds = (max(0, int(xs.min()) - 6), max(0, int(ys.min()) - 6),
                      min(right-left, int(xs.max()) + 7), min(bottom-top, int(ys.max()) + 7))
            art = sheet.crop((left+bounds[0], top+bounds[1], left+bounds[2], top+bounds[3]))
            fitted = ImageOps.contain(art, (OUTPUT_SIZE - 2 * OUTPUT_PADDING,) * 2, Image.Resampling.LANCZOS)
            canvas = Image.new("RGB", (OUTPUT_SIZE, OUTPUT_SIZE), "white")
            canvas.paste(fitted, ((OUTPUT_SIZE-fitted.width)//2, (OUTPUT_SIZE-fitted.height)//2))
            result.append((canvas, {"cropVersion": CROP_VERSION, "cropBox": [left, top, right, bottom],
                                    "contentBox": [left+bounds[0], top+bounds[1], left+bounds[2], top+bounds[3]]}))
    return result
