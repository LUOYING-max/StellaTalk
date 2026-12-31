"""Combine visual review evidence and verify that every flagged sticker was repaired."""
from __future__ import annotations

import argparse
from collections import Counter
from datetime import datetime, timezone
from hashlib import sha256
import json
from pathlib import Path
import re
from urllib.parse import urlsplit

from PIL import Image, UnidentifiedImageError

from sticker_repairs import atomic_json, DEFAULT_SOURCE

ROOT = Path(__file__).resolve().parents[2]


def verify_published_asset(asset: dict, planned: dict, destination: Path) -> None:
    """Verify the bytes actually served, including cache key and path confinement."""
    key = (asset["characterId"], asset["id"])
    digest = asset.get("sha256", "")
    if not isinstance(digest, str) or not re.fullmatch("[a-f0-9]{64}", digest):
        raise ValueError(f"Invalid published sticker hash: {key}")
    url = urlsplit(asset.get("url", ""))
    expected_path = urlsplit(planned["url"]).path
    if (url.scheme or url.netloc or url.fragment or url.path != expected_path
            or not re.fullmatch(r"/media-packs/character-[a-z-]+/stickers/[a-z0-9-]+\.webp", url.path)):
        raise ValueError(f"Unsafe or mismatched published sticker URL: {key}")
    if url.query != "v=" + digest[:12]:
        raise ValueError(f"Published sticker cache version differs from its content hash: {key}")
    root = destination.resolve()
    file = (root / url.path.removeprefix("/media-packs/")).resolve()
    if not file.is_relative_to(root):
        raise ValueError(f"Published sticker escapes destination: {key}")
    if not file.is_file():
        raise ValueError(f"Published sticker file is missing: {key}")
    data = file.read_bytes()
    if sha256(data).hexdigest() != digest:
        raise ValueError(f"Published sticker bytes differ from publication report: {key}")
    if asset.get("bytes") != len(data):
        raise ValueError(f"Published sticker byte count differs from publication report: {key}")
    try:
        with Image.open(file) as image:
            if image.format != "WEBP" or image.size != (480, 480):
                raise ValueError(f"Published sticker must be a 480x480 WebP: {key}")
            image.load()
    except (OSError, UnidentifiedImageError) as error:
        raise ValueError(f"Published sticker cannot be decoded: {key}") from error
    if asset.get("size") != [480, 480]:
        raise ValueError(f"Published sticker dimensions differ from publication report: {key}")


def combine(reports: list[Path], source: Path, destination: Path) -> dict:
    plan = json.loads((source/"planned-manifest.json").read_text(encoding="utf-8"))
    publication = json.loads((source/"publication-report.json").read_text(encoding="utf-8"))
    expected = {(pack["id"], item["id"].removeprefix("sticker-")): item
                for pack in plan["packs"] for item in pack["items"] if item["kind"] == "sticker"}
    live = {}
    for item in publication["assets"]:
        if not item["id"].startswith("sticker-"):
            continue
        key = (item["characterId"], item["id"].removeprefix("sticker-"))
        if key not in expected or key in live:
            raise ValueError(f"Unknown or duplicate published sticker: {key}")
        verify_published_asset(item, expected[key], destination)
        live[key] = item
    reviewed_file = source/"reviewed-singles.json"
    approved = json.loads(reviewed_file.read_text(encoding="utf-8")) if reviewed_file.is_file() else {}
    items, seen = [], set()
    for report in reports:
        data = json.loads(report.read_text(encoding="utf-8-sig"))
        reviewer = data.get("reviewer", report.stem) if isinstance(data, dict) else report.stem
        rows = data["items"] if isinstance(data, dict) else data
        for row in rows:
            key = (row["characterId"], row["reactionId"].removeprefix("sticker-"))
            if key not in expected or key in seen:
                raise ValueError(f"Unknown or duplicate visual audit record: {key}")
            seen.add(key)
            if row.get("status") not in ("pass", "no_visible_hands", "repair") or not row.get("reason", "").strip():
                raise ValueError(f"Visual review is incomplete: {key}")
            original_hash = row.get("sha256", row.get("sourceHash", ""))
            if not re.fullmatch("[a-f0-9]{64}", original_hash):
                raise ValueError(f"Missing exact reviewed pixel hash: {key}")
            asset = live.get(key)
            if not asset:
                raise ValueError(f"Audited sticker is missing from publication: {key}")
            single_approved = (asset.get("sourceKind") == "reviewed-single"
                               and bool(asset.get("sourceSha256"))
                               and approved.get(":".join(key)) == asset["sourceSha256"])
            if asset.get("sourceKind") == "reviewed-single" and not single_approved:
                raise ValueError(f"Published single replacement is not approved: {key}")
            changed = asset["sha256"] != original_hash
            if changed and not single_approved:
                raise ValueError(f"Sticker changed without a reviewed replacement: {key}")
            final_status = "refined" if changed and single_approved else row["status"]
            if final_status == "repair":
                final_status = "pending_repair"
            items.append({"characterId": key[0], "reactionId": key[1],
                          "name": expected[key]["name"], "category": expected[key]["category"],
                          "reviewer": reviewer, "originalStatus": row["status"],
                          "reason": row["reason"], "suggestedFix": row.get("suggestedFix", ""),
                          "reviewPage": row.get("reviewPage", row.get("page", "")),
                          "reviewedSha256": original_hash, "finalStatus": final_status,
                          "finalSha256": asset["sha256"], "url": asset["url"]})
    missing = set(expected)-seen
    if missing:
        raise ValueError(f"Visual review is missing {len(missing)} stickers")
    counts = dict(Counter(item["finalStatus"] for item in items))
    role_counts = dict(Counter(item["characterId"] for item in items))
    return {"reviewedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "scope": "Every individual sticker: hand count, palm/finger silhouette, wrist connections, grips and natural chibi occlusion",
            "complete": not counts.get("pending_repair", 0), "reviewed": len(items),
            "originalHandDefects": sum(item["originalStatus"] == "repair" for item in items),
            "counts": counts, "roles": role_counts, "items": items}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--report", type=Path, action="append", required=True)
    parser.add_argument("--source", type=Path, default=DEFAULT_SOURCE)
    parser.add_argument("--destination", type=Path, default=ROOT/"public/media-packs")
    parser.add_argument("--output", type=Path, default=DEFAULT_SOURCE/"hand-audit.json")
    args = parser.parse_args()
    result = combine(args.report, args.source, args.destination)
    atomic_json(args.output, result)
    print(json.dumps({key: value for key, value in result.items() if key != "items"}, ensure_ascii=False))
    if not result["complete"]:
        raise SystemExit("Some visually flagged hand defects still need reviewed replacements")
