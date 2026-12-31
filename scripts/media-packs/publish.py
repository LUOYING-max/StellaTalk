#!/usr/bin/env python3
"""Publish only genuinely present generated art; never fabricate missing items.

This offline postprocessor does not call an image API. Review each generated
sticker sheet's grid and captions, then pass --approve-sheet CHARACTER_ID:N.
"""
from __future__ import annotations

import argparse
from collections import Counter
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import sys
import time

from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(Path(__file__).resolve().parent))
from prepare import REACTIONS  # noqa: E402
from run import job_lock  # noqa: E402
from sticker_cut import CROP_VERSION, cut_sticker_sheet  # noqa: E402
from sticker_repairs import normalize_single, read_requests, single_source  # noqa: E402

DEFAULT_SOURCE = ROOT / "output/imagegen/media-packs"
DEFAULT_DESTINATION = ROOT / "public/media-packs"
MAX_BYTES = 140 * 1024


def atomic_write(target: Path, data: bytes) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    if target.is_file() and target.read_bytes() == data:
        return
    temporary = target.with_name(target.name + ".publish.tmp")
    temporary.write_bytes(data)
    temporary.replace(target)


def encoded_webp(im: Image.Image, *, sticker: bool) -> bytes:
    # Preserve small line work while remaining below the existing app's 192KiB
    # data URL budget (base64 overhead included). No alpha is promised: the
    # generation model uses a clean white sticker background by design.
    im = ImageOps.exif_transpose(im).convert("RGB")
    max_box = (480, 480) if sticker else (1200, 900)
    im.thumbnail(max_box, Image.Resampling.LANCZOS)
    for _ in range(5):
        for quality in (88, 82, 76, 70, 64):
            stream = BytesIO()
            im.save(stream, "WEBP", quality=quality, method=6)
            data = stream.getvalue()
            if len(data) <= MAX_BYTES:
                return data
        im = im.resize((max(1, int(im.width * .86)), max(1, int(im.height * .86))), Image.Resampling.LANCZOS)
    raise ValueError("Unable to encode asset within media byte budget")


def open_valid(source: Path, *, sheet: bool = False) -> Image.Image:
    with Image.open(source) as file:
        file.verify()
    with Image.open(source) as file:
        im = ImageOps.exif_transpose(file).convert("RGB")
    if im.width < 600 or im.height < 400:
        raise ValueError(f"Source too small: {im.size}")
    if sheet and (im.width < 1000 or im.height < 1400 or not .55 <= im.width / im.height <= .9):
        raise ValueError(f"Sticker source is not a usable 5-by-7 portrait sheet: {im.size}")
    return im


def write_art(im: Image.Image, target: Path, *, sticker: bool) -> dict:
    data = encoded_webp(im, sticker=sticker)
    target.parent.mkdir(parents=True, exist_ok=True)
    if not target.exists() or target.read_bytes() != data:
        atomic_write(target, data)
    with Image.open(BytesIO(data)) as actual:
        size = list(actual.size)
    return {"sha256": sha256(data).hexdigest(), "bytes": len(data), "size": size}


def publish(source_root: Path, destination: Path, approvals: set[str], strict: bool, single_approvals: set[str] | None = None, scene_approvals: set[str] | None = None) -> dict:
    # The watcher and manual review command share one writer lock.
    for _ in range(120):
        with job_lock(source_root / "publication.writer.lock") as acquired:
            if acquired:
                return _publish(source_root, destination, approvals, strict, single_approvals or set(), scene_approvals or set())
        time.sleep(1)
    raise ValueError("Another publisher is still writing; retry later")


def _publish(source_root: Path, destination: Path, approvals: set[str], strict: bool, single_approvals: set[str], scene_approvals: set[str]) -> dict:
    plan = json.loads((source_root / "planned-manifest.json").read_text(encoding="utf-8"))
    single_only = plan.get("stickerMode") == "single"
    if single_only and approvals:
        raise ValueError("This campaign permits independently generated single stickers only")
    valid_scenes = {p['id']+':'+item['id'].removeprefix('image-')
                    for p in plan['packs'] for item in p['items'] if item['kind'] == 'image'}
    if scene_approvals - valid_scenes:
        raise ValueError("Unknown reviewed character scene")
    scene_review_file = source_root / "reviewed-scenes.json"
    scene_reviewed = json.loads(scene_review_file.read_text(encoding="utf-8")) if scene_review_file.is_file() else {}
    for key in scene_approvals:
        role, scene = key.split(":")
        original = source_root / role / "images" / (scene + ".png")
        open_valid(original)
        scene_reviewed[key] = sha256(original.read_bytes()).hexdigest()
    if scene_approvals:
        atomic_write(scene_review_file, (json.dumps(scene_reviewed, indent=2)+"\n").encode("utf-8"))
    scene_reviews = {"required": len(valid_scenes) if single_only else 0, "generated": 0, "approved": 0, "pending": []}
    previous = {}
    try:
        report = json.loads((source_root / "publication-report.json").read_text(encoding="utf-8"))
        previous = {(item["characterId"], item["id"]): item for item in report.get("assets", [])}
    except (OSError, ValueError, TypeError, KeyError):
        pass
    # Review applies to these exact pixels, never to a future replacement sheet.
    approval_file = source_root / "reviewed-sheets.json"
    reviewed = json.loads(approval_file.read_text(encoding="utf-8")) if approval_file.exists() else {}
    valid_keys = {f"{p['id']}:{index}" for p in plan["packs"] for index in (1, 2)}
    for key in approvals:
        if key not in valid_keys:
            raise ValueError("Unknown reviewed character sheet")
        character_id, index = key.rsplit(":", 1)
        sheet_file = source_root / character_id / f"stickers-sheet-{index}.png"
        open_valid(sheet_file, sheet=True)
        reviewed[key] = sha256(sheet_file.read_bytes()).hexdigest()
    if approvals:
        atomic_write(approval_file, (json.dumps(reviewed, indent=2) + "\n").encode("utf-8"))
    approvals = set()
    for key in valid_keys:
        character_id, index = key.rsplit(":", 1)
        file = source_root / character_id / f"stickers-sheet-{index}.png"
        if file.is_file() and reviewed.get(key) == sha256(file.read_bytes()).hexdigest():
            approvals.add(key)
    requests = read_requests(source_root)
    valid_singles = {p['id']+':'+item['id'].removeprefix('sticker-')
                     for p in plan['packs'] for item in p['items'] if item['kind'] == 'sticker'}
    if requests.keys() - valid_singles or single_approvals - requests.keys():
        raise ValueError("Unknown requested standalone sticker")
    single_review_file = source_root / "reviewed-singles.json"
    single_reviewed = json.loads(single_review_file.read_text(encoding="utf-8")) if single_review_file.exists() else {}
    for key in single_approvals:
        file = single_source(source_root, key, requests[key])
        normalize_single(open_valid(file))
        single_reviewed[key] = sha256(file.read_bytes()).hexdigest()
    if single_approvals:
        atomic_write(single_review_file, (json.dumps(single_reviewed, indent=2)+"\n").encode("utf-8"))
    refinements = {"requested": len(requests), "generated": 0, "approved": 0, "retainedPrevious": 0, "pending": []}
    packs, report, warnings = [], [], []
    source_hashes: set[str] = set()
    for planned in plan["packs"]:
        character_id = planned["id"]
        folder = source_root / character_id
        images: dict[str, tuple[Image.Image, str, dict]] = {}
        for sheet_index in (range(2) if not single_only else ()):
            key = f"{character_id}:{sheet_index + 1}"
            sheet_file = folder / f"stickers-sheet-{sheet_index + 1}.png"
            if not sheet_file.exists():
                continue
            if key not in approvals:
                warnings.append(f"Review {sheet_file} and pass --approve-sheet {key} to publish its 35 stickers")
                continue
            try:
                sheet = open_valid(sheet_file, sheet=True)
                sheet_hash = sha256(sheet_file.read_bytes()).hexdigest()
                cropped = cut_sticker_sheet(sheet)
                for reaction, (art, crop_info) in zip(REACTIONS[sheet_index * 35:(sheet_index + 1) * 35], cropped):
                    images[f"sticker-{reaction[0]}"] = (art, sheet_hash, crop_info)
            except (OSError, ValueError) as error:
                warnings.append(f"Rejected {key}: {error}")
        # Refine only the reviewed reaction; preserve its ID, name and tags.
        # Unreviewed or rejected replacements never overwrite the current art.
        for key, request in requests.items():
            role, reaction_id = key.split(":")
            if role != character_id:
                continue
            file = single_source(source_root, key, request)
            present = file.is_file()
            refinements["generated"] += int(present)
            source_hash = sha256(file.read_bytes()).hexdigest() if present else ""
            current_approved = present and single_reviewed.get(key) == source_hash
            if not current_approved:
                refinements["pending"].append(key)
                if present:
                    warnings.append(f"Review {file} and pass --approve-single {key}")
                if single_only:
                    # A new curated campaign must never silently serve an old
                    # sheet cell or an approved single from another campaign.
                    continue
                # A rejected next revision must not roll a repaired asset back
                # to the flawed sheet. Retain the last exact approved pixels.
                approved_hash = single_reviewed.get(key)
                candidates = sorted(file.parent.glob(reaction_id+"-r*.png")) if approved_hash else []
                file = next((candidate for candidate in candidates
                             if sha256(candidate.read_bytes()).hexdigest() == approved_hash), None)
                if file is None:
                    continue
                source_hash = approved_hash
            try:
                art, crop_info = normalize_single(open_valid(file))
                prior = previous.get((character_id, f"sticker-{reaction_id}"), {})
                crop_info.update({"repairRevision": int(file.stem.rsplit("-r", 1)[1]),
                                  "repairReason": request["reason"] if current_approved else prior.get("repairReason", "Previously approved refinement")})
                if current_approved and request.get("mode") == "regenerate":
                    crop_info.update(generationMode="independent-single", generationCampaign=request.get("campaign"))
                images[f"sticker-{reaction_id}"] = (art, source_hash, crop_info)
                refinements["approved" if current_approved else "retainedPrevious"] += 1
            except (OSError, ValueError) as error:
                if key not in refinements["pending"]:
                    refinements["pending"].append(key)
                warnings.append(f"Rejected single {key}: {error}")
        items = []
        for item in planned["items"]:
            original_hash = ""
            crop_info = {}
            try:
                im = None
                if item["kind"] == "image":
                    scene_id = item["id"].removeprefix("image-")
                    original = folder / "images" / f"{scene_id}.png"
                    if not original.exists():
                        if single_only:
                            scene_reviews["pending"].append(character_id+":"+scene_id)
                        continue
                    original_hash = sha256(original.read_bytes()).hexdigest()
                    if single_only:
                        key = character_id+":"+scene_id
                        scene_reviews["generated"] += 1
                        if scene_reviewed.get(key) != original_hash:
                            scene_reviews["pending"].append(key)
                            warnings.append(f"Review {original} and pass --approve-scene {key}")
                            continue
                        scene_reviews["approved"] += 1
                    if original_hash in source_hashes:
                        raise ValueError("Duplicate scene source rejected; every scene must be independently generated")
                    source_hashes.add(original_hash)
                else:
                    if item["id"] not in images:
                        continue
                    im, original_hash, crop_info = images[item["id"]]
                relative = Path(item["url"].removeprefix("/media-packs/"))
                target = destination / relative
                prior = previous.get((character_id, item["id"]))
                if prior and prior.get("sourceSha256") == original_hash and target.is_file() and (item["kind"] != "sticker" or (prior.get("cropVersion") == CROP_VERSION and prior.get("singleVersion") == crop_info.get("singleVersion"))):
                    content = target.read_bytes()
                    if (len(content) == prior.get("bytes") and len(content) <= MAX_BYTES
                            and sha256(content).hexdigest() == prior.get("sha256")):
                        items.append({**item, "url": prior["url"]})
                        report.append(prior)
                        continue
                if im is None:
                    im = open_valid(original)
                encoded = write_art(im, target, sticker=item["kind"] == "sticker")
                url = item["url"] + ("?v=" + encoded["sha256"][:12] if item["kind"] == "sticker" else "")
                items.append({**item, "url": url})
                report.append({"characterId": character_id, "id": item["id"], "sourceSha256": original_hash, "url": url, **encoded, **crop_info})
            except (OSError, ValueError) as error:
                warnings.append(f"Rejected {character_id}/{item['id']}: {error}")
        packs.append({k: v for k, v in planned.items() if k != "items"} | {"items": items})
    destination.mkdir(parents=True, exist_ok=True)
    groups = []
    for item in plan.get("groups", []):
        try:
            original = source_root / "groups/images" / (item["id"] + ".png")
            if not original.is_file():
                continue
            source_hash = sha256(original.read_bytes()).hexdigest()
            if source_hash in source_hashes:
                raise ValueError("Duplicate group source rejected")
            source_hashes.add(source_hash)
            target = destination / Path(item["url"].removeprefix("/media-packs/"))
            prior = previous.get(("groups", item["id"]))
            if prior and prior.get("sourceSha256") == source_hash and target.is_file() and sha256(target.read_bytes()).hexdigest() == prior.get("sha256"):
                report.append(prior)
            else:
                encoded = write_art(open_valid(original), target, sticker=False)
                report.append({"characterId": "groups", "id": item["id"], "sourceSha256": source_hash,
                               "provenance": "user-supplied", "url": item["url"], **encoded})
            groups.append(item)
        except (OSError, ValueError) as error:
            warnings.append(f"Rejected group/{item['id']}: {error}")
    manifest = {"version": 1, "packs": packs, **({"groups": groups} if groups else {})}
    atomic_write(destination / "manifest.json", (json.dumps(manifest, ensure_ascii=False, indent=2) + "\n").encode("utf-8"))
    counts = [{"id": p["id"], **{kind: sum(i["kind"] == kind for i in p["items"]) for kind in ("image", "sticker")}} for p in packs]
    targets = plan.get("targetCounts", {"image": 70, "sticker": 70})
    if any(type(targets.get(kind)) is not int or targets[kind] < 1 for kind in ("image", "sticker")):
        raise ValueError("Invalid per-character media targets")
    complete = bool(counts) and all(p[kind] == targets[kind] for p in counts for kind in ("image", "sticker")) and not refinements["pending"]
    result = {"complete": complete, "targets": targets, "campaign": plan.get("campaign"), "stickerMode": plan.get("stickerMode", "legacy-sheet"), "counts": counts, "groupImages": len(groups), "total": len(report), "bytes": sum(r["bytes"] for r in report), "stickerRefinements": refinements, "sceneReviews": scene_reviews, "warnings": warnings, "assets": report}
    atomic_write(source_root / "publication-report.json", (json.dumps(result, ensure_ascii=False, indent=2) + "\n").encode("utf-8"))
    print(json.dumps({k: v for k, v in result.items() if k != "assets"}, ensure_ascii=False))
    if strict and not complete:
        raise SystemExit("Incomplete pack: only real present assets were published; generation is still required")
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=DEFAULT_SOURCE)
    parser.add_argument("--destination", type=Path, default=DEFAULT_DESTINATION)
    parser.add_argument("--approve-sheet", action="append", default=[], metavar="CHARACTER_ID:N")
    parser.add_argument("--approve-single", action="append", default=[], metavar="CHARACTER_ID:REACTION_ID", help="Approve the exact pixels of a visually reviewed single-sticker refinement")
    parser.add_argument("--approve-scene", action="append", default=[], metavar="CHARACTER_ID:SCENE_ID", help="Approve the exact pixels of a visually reviewed curated scene")
    parser.add_argument("--strict", action="store_true", help="Fail unless every character meets the declared scene and sticker targets")
    args = parser.parse_args()
    publish(args.source.resolve(), args.destination.resolve(), set(args.approve_sheet), args.strict, set(args.approve_single), set(args.approve_scene))
