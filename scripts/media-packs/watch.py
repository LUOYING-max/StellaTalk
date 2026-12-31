#!/usr/bin/env python3
"""Publish completed scene files and explicitly reviewed stickers as they arrive."""
import argparse
from contextlib import redirect_stdout
from io import StringIO
import json
from pathlib import Path
import time

from publish import DEFAULT_DESTINATION, DEFAULT_SOURCE, publish
from run import job_lock


def signature(source: Path):
    files = [*source.glob("character-*/images/*.png"), *source.glob("character-*/stickers-sheet-*.png"),
             *source.glob("character-*/stickers-single/*.png"), *source.glob("groups/images/*.png")]
    files += [source / "planned-manifest.json", source / "reviewed-sheets.json",
              source / "sticker-repairs.json", source / "reviewed-singles.json", source / "reviewed-scenes.json"]
    return tuple(sorted((str(p), p.stat().st_size, p.stat().st_mtime_ns)
                        for p in files if p.is_file() and not p.name.startswith(".")))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=DEFAULT_SOURCE)
    parser.add_argument("--destination", type=Path, default=DEFAULT_DESTINATION)
    parser.add_argument("--watch", action="store_true")
    parser.add_argument("--interval", type=float, default=60)
    args = parser.parse_args()
    if args.interval < 10:
        parser.error("interval must be at least 10 seconds")
    source, destination = args.source.resolve(), args.destination.resolve()
    with job_lock(source / "publication.watch.lock") as acquired:
        if not acquired:
            print(json.dumps({"status": "publisher_already_active"}), flush=True)
            return 1
        previous = None
        while True:
            current = signature(source)
            if current != previous:
                with redirect_stdout(StringIO()):
                    result = publish(source, destination, set(), False)
                previous = current
                print(json.dumps({"status": "published", "complete": result["complete"], "total": result["total"],
                                  "counts": result["counts"], "groupImages": result["groupImages"], "pendingReviews": len(result["warnings"])}), flush=True)
                if result["complete"]:
                    return 0
            if not args.watch:
                return 0
            time.sleep(args.interval)


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except KeyboardInterrupt:
        raise SystemExit(130)
