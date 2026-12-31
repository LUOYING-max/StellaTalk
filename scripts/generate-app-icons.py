#!/usr/bin/env python3
"""Generate Android, web and Windows desktop icons from one square artwork.

Usage:
    python scripts/generate-app-icons.py [source.png]

The source artwork is expected to be a square PNG (1024x1024 recommended).
Every icon keeps the artwork's white backdrop; only the outer corners of
rounded variants are transparent.
"""

from pathlib import Path
import sys

import numpy as np
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
SOURCE = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "assets" / "android-icon-source-2026-11-09.png"
ANDROID_RES = ROOT / "android" / "app" / "src" / "main" / "res"

# Launcher icon sizes (mdpi .. xxxhdpi).
MIPMAP_SIZES = {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}
# Adaptive foreground sizes: 108dp at each density.
FOREGROUND_SIZES = {"mdpi": 108, "hdpi": 162, "xhdpi": 216, "xxhdpi": 324, "xxxhdpi": 432}


def load_art() -> Image.Image:
    source = Image.open(SOURCE).convert("RGBA")
    if source.width != source.height:
        raise SystemExit(f"Source artwork must be square, got {source.size}")
    # Flatten the rounded preview corners onto white so the artwork fills the square.
    white = Image.new("RGBA", source.size, (255, 255, 255, 255))
    art = Image.alpha_composite(white, source).convert("RGB")
    # The delivered file is a rounded preview with a faint grey frame/shadow on
    # its outer edge. Crop that frame so scaled icons do not show a seam.
    border = max(4, round(source.width * 0.018))
    art = art.crop((border, border, art.width - border, art.height - border))
    # The preview has a neutral grey vignette/shadow along its outer edge.
    # Whiten those near-white neutral pixels only in a border zone, leaving the
    # warm hair, orbit rings and silver hair clips untouched.
    pixels = np.asarray(art).astype(np.int16)
    spread = pixels.max(axis=2) - pixels.min(axis=2)
    ys, xs = np.indices(spread.shape)
    zone = round(source.width * 0.13)
    border_zone = (xs < zone) | (ys < zone) | (xs >= art.width - zone) | (ys >= art.height - zone)
    neutral_and_bright = (spread <= 8) & (pixels.min(axis=2) >= 200)
    pixels[border_zone & neutral_and_bright] = 255
    # Finally erase everything outside the preview's rounded-rectangle corner
    # area; it only contains backdrop, and a leftover shadow would otherwise
    # show as a rounded square inside Android's adaptive-icon mask.
    cleaned = Image.fromarray(pixels.astype("uint8"), "RGB").convert("RGBA")
    corner_mask = Image.new("L", cleaned.size, 0)
    ImageDraw.Draw(corner_mask).rounded_rectangle(
        (0, 0, cleaned.width - 1, cleaned.height - 1),
        radius=round(cleaned.width * 0.12),
        fill=255,
    )
    background = Image.new("RGBA", cleaned.size, (255, 255, 255, 255))
    cleaned = Image.composite(cleaned, background, corner_mask)
    return cleaned.convert("RGB")


def fitted(art: Image.Image, width: float, height: float) -> Image.Image:
    ratio = min(width / art.width, height / art.height)
    return art.resize(
        (max(1, round(art.width * ratio)), max(1, round(art.height * ratio))),
        Image.Resampling.LANCZOS,
    )


def paste_centered(canvas: Image.Image, image: Image.Image, mask: Image.Image | None = None) -> None:
    x = (canvas.width - image.width) // 2
    y = (canvas.height - image.height) // 2
    canvas.paste(image, (x, y), mask)


def rounded_square(size: int, radius_ratio: float, art_ratio: float, art: Image.Image) -> Image.Image:
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle(
        (0, 0, size - 1, size - 1), radius=round(size * radius_ratio), fill=255
    )
    bg = Image.new("RGBA", (size, size), (255, 255, 255, 255))
    canvas.paste(bg, (0, 0), mask)
    paste_centered(canvas, fitted(art, size * art_ratio, size * art_ratio))
    return canvas


def write_launcher_icons(art: Image.Image) -> None:
    for density, size in MIPMAP_SIZES.items():
        directory = ANDROID_RES / f"mipmap-{density}"
        directory.mkdir(parents=True, exist_ok=True)

        square = Image.new("RGBA", (size, size), (255, 255, 255, 255))
        paste_centered(square, fitted(art, size * 0.9, size * 0.9))
        square.save(directory / "ic_launcher.png", optimize=True)

        circle_mask = Image.new("L", (size, size), 0)
        ImageDraw.Draw(circle_mask).ellipse((0, 0, size - 1, size - 1), fill=255)
        round_icon = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        white = Image.new("RGBA", (size, size), (255, 255, 255, 255))
        round_icon.paste(white, (0, 0), circle_mask)
        art_circle = fitted(art, size * 0.78, size * 0.78)
        # Clip the artwork itself to the circle so its square backdrop never spills out.
        art_mask = Image.new("L", art_circle.size, 0)
        ImageDraw.Draw(art_mask).ellipse(
            (0, 0, art_circle.width - 1, art_circle.height - 1), fill=255
        )
        paste_centered(round_icon, art_circle, art_mask)
        round_icon.save(directory / "ic_launcher_round.png", optimize=True)


def write_adaptive_foregrounds(art: Image.Image) -> None:
    for density, size in FOREGROUND_SIZES.items():
        directory = ANDROID_RES / f"drawable-{density}"
        directory.mkdir(parents=True, exist_ok=True)
        # Opaque white canvas keeps the artwork inside Android's 66dp safe zone
        # without showing a seam against the white adaptive background.
        canvas = Image.new("RGBA", (size, size), (255, 255, 255, 255))
        paste_centered(canvas, fitted(art, size * 2 / 3, size * 2 / 3))
        canvas.save(directory / "ic_stellatalk_foreground.png", optimize=True)


def write_web_and_desktop_icons(art: Image.Image) -> None:
    favicon = rounded_square(128, 0.22, 0.9, art)
    favicon.save(ROOT / "public" / "favicon.png", optimize=True)

    desktop = rounded_square(1024, 0.2, 0.92, art)
    desktop.save(ROOT / "assets" / "android-icon.png", optimize=True)
    desktop.save(
        ROOT / "assets" / "desktop-icon.ico",
        sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
    )


def main() -> None:
    art = load_art()
    write_launcher_icons(art)
    write_adaptive_foregrounds(art)
    write_web_and_desktop_icons(art)
    print(f"Generated icons from {SOURCE}")


if __name__ == "__main__":
    main()
