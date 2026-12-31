#!/usr/bin/env python3
"""Prepare and postprocess the four new character pet atlases, without API calls.

The generator consumes the job dictionaries returned by ``prepare_pet_jobs``.
After real source sheets exist, run::

    python scripts/media-packs/pet_atlases.py postprocess

Only successfully keyed, normalized, and validated sheets are installed under
src/assets/pets. Original generation sources and review previews are retained.
"""
from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import os
import shutil
import subprocess
import sys
import tempfile
from collections.abc import Iterable, Sequence
from pathlib import Path
from typing import Any

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_OUT = ROOT / "output/imagegen/media-packs"
PET_SLUGS = ("maple-witch", "neon-chime", "violet-aria", "midnight-paw")
CELL_SIZE = 384

# Verified against the real generated source, not an automatic threshold retry.
# Violet's keyed base has one alpha-10 pixel at (0, 0), while its genuine first
# figure starts at (41, 25). No other base needs an elevated alpha floor or seam.
# Maple's interaction source separately has one alpha-11 corner pixel, with
# genuine artwork starting at (42, 16); floor 10 still fails, floor 11 clears it.
MATTE_OVERRIDES = {
    ("violet-aria", "pet-base"): {
        "alphaFloor": 10,
        "reason": "Remove verified isolated alpha-10 chroma residue at canvas corner (0,0); genuine artwork begins at (41,25).",
    },
    ("maple-witch", "pet-interactions"): {
        "alphaFloor": 11,
        "reason": "Remove verified isolated alpha-11 chroma residue at canvas corner (0,0); genuine artwork begins at (42,16). Floors 9 and 10 retain the speck.",
    },
}

PERSONALITIES = {
    "maple-witch": "Warm and playfully magical: a soft fox-ear flick, restrained tail follow-through, a knowing smile and a small graceful greeting. Preserve the complete reference hat and every original tail in all frames.",
    "neon-chime": "Lively and attentive: quick delicate fingertip taps, a curious chin tilt, a bashful small smile and a cheerful compact wave. Her ponytail and translucent sleeves follow the gesture; her original devices stay part of the costume.",
    "violet-aria": "Gentle and poised: delicate listening gestures, an elegant thoughtful chin touch, a shy blush and a measured graceful wave. Preserve her full gown silhouette and original layered hem, including during the seated pose.",
    "midnight-paw": "Quiet and affectionate: small attentive fingertip motions, a subtle ear tilt, a bashful closed-eye smile and a restrained warm greeting. The one large original tail follows softly without becoming an extra limb.",
}

BACKGROUND = """Scene/backdrop: perfectly flat opaque pure chroma green #00FF00 across the entire canvas and every gap between figures and hair strands. Reserve this saturated green for the backdrop; preserve all character colors. No floor, cast shadow, ground shadow, green lighting spill, texture, gradient, checkerboard or simulated transparency."""

RENDERING = """Style/medium: polished Japanese chibi illustration, consistently about three heads tall, large expressive readable eyes, delicate dark outlines, crisp clean color blocks, restrained soft cel shadows, well-drawn small hands and fabric details. Match the style-only reference when supplied while faithfully translating the identity reference into chibi proportions. Identical head size, anatomy, outfit construction, line weight, lighting and finish in every cell. Fixed orthographic-like eye-level camera, full body, clear compact silhouette at mobile companion size."""

REGISTRATION = """Registration: equal 384 by 384 source cells, no gutters or visible grid. One common centered body anchor at local x=192 and standing shoes baseline local y=327 in each cell. All hair, hat, ears, tails, hands, clothing and shoes MUST fit inside local x=48..336 and y=57..327, leaving at least 48 pixels of pure green on the left/right and 57 pixels above/below the complete silhouette. Use the same drawing scale in all cells and keep full signature anatomy within this envelope. A seated pose naturally occupies less height: never enlarge it to fill its cell. Do not independently recenter, scale or change camera between frames. Never let artwork touch a cell boundary or canvas edge."""

CONSTRAINTS = """Constraints: exactly one complete instance of the SAME character per cell. Draw genuinely new, distinct sequential poses; never tile, shift, crop, trace, mirror or mechanically duplicate a static reference figure. Keep the reference left/right arrangement, anatomical features, colors and original accessories. No added props, accessories, animals, detached parts, extra limbs, missing signature details, costume drift, body-scale drift, extreme stretch, dramatic jumps or camera rotation. No text, letters, numbers, labels, speech bubbles, grid lines, borders, logos, watermark, sparkles, floating hearts, speed lines, motion blur, photorealism or glossy 3D. The application adds effects separately."""


def _workspace_path(path: Path) -> str:
    return path.resolve().relative_to(ROOT).as_posix()


def _identity_lines(slug: str, name: str, identity: str, has_style: bool) -> str:
    inputs = "Input images: Image 1 is the complete FRONT VIEW of the original character design, used ONLY to lock identity, face, hair, costume, palette and anatomical features. It is not an animation pose, grid or composition to reproduce."
    if has_style:
        inputs += " Image 2 is a SINGLE existing chibi companion frame and is STYLE ONLY: match its rendering, proportions and detail level; do not copy its person, hair, costume, accessories, color palette or pose."
    return f"{inputs}\nIdentity: {name} ({slug}). Preserve {identity}. The supplied original identity reference is authoritative whenever a small costume detail is unclear.\nPersonality: {PERSONALITIES[slug]}"


def base_prompt(slug: str, name: str, identity: str, *, has_style: bool = True) -> str:
    return f"""Use case: stylized-concept
Asset type: production eight-frame animation sprite atlas for a chat companion.
Primary request: create exactly EIGHT newly drawn, distinct animation poses of {name}, the SAME character from Image 1, in one precise FOUR COLUMN by TWO ROW sprite sheet, 1536 by 768 pixels. This is one person animated eight times, never a turnaround or eight different people.
{_identity_lines(slug, name, identity, has_style)}
{BACKGROUND}
{RENDERING}
{REGISTRATION}
Layout: row 1 left to right contains four sequential, loopable walking poses facing SCREEN RIGHT in a fixed three-quarter side view: (1) left-foot contact with the opposite arm forward; (2) passing step with feet close; (3) right-foot contact with opposite arm forward; (4) second passing step returning toward frame 1. Calm small steps, visibly different leg and arm silhouettes, subtle hair, sleeve and original tail follow-through.
Row 2 left to right: (5) relaxed standing idle, hands naturally near sides, attentive soft smile; (6) calm seated pose with clothes and any original tails gathered naturally, hands near knees, whole body and shoes visible at the SAME scale; (7) gently lifted drag pose with both shoes raised a little and hands balancing, no holding hand or rope; (8) friendly small wave and warm smile, distinct from the idle.
All eight frames use the common scale and anchors. Walking feet stay near the fixed baseline; seated feet may be naturally higher and the drag only raises them slightly.
{CONSTRAINTS}
"""


def interaction_prompt(slug: str, name: str, identity: str, *, has_style: bool = True) -> str:
    return f"""Use case: stylized-concept
Asset type: production sixteen-frame interaction animation atlas for a chat companion.
Primary request: draw exactly SIXTEEN NEW sequential frames of {name}, the SAME character from Image 1, in a strict FOUR COLUMN by FOUR ROW grid on one 1536 by 1536 pixel square canvas. This is one person animated sixteen times, not repeated static crops.
{_identity_lines(slug, name, identity, has_style)}
{BACKGROUND}
{RENDERING}
{REGISTRATION}
Layout: sixteen equal cells, one complete full-body character per cell. Every row is its own distinct four-frame action, read left to right. Keep planted shoes, scale and center stable; only the small specified gesture and natural secondary hair/clothing/original-tail motion change.
ROW 1 TYPING/LISTENING, seamless attentive loop: (1) attentive front-three-quarter stance, hands comfortably near chest/waist; (2) right fingertips gently tap downward with a slight listening nod; (3) left fingertips answer while eyelids softly blink; (4) hands return close to frame 1 and eyes reopen. No keyboard, desk, new device or prop.
ROW 2 THINKING, seamless loop: (1) one hand begins rising toward chin, eyes glance slightly upward; (2) head tilts and fingertips lightly touch cheek/chin; (3) a thoughtful soft blink with the opposite hand near waist; (4) eyes reopen, hand and head ease back toward frame 1. Subtle breathing with an unchanged full-body scale.
ROW 3 POKE REACTION: (1) tiny startle, wider eyes, shoulders and hands begin lifting; (2) peak cute surprise, slight backward lean and open hands near cheeks; (3) bashful softened smile, small blush and hands still near face; (4) calm recovered warm smile, hands easing down. Clear anticipation, peak and settle without fear, impact or violence.
ROW 4 HAPPY GREETING: (1) pleased anticipation, hands begin rising; (2) one hand waves up, bright open smile; (3) hand waves the opposite way, delighted closed-eye smile and a tiny knee bounce; (4) hands settle with a warm open-eyed smile. Keep feet close to their baseline; no big jumps or floating effects.
These four actions require visibly distinct hand, eye and facial drawings across all sixteen frames. Do not substitute walking, sitting, a turnaround or sixteen copies of the same standing figure.
{CONSTRAINTS}
"""


def _prepare_style_reference(out: Path) -> Path | None:
    """Use one real existing frame as style only, never as new pet artwork."""
    source = ROOT / "src/assets/pets/character-silver-cross.png"
    if not source.is_file():
        return None
    destination = out / "references/pet-style.png"
    destination.parent.mkdir(parents=True, exist_ok=True)
    with Image.open(source) as atlas:
        if atlas.width % 4 or atlas.height % 2:
            raise ValueError(f"Invalid existing style atlas: {source}")
        width, height = atlas.width // 4, atlas.height // 2
        idle = atlas.convert("RGBA").crop((0, height, width, height * 2))
        canvas = Image.new("RGBA", idle.size, (0, 255, 0, 255))
        canvas.alpha_composite(idle)
        canvas.convert("RGB").save(destination)
    return destination


def prepare_pet_jobs(out: Path, characters: Iterable[Sequence[str]]) -> list[dict[str, Any]]:
    """Write eight prompts/jobs for the four new entries in CHARACTERS.

    ``characters`` accepts the existing (slug, name, reference, identity) tuples;
    older characters are ignored so the entire catalog can be passed directly.
    All returned paths are relative to the workspace, with stable forward slashes.
    """
    out = Path(out).resolve()
    _workspace_path(out)
    chosen = {row[0]: row for row in characters if row[0] in PET_SLUGS}
    if not chosen:
        return []
    style = _prepare_style_reference(out)
    jobs = []
    for slug in PET_SLUGS:
        if slug not in chosen:
            continue
        _, name, _, identity = chosen[slug]
        character_id = f"character-{slug}"
        folder = out / character_id
        prompts = folder / "prompts"
        prompts.mkdir(parents=True, exist_ok=True)
        images = [_workspace_path(folder / "identity-reference.png")]
        if style:
            images.append(_workspace_path(style))
        for job_id, prompt, size, priority in (
            ("pet-base", base_prompt(slug, name, identity, has_style=style is not None), "1536x768", 0),
            ("pet-interactions", interaction_prompt(slug, name, identity, has_style=style is not None), "1536x1536", 1),
        ):
            prompt_path = prompts / f"{job_id}.txt"
            prompt_path.write_text(prompt, encoding="utf-8")
            jobs.append({"characterId": character_id, "kind": "image", "id": job_id,
                         "promptFile": _workspace_path(prompt_path),
                         "out": _workspace_path(folder / f"{job_id}.png"),
                         "images": list(images), "size": size, "quality": "high",
                         "priority": priority})
    return jobs


def _sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _load_script(filename: str):
    spec = importlib.util.spec_from_file_location(filename.replace("-", "_"), ROOT / "scripts" / filename)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Cannot load {filename}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _validate_source(path: Path, rows: int) -> dict[str, Any]:
    """Reject a wrong key color before auto-key could erase costume whites."""
    with Image.open(path) as image:
        if getattr(image, "is_animated", False):
            raise ValueError(f"{path.name}: source must be a single atlas image")
        if image.width % 4 or image.height % rows:
            raise ValueError(f"{path.name}: source must divide into 4 columns and {rows} rows")
        image = image.convert("RGB")
        width, height = image.size
        if min(width // 4, height // rows) < 3:
            raise ValueError(f"{path.name}: source cells are too small")
        corners = [image.getpixel((x, y)) for x, y in ((0, 0), (width - 1, 0), (0, height - 1), (width - 1, height - 1))]
        if any(green < 200 or green - max(red, blue) < 120 for red, green, blue in corners):
            raise ValueError(f"{path.name}: expected an opaque pure-green chroma source with clear canvas corners")
        return {"size": image.size, "columns": 4, "rows": rows, "cornerColors": corners}


def _validate_atlas(path: Path, rows: int) -> dict[str, Any]:
    with Image.open(path) as image:
        image.load()
        if image.mode != "RGBA" or image.size != (CELL_SIZE * 4, CELL_SIZE * rows):
            raise ValueError(f"{path.name}: require {CELL_SIZE * 4}x{CELL_SIZE * rows} RGBA")
        hashes, bounds = [], []
        for index in range(rows * 4):
            x, y = index % 4 * CELL_SIZE, index // 4 * CELL_SIZE
            cell = image.crop((x, y, x + CELL_SIZE, y + CELL_SIZE))
            alpha = cell.getchannel("A")
            box = alpha.getbbox()
            if not box or box[0] <= 0 or box[1] <= 0 or box[2] >= CELL_SIZE or box[3] >= CELL_SIZE:
                raise ValueError(f"{path.name}: frame {index + 1} is empty or touches its boundary")
            # Tight cropping also catches a static image merely translated in its cell.
            content = cell.crop(box)
            digest = hashlib.sha256(str(content.size).encode() + content.tobytes()).hexdigest()
            if digest in hashes:
                raise ValueError(f"{path.name}: frame {index + 1} duplicates a static pose")
            hashes.append(digest)
            bounds.append(box)
        return {"size": image.size, "mode": image.mode, "frames": len(bounds),
                "distinctFrameCount": len(set(hashes)), "frameAlphaBounds": bounds}


def postprocess_pet_atlases(out: Path = DEFAULT_OUT, characters: Iterable[str] = PET_SLUGS, *,
                           image_skill_dir: Path | None = None, replace: bool = False, base_only: bool = False) -> dict[str, Any]:
    """Key, normalize and validate every requested sheet before installing any.

    Requires real 4x2 base / 4x4 interaction source images. Does not generate,
    synthesize, crop references into poses, call APIs, or add runtime catalog rows.
    """
    out = Path(out).resolve()
    slugs = list(dict.fromkeys(slug.removeprefix("character-") for slug in characters))
    if not slugs or any(slug not in PET_SLUGS for slug in slugs):
        raise ValueError(f"Choose one or more of: {', '.join(PET_SLUGS)}")
    skill_dir = image_skill_dir or Path(os.environ.get("CODEX_HOME", str(Path.home() / ".codex"))) / "skills/.system/imagegen/scripts"
    key_script = Path(skill_dir).resolve() / "remove_chroma_key.py"
    if not key_script.is_file():
        raise FileNotFoundError(f"Bundled imagegen remove_chroma_key.py not found: {key_script}; use --image-skill-dir")
    assets = ROOT / "src/assets/pets"
    sources = [(slug, kind, rows, out / f"character-{slug}" / f"{kind}.png",
                assets / f"character-{slug}{'-interactions' if rows == 4 else ''}.png")
               for slug in slugs for kind, rows in (("pet-base", 2), ("pet-interactions", 4)) if not base_only or rows == 2]
    for _, _, _, source, destination in sources:
        if not source.is_file():
            raise FileNotFoundError(f"Real generated source sheet is missing: {source}")
        if destination.exists() and not replace:
            raise FileExistsError(f"Asset already exists: {destination}; pass --replace to replace deliberately")
    base = _load_script("normalize-pet-atlas.py")
    interactions = _load_script("normalize-pet-interactions.py")
    out.mkdir(parents=True, exist_ok=True)
    records = []
    # Keep all generated products staged until ALL requested sheets validate.
    with tempfile.TemporaryDirectory(prefix=".pet-atlases-", dir=out) as temporary:
        staging = Path(temporary)
        for slug, kind, rows, source, destination in sources:
            label = f"character-{slug}-{kind}"
            keyed, normalized = staging / f"{label}-alpha.png", staging / f"{label}.png"
            source_validation = _validate_source(source, rows)
            subprocess.run([sys.executable, str(key_script), "--input", str(source),
                            "--out", str(keyed), "--key-color", "#00ff00",
                            "--auto-key", "border", "--soft-matte",
                            "--transparent-threshold", "16", "--opaque-threshold", "96",
                            "--spill-cleanup"], check=True, capture_output=True, text=True)
            diagnostics = source.parent / "pet-diagnostics"
            diagnostics.mkdir(parents=True, exist_ok=True)
            shutil.copy2(keyed, diagnostics / f"{kind}-alpha-16-96.png")
            matte = MATTE_OVERRIDES.get((slug, kind), {"alphaFloor": 9, "reason": "Established default alpha floor; no source-specific adjustment."})
            try:
                with Image.open(keyed) as image:
                    if rows == 2:
                        atlas, normalization = base.normalize(image, alpha_floor=matte["alphaFloor"], cell_size=CELL_SIZE)
                        preview = base.contact_sheet(atlas, cell_size=CELL_SIZE)
                    else:
                        atlas, normalization = interactions.normalize(image, alpha_floor=matte["alphaFloor"], columns=4, rows=4, cell_size=CELL_SIZE)
                        preview = interactions.preview(atlas, columns=4, rows=4, cell_size=CELL_SIZE)
            except ValueError as error:
                raise ValueError(f"character-{slug}/{kind}: {error}") from error
            atlas.save(normalized, format="PNG", optimize=True)
            validation = _validate_atlas(normalized, rows)
            preview_path = staging / f"{label}-preview.png"
            preview.save(preview_path, format="PNG", optimize=True)
            record = {"characterId": f"character-{slug}", "id": kind,
                      "source": _workspace_path(source), "sourceSha256": _sha256(source),
                      "sourceValidation": source_validation,
                      "keying": {"autoKey": "border", "transparentThreshold": 16, "opaqueThreshold": 96, "spillCleanup": True, **matte},
                      "output": _workspace_path(destination), "outputSha256": _sha256(normalized),
                      "normalization": normalization, "validation": validation}
            records.append((record, keyed, normalized, preview_path, destination))
        assets.mkdir(parents=True, exist_ok=True)
        for record, keyed, normalized, preview, destination in records:
            review = out / record["characterId"] / "pet-processed"
            review.mkdir(parents=True, exist_ok=True)
            shutil.copy2(keyed, review / f"{record['id']}-alpha.png")
            shutil.copy2(preview, review / f"{record['id']}-preview.png")
            (review / f"{record['id']}-report.json").write_text(json.dumps(record, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            staged_asset = destination.with_name(f".{destination.name}.tmp")
            try:
                shutil.copyfile(normalized, staged_asset)
                os.replace(staged_asset, destination)
            finally:
                staged_asset.unlink(missing_ok=True)
            _validate_atlas(destination, 4 if record["id"] == "pet-interactions" else 2)
    report = {"version": 1, "cellSize": CELL_SIZE, "assets": [row[0] for row in records]}
    (out / "pet-atlases-manifest.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return report


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("prepare", "postprocess"))
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    parser.add_argument("--character", action="append", choices=PET_SLUGS, help="repeat to select pets; default: all four")
    parser.add_argument("--image-skill-dir", type=Path, help="directory containing the bundled remove_chroma_key.py")
    parser.add_argument("--replace", action="store_true", help="deliberately replace existing final assets after validation")
    parser.add_argument("--base-only", action="store_true", help="Install the base atlas used by the current pet component; interaction sources may arrive later")
    args = parser.parse_args()
    try:
        if args.command == "prepare":
            spec = importlib.util.spec_from_file_location("media_pack_prepare", Path(__file__).with_name("prepare.py"))
            if spec is None or spec.loader is None:
                raise RuntimeError("Cannot load the media-pack character definitions")
            module = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(module)
            selected = args.character or PET_SLUGS
            jobs = prepare_pet_jobs(args.out, [row for row in module.CHARACTERS if row[0] in selected])
            destination = args.out / "pet-jobs.json"
            destination.write_text(json.dumps(jobs, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            print(json.dumps({"jobs": len(jobs), "output": str(destination)}, ensure_ascii=False))
        else:
            report = postprocess_pet_atlases(args.out, args.character or PET_SLUGS, image_skill_dir=args.image_skill_dir, replace=args.replace, base_only=args.base_only)
            print(json.dumps({"assets": len(report["assets"]), "manifest": str(args.out / "pet-atlases-manifest.json")}, ensure_ascii=False))
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
