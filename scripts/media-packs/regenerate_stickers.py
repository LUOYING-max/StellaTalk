"""Prepare the user-requested full single-sticker regeneration; no API calls."""
from __future__ import annotations

import argparse
from datetime import datetime, timezone
import json
from pathlib import Path

from sticker_repairs import DEFAULT_SOURCE, atomic_json, prepare_repair_jobs, read_requests

CAMPAIGN = "curated-single-10-20261116"
POLICY_FILE = "sticker-generation-policy.json"
CURATED_SCENES = ("breakfast", "bedtime", "notes-plan", "game-night", "puzzle",
                  "forest-stream", "miss-you", "relieved", "cheer-up", "train-window")
CURATED_REACTIONS = ("hello", "thanks", "happy", "miss", "sad", "hug",
                     "cheer", "goodnight", "eat", "gaming")
CURATED_TAGS = {
    "forest-stream": ["风景"], "miss-you": ["孤单", "孤独"],
    "cheer-up": ["开心"], "miss": ["孤单"], "sad": ["伤心"], "hello": ["热情"],
}

# Cover the user's everyday and emotional scenarios before more travel variants.
# Rotating this list spreads the first wave across the ten selected situations.
SCENE_FIRST = CURATED_SCENES


def read_policy(source: Path) -> dict:
    file = source / POLICY_FILE
    if not file.is_file():
        return {}
    policy = json.loads(file.read_text(encoding="utf-8"))
    if policy.get("mode") != "single" or not isinstance(policy.get("campaign"), str):
        raise ValueError("Invalid standalone sticker policy")
    return policy


def schedule_jobs(source: Path, jobs: list[dict], characters, reactions, scene_groups) -> list[dict]:
    """Interleave remaining scenes and singles without restarting the live runner."""
    from run import ROOT, verify_output
    if not read_policy(source):
        return jobs
    roles = ["character-" + row[0] for row in characters]
    policy = read_policy(source)
    selected = policy.get("reactionIds", [row[0] for row in reactions])
    reaction_order = {reaction: index for index, reaction in enumerate(selected)}
    diverse = [rows[index][0] for index in range(7) for _, rows in scene_groups]
    by_role = {role: {} for role in roles}
    for job in jobs:
        if (job["characterId"] in by_role and job["kind"] == "image"
                and not job["id"].startswith(("pet-", "sticker-"))):
            by_role[job["characterId"]][job["id"]] = job
    for role_index, role in enumerate(roles):
        offset = role_index % len(SCENE_FIRST)
        rotated = list(SCENE_FIRST[offset:] + SCENE_FIRST[:offset])
        ordered = list(dict.fromkeys(rotated + diverse))
        remaining_index = 0
        for scene in ordered:
            job = by_role[role].get(scene)
            if not job:
                continue
            exists = verify_output((ROOT / job["out"]).resolve(), "image")
            job["priority"] = 50 + 2 * remaining_index
            job["scheduleLane"] = "scene"
            remaining_index += int(not exists)
    requests = read_requests(source)
    for job in jobs:
        if not job["id"].startswith("sticker-single-"):
            continue
        reaction = job["id"].removeprefix("sticker-single-").rsplit("-r", 1)[0]
        job["priority"] = 51 + 2 * reaction_order[reaction]
        job["scheduleLane"] = "sticker-single"
        # Inspect all ten distinct gestures early, before producing many copies
        # of one gesture. This finite sample wave cannot starve the scene lane.
        role_index = roles.index(job["characterId"])
        if role_index < len(selected) and reaction == selected[role_index]:
            job["priority"] = role_index + 1
        requests[job["characterId"] + ":" + reaction]["priority"] = job["priority"]
    atomic_json(source / "sticker-repairs.json", requests)
    return [job for job in jobs if job["kind"] != "sticker-sheet"]


def regenerate_all(source: Path, *, campaign: str = CAMPAIGN) -> dict:
    from prepare import CHARACTERS, REACTIONS, SCENE_GROUPS
    from run import job_lock, read_jobs
    with job_lock(source / "repair-queue.writer.lock") as acquired:
        if not acquired:
            raise ValueError("Another sticker queue update is active")
        previous_requests = read_requests(source)
        requests = {}
        for filename in ("planned-manifest.json", "jobs.json"):
            original = source / filename
            backup = source / (original.stem + "-before-" + campaign + ".json")
            if original.is_file() and not backup.is_file():
                atomic_json(backup, json.loads(original.read_text(encoding="utf-8")))
        archive = source / ("sticker-repairs-before-" + campaign + ".json")
        if not archive.is_file():
            atomic_json(archive, previous_requests)
        created = 0
        for slug, *_ in CHARACTERS:
            for reaction in CURATED_REACTIONS:
                key = "character-" + slug + ":" + reaction
                prior = previous_requests.get(key, {})
                if prior.get("mode") == "regenerate" and prior.get("campaign") == campaign:
                    requests[key] = prior
                    continue
                requests[key] = {
                    "revision": prior.get("revision", 0) + 1,
                    "mode": "regenerate", "campaign": campaign,
                    "reason": "User requested every sticker be regenerated independently. Create a new clean single drawing from the character identity and style references; do not reuse any old sheet cell or defective hand.",
                }
                created += 1
        atomic_json(source / "sticker-repairs.json", requests)
        atomic_json(source / POLICY_FILE, {
            "version": 1, "mode": "single", "campaign": campaign,
            "requestedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "characters": len(CHARACTERS), "stickersPerCharacter": len(CURATED_REACTIONS),
            "requestedSingles": len(CHARACTERS) * len(CURATED_REACTIONS),
            "scenesPerCharacter": len(CURATED_SCENES),
            "sceneIds": list(CURATED_SCENES), "reactionIds": list(CURATED_REACTIONS),
            "schedule": "alternating-scenes-and-singles",
            "review": "manual-exact-source-sha256",
        })
        jobs = [job for job in read_jobs(source / "jobs.json")
                if job["kind"] != "sticker-sheet"
                and not job["id"].startswith(("sticker-repair-", "sticker-single-"))
                and (job["id"].startswith("pet-") or job["id"] in CURATED_SCENES)]
        for job in jobs:
            if not job["id"].startswith("pet-"):
                job.update(size="2048x1360", quality="high")
        jobs += prepare_repair_jobs(source, CHARACTERS, REACTIONS)
        jobs = schedule_jobs(source, jobs, CHARACTERS, REACTIONS, SCENE_GROUPS)
        atomic_json(source / "jobs.json", jobs)
        read_jobs(source / "jobs.json")
        plan_file = source / "planned-manifest.json"
        plan = json.loads(plan_file.read_text(encoding="utf-8"))
        plan.update(stickerMode="single", campaign=campaign,
                    targetCounts={"image": len(CURATED_SCENES), "sticker": len(CURATED_REACTIONS)})
        for pack in plan["packs"]:
            pack["items"] = [item for item in pack["items"] if
                             (item["kind"] == "image" and item["id"].removeprefix("image-") in CURATED_SCENES)
                             or (item["kind"] == "sticker" and item["id"].removeprefix("sticker-") in CURATED_REACTIONS)]
            if len(pack["items"]) != len(CURATED_SCENES) + len(CURATED_REACTIONS):
                raise ValueError("Curated catalog is missing a requested item")
            for item in pack["items"]:
                slug = item["id"].split("-", 1)[1]
                item["tags"] = list(dict.fromkeys(item["tags"] + CURATED_TAGS.get(slug, [])))
        atomic_json(plan_file, plan)
        previous_audit = source / "hand-audit.json"
        archive_audit = source / ("hand-audit-before-" + campaign + ".json")
        if previous_audit.is_file() and not archive_audit.is_file():
            atomic_json(archive_audit, json.loads(previous_audit.read_text(encoding="utf-8")))
        atomic_json(previous_audit, {
            "complete": False, "phase": "curated-single-regeneration",
            "campaign": campaign, "requested": len(requests),
            "note": "The former sheet review is archived. Every new independent source requires visual review and exact SHA approval.",
        })
        return {"campaign": campaign, "newRequests": created, "requestedSingles": len(requests),
                "stickerSheetJobs": sum(j["kind"] == "sticker-sheet" for j in jobs),
                "sceneJobs": sum(j.get("scheduleLane") == "scene" for j in jobs),
                "singleJobs": sum(j.get("scheduleLane") == "sticker-single" for j in jobs)}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=DEFAULT_SOURCE)
    args = parser.parse_args()
    print(json.dumps(regenerate_all(args.source.resolve()), ensure_ascii=False))
