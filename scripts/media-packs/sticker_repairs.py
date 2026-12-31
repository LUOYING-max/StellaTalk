"""Queue individual, review-gated sticker refinements through the one CLI runner."""
from __future__ import annotations

import argparse
from hashlib import sha256
import json
import os
from pathlib import Path
import re

import numpy as np
from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_SOURCE = ROOT / "output/imagegen/media-packs"
SINGLE_VERSION = 1


def atomic_json(path: Path, value) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + ".repair.tmp")
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    os.replace(temporary, path)


def read_requests(source: Path) -> dict:
    path = source / "sticker-repairs.json"
    data = json.loads(path.read_text(encoding="utf-8")) if path.is_file() else {}
    if not isinstance(data, dict):
        raise ValueError("Sticker repair requests must be an object")
    for key, request in data.items():
        if not re.fullmatch(r"character-[a-z-]+:[a-z0-9-]+", key):
            raise ValueError("Invalid sticker repair key")
        if not isinstance(request, dict) or type(request.get("revision")) is not int or request["revision"] < 1:
            raise ValueError("Invalid sticker repair revision")
        if not isinstance(request.get("reason"), str) or not request["reason"].strip():
            raise ValueError("Sticker repair requires a specific reason")
        if request.get("mode", "repair") not in ("repair", "regenerate"):
            raise ValueError("Invalid standalone sticker mode")
    return data


def single_source(source: Path, key: str, request: dict) -> Path:
    character_id, reaction_id = key.split(":")
    return source / character_id / "stickers-single" / f"{reaction_id}-r{request['revision']}.png"


def normalize_single(image: Image.Image) -> tuple[Image.Image, dict]:
    image = ImageOps.exif_transpose(image).convert("RGB")
    if min(image.size) < 600 or not .85 <= image.width / image.height <= 1.18:
        raise ValueError("Standalone sticker needs a large square source")
    ink = np.min(np.asarray(image), axis=2) < 235
    ys, xs = np.nonzero(ink)
    if not len(xs):
        raise ValueError("Standalone sticker is empty")
    bounds = [int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1]
    if min(bounds[0], bounds[1], image.width-bounds[2], image.height-bounds[3]) < 12:
        raise ValueError("Standalone art reaches the source edge; review or regenerate")
    context = [max(0, bounds[0]-6), max(0, bounds[1]-6), min(image.width, bounds[2]+6), min(image.height, bounds[3]+6)]
    art = ImageOps.contain(image.crop(tuple(context)), (432, 432), Image.Resampling.LANCZOS)
    canvas = Image.new("RGB", (480, 480), "white")
    canvas.paste(art, ((480-art.width)//2, (480-art.height)//2))
    return canvas, {"cropVersion": 2, "singleVersion": SINGLE_VERSION, "sourceKind": "reviewed-single",
                    "cropBox": [0, 0, image.width, image.height], "contentBox": context}


def prepare_repair_jobs(source: Path, characters, reactions) -> list[dict]:
    identities = {"character-"+slug: identity for slug, _, _, identity in characters}
    poses = {slug: (name, pose) for slug, name, _, _, pose in reactions}
    jobs = []
    for key, request in sorted(read_requests(source).items()):
        character_id, reaction_id = key.split(":")
        if character_id not in identities or reaction_id not in poses:
            raise ValueError("Unknown sticker character or reaction")
        folder = source / character_id
        regenerate = request.get("mode") == "regenerate"
        snapshot = folder / "sticker-repair-references" / f"{reaction_id}.png"
        if not regenerate and not snapshot.is_file():
            original = ROOT / "public/media-packs" / character_id / "stickers" / f"{reaction_id}.webp"
            snapshot.parent.mkdir(parents=True, exist_ok=True)
            with Image.open(original) as image:
                image.convert("RGB").save(snapshot)
        name, pose = poses[reaction_id]
        prompt = f'''Use case: precise-object-edit
Asset type: ONE standalone refined chat sticker, never a sheet.
Input images: Image 1 is the identity/costume reference. Image 2 is the exact sticker to refine; preserve its face, expression, hairstyle, costume, pose concept, palette, caption and charming 2.5-head chibi drawing style.
Identity invariants: {identities[character_id]}.
Reaction: {pose}.
Primary edit: {request['reason']}.
Hands: carefully redraw the affected hands and their connection to the wrists/forearms. Exactly two arms and at most two visible hands, naturally connected. Each human hand has five anatomically consistent fingers including one thumb, but naturally occluded digits stay occluded; tiny closed fists may use clean simplified chibi contours. Clear thumb placement, natural finger bends and believable grips. No extra fingers, merged overlapping palms, detached fingertips, extra wrists or reversed joints. Preserve the gesture and correctly draw contact with any cup, book, controller or other prop.
Composition: one complete sticker on a pure white 1024x1024 background. Keep ALL hair, ears, hands, props, doodles and caption comfortably within the central 820x820 area with at least90 pixels white on every edge. Recover any clipped original tips. Delicate crisp dark linework and soft pastel cel shading, consistent line weight.
Text (verbatim): "{name}". Preserve exactly this one short simplified-Chinese caption, clean and readable above the character.
Constraints: refine only the requested anatomy/completeness issue. Keep the reference identity and outfit, all other facial features and colors. One character only, modest fully clothed. No grid, panels, additional characters, extra captions, logos or watermarks. Do not copy defects from Image 2.
'''
        prefix = "sticker-single" if regenerate else "sticker-repair"
        references = [folder / "identity-reference.png", snapshot]
        if regenerate:
            from single_sticker_prompt import generation_prompt
            prompt = generation_prompt(identities[character_id], reaction_id, name, pose, request["reason"])
            references[1] = source / "references/sticker-style.png"
        prompt_file = folder / "prompts" / f"{prefix}-{reaction_id}-r{request['revision']}.txt"
        prompt_file.parent.mkdir(parents=True, exist_ok=True)
        if not prompt_file.is_file() or prompt_file.read_text(encoding="utf-8") != prompt:
            prompt_file.write_text(prompt, encoding="utf-8")
        jobs.append({"characterId": character_id, "kind": "image",
                     "id": f"{prefix}-{reaction_id}-r{request['revision']}", "priority": request.get("priority", 100 if regenerate else 1),
                     "mediaKind": "sticker-single",
                     "promptFile": str(prompt_file.relative_to(ROOT)),
                     "out": str(single_source(source, key, request).relative_to(ROOT)),
                     "images": [str(reference.relative_to(ROOT)) for reference in references],
                     "size": "1536x1536" if regenerate else "1024x1024", "quality": "high"})
    return jobs


def enqueue(source: Path, changes: list[dict], *, retry: bool = False) -> dict:
    from prepare import CHARACTERS, REACTIONS
    from run import read_jobs, job_lock
    with job_lock(source / "repair-queue.writer.lock") as acquired:
        if not acquired:
            raise ValueError("Another repair update is active")
        requests = read_requests(source)
        valid_roles = {"character-"+row[0] for row in CHARACTERS}
        valid_reactions = {row[0] for row in REACTIONS}
        for change in changes:
            if change.get("status") != "repair":
                continue
            role, reaction = change["characterId"], change["reactionId"].removeprefix("sticker-")
            if role not in valid_roles or reaction not in valid_reactions:
                raise ValueError("Unknown sticker character or reaction")
            key = role+":"+reaction
            reason = change["reason"].strip()
            fix = change.get("suggestedFix", "").strip()
            full_reason = reason + (" Suggested correction: "+fix if fix else "")
            prior = requests.get(key)
            revision = prior["revision"] + int(retry) if prior else 1
            if prior and full_reason not in prior["reason"]:
                full_reason = prior["reason"] + " Also correct: " + full_reason
            elif prior:
                full_reason = prior["reason"]
            requests[key] = {**(prior or {}), "revision": revision, "reason": full_reason}
        atomic_json(source/"sticker-repairs.json", requests)
        replacements = prepare_repair_jobs(source, CHARACTERS, REACTIONS)
        # Keep obsolete completed revisions in their folders, never in the live queue.
        jobs = [job for job in read_jobs(source/"jobs.json") if not job["id"].startswith(("sticker-repair-", "sticker-single-"))]
        atomic_json(source/"jobs.json", jobs+replacements)
        read_jobs(source/"jobs.json")
        return {"requestedSingles": len(requests), "jobs": len(jobs)+len(replacements)}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=DEFAULT_SOURCE)
    parser.add_argument("--audit", type=Path, required=True, help="Array of per-sticker audit records; only repair entries are queued")
    parser.add_argument("--retry", action="store_true", help="Explicitly increment listed repair revisions after visual rejection")
    args = parser.parse_args()
    data = json.loads(args.audit.read_text(encoding="utf-8-sig"))
    if isinstance(data, dict):
        data = data["items"]
    print(json.dumps(enqueue(args.source.resolve(), data, retry=args.retry), ensure_ascii=False))
