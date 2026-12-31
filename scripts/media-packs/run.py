#!/usr/bin/env python3
"""Resume media-pack jobs by orchestrating the unmodified imagegen skill CLI.

This module imports no SDK or HTTP client. Credentials stay in the subprocess
environment. Logs contain whitelisted metadata, never raw provider output.
"""
from __future__ import annotations

import argparse
from collections import Counter, defaultdict, deque
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from datetime import datetime, timezone
from hashlib import sha256
import json
import os
from pathlib import Path
import random
import re
import signal
import subprocess
import sys
import threading
import time
from uuid import uuid4

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "output/imagegen/media-packs"
DEFAULT_CLI = Path.home() / ".codex/skills/.system/imagegen/scripts/image_gen.py"
STOP = threading.Event()
LOG_LOCK = threading.Lock()
PROCESS_LOCK = threading.Lock()
PROCESSES: set[subprocess.Popen] = set()
AUTH_FAILED = threading.Event()
RATE_PAUSED = threading.Event()
RATE_LOCK = threading.Lock()
RATE_STREAK = 0


def scoped_path(raw: str) -> Path:
    path = (ROOT / raw).resolve()
    if not path.is_relative_to(ROOT):
        raise ValueError("Job paths must stay inside the project workspace")
    return path


def verify_output(path: Path, kind: str) -> dict | None:
    if not path.is_file():
        return None
    try:
        with Image.open(path) as im:
            if im.format != "PNG":
                return None
            im.verify()
        with Image.open(path) as im:
            im.load()
            width, height = im.size
            if kind == "sticker-sheet":
                valid = width >= 1000 and height >= 1400 and .55 <= width / height <= .9
            else:
                valid = width >= 600 and height >= 400 and 1 <= width / height <= 2
            if not valid:
                return None
        return {"width": width, "height": height, "bytes": path.stat().st_size,
                "sha256": sha256(path.read_bytes()).hexdigest()}
    except (OSError, ValueError, Image.DecompressionBombError):
        return None


def read_jobs(path: Path) -> list[dict]:
    jobs = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(jobs, list):
        raise ValueError("jobs.json must contain an array")
    seen = set()
    for job in jobs:
        if not isinstance(job, dict) or job.get("kind") not in ("image", "sticker-sheet"):
            raise ValueError("Invalid job kind")
        if not re.fullmatch(r"character-[a-z-]+", str(job.get("characterId", ""))):
            raise ValueError("Invalid character ID")
        if not re.fullmatch(r"[a-z0-9-]+", str(job.get("id", ""))):
            raise ValueError("Invalid job ID")
        target = scoped_path(job["out"])
        if target.suffix != ".png" or target in seen:
            raise ValueError("Job outputs must be unique PNG files")
        seen.add(target)
        if not scoped_path(job["promptFile"]).is_file():
            raise ValueError("Missing prompt")
        if not job.get("images") or not all(scoped_path(p).is_file() for p in job["images"]):
            raise ValueError("Missing reference")
        if job.get("quality") not in ("low", "medium", "high", "auto"):
            raise ValueError("Invalid quality")
        if type(job.get("priority", 100)) is not int or not 0 <= job.get("priority", 100) <= 1000:
            raise ValueError("Invalid job priority")
        if not re.fullmatch(r"[1-9][0-9]*x[1-9][0-9]*", job.get("size", "")):
            raise ValueError("Invalid size")
    return jobs


def fair_order(jobs: list[dict]) -> list[dict]:
    """Alternate image/sheet within a role, then round-robin all roles."""
    groups = defaultdict(lambda: {"image": deque(), "sticker-sheet": deque()})
    for job in jobs:
        groups[job["characterId"]][job["kind"]].append(job)
    queues = []
    for character_id in sorted(groups):
        by_kind, ordered = groups[character_id], deque()
        while by_kind["image"] or by_kind["sticker-sheet"]:
            for kind in ("image", "sticker-sheet"):
                if by_kind[kind]:
                    ordered.append(by_kind[kind].popleft())
        queues.append(ordered)
    result = []
    while any(queues):
        for queue in queues:
            if queue:
                result.append(queue.popleft())
    return sorted(result, key=lambda job: job.get("priority", 100))


@contextmanager
def job_lock(path: Path):
    """OS-held locks release on crash; leftover sidecar files are harmless."""
    path.parent.mkdir(parents=True, exist_ok=True)
    handle, acquired = path.open("a+b"), False
    try:
        handle.seek(0, 2)
        if not handle.tell():
            handle.write(b"0")
            handle.flush()
        handle.seek(0)
        try:
            if os.name == "nt":
                import msvcrt
                msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
            acquired = True
        except OSError:
            pass
        yield acquired
    finally:
        if acquired:
            handle.seek(0)
            if os.name == "nt":
                import msvcrt
                msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                import fcntl
                fcntl.flock(handle, fcntl.LOCK_UN)
        handle.close()


def outcome_category(raw: str, code: int) -> str:
    text = raw.lower()
    categories = [
        ("quota_exhausted", ("insufficient_quota", "insufficient balance", "余额不足", "quota exceeded", "billing hard limit")),
        ("authentication_failed", ("401", "authenticationerror", "invalid_api_key", "unauthorized", "invalid api key")),
        ("rate_limited", ("429", "ratelimit", "rate limit", "too many requests", "concurrency limit", "too many concurrent", "并发")),
        ("request_timeout", ("timed out", "timeout", "apitimeout")),
        ("model_unavailable", ("model_not_found", "model not found", "unsupported model", "does not exist")),
        ("provider_unavailable", ("connectionerror", "connection reset", "connecterror", "network", "502", "503", "504")),
        ("content_rejected", ("safety", "content_policy", "moderation")),
        ("invalid_request", ("badrequesterror", "status code: 400", "invalid_request")),
    ]
    return next((category for category, terms in categories if any(t in text for t in terms)), "cli_failed" if code else "invalid_output")


def emit(args, job: dict | None, status: str, **fields) -> dict:
    entry = {"time": datetime.now(timezone.utc).isoformat(timespec="seconds"), "status": status}
    if job:
        entry.update({"characterId": job["characterId"], "id": job["id"], "kind": job["kind"]})
    entry.update(fields)
    serialized = json.dumps(entry, ensure_ascii=False)
    with LOG_LOCK:
        with args.log.open("a", encoding="utf-8") as file:
            file.write(serialized + "\n")
        print(serialized, flush=True)
    return entry


def invoke_cli(args, job: dict, temporary: Path) -> tuple[int, str]:
    cmd = [sys.executable, str(args.cli), "edit", "--model", "gpt-image-2",
           "--prompt-file", str(scoped_path(job["promptFile"])),
           "--size", job["size"], "--quality", args.quality or job["quality"],
           "--output-format", "png", "--no-augment", "--out", str(temporary)]
    for reference in job["images"]:
        cmd.extend(["--image", str(scoped_path(reference))])
    env = os.environ.copy()
    env["PYTHONIOENCODING"] = "utf-8"  # Inherit OPENAI_BASE_URL when configured.
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0) if os.name == "nt" else 0
    process = subprocess.Popen(cmd, cwd=ROOT, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, creationflags=flags)
    with PROCESS_LOCK:
        PROCESSES.add(process)
    try:
        raw, _ = process.communicate(timeout=args.timeout)
        return process.returncode, raw.decode("utf-8", errors="replace")
    except subprocess.TimeoutExpired:
        process.kill()
        process.communicate()
        return -1, "timeout"
    finally:
        with PROCESS_LOCK:
            PROCESSES.discard(process)


def run_job(args, job: dict) -> str:
    if STOP.is_set():
        return "cancelled"
    target = scoped_path(job["out"])
    with job_lock(target.with_suffix(".png.lock")) as acquired:
        if not acquired:
            emit(args, job, "locked_by_another_runner")
            return "locked"
        if existing := verify_output(target, job["kind"]):
            emit(args, job, "skipped_verified", **existing)
            return "skipped"
        # A process can finish writing while its supervisor is interrupted.
        # Recover a complete staging image before making another paid request.
        for candidate in sorted(target.parent.glob(f".{target.stem}.pending-*.png"), key=lambda p: p.stat().st_mtime, reverse=True):
            if recovered := verify_output(candidate, job["kind"]):
                os.replace(candidate, target)
                emit(args, job, "recovered_verified", **recovered)
                return "recovered"
        for attempt in range(1, args.attempts + 1):
            if STOP.is_set():
                return "cancelled"
            temporary = target.with_name(f".{target.stem}.pending-{uuid4().hex}.png")
            started = time.monotonic()
            emit(args, job, "started", attempt=attempt)
            try:
                code, raw = invoke_cli(args, job, temporary)
                verified = verify_output(temporary, job["kind"])
                if code == 0 and verified:
                    os.replace(temporary, target)
                    update_rate_streak(False)
                    emit(args, job, "completed", attempt=attempt, seconds=round(time.monotonic() - started, 1), **verified)
                    return "completed"
                category = outcome_category(raw, code)
                raw = ""
            except (OSError, ValueError):
                category = "local_cli_error"
            finally:
                if temporary.exists():
                    rejected = target.parent / "rejected" / temporary.name.lstrip(".")
                    rejected.parent.mkdir(parents=True, exist_ok=True)
                    os.replace(temporary, rejected)
            emit(args, job, "attempt_failed", attempt=attempt, category=category, seconds=round(time.monotonic() - started, 1))
            streak = update_rate_streak(category == "rate_limited")
            if streak >= 3:
                RATE_PAUSED.set()
                STOP.set()
                emit(args, job, "queue_paused_rate_limit", consecutiveRateErrors=streak,
                     message="Three consecutive concurrency/429 errors; rerun later to resume verified outputs")
                break
            if category in ("authentication_failed", "quota_exhausted"):
                AUTH_FAILED.set()
                STOP.set()
                break
            if category in ("model_unavailable", "content_rejected", "invalid_request", "invalid_output", "local_cli_error"):
                break
            if attempt < args.attempts:
                delay = min(args.backoff_max, args.backoff * 2 ** (attempt - 1)) + random.uniform(0, min(args.backoff, 5))
                emit(args, job, "retry_wait", attempt=attempt, seconds=round(delay, 1))
                STOP.wait(delay)
        emit(args, job, "failed")
        return "failed"


def update_rate_streak(rate_limited: bool) -> int:
    global RATE_STREAK
    with RATE_LOCK:
        RATE_STREAK = RATE_STREAK + 1 if rate_limited else 0
        return RATE_STREAK


def execute_queue(args, queue: list[dict], skipped: int) -> int:
    results = Counter()
    started = time.monotonic()
    if args.concurrency == 1:
        attempted = set()
        stamp = args.jobs.stat().st_mtime_ns
        while queue and not STOP.is_set():
            if args.pause_file.is_file():
                emit(args, None, "queue_paused_by_file", message="Current request completed; remove pause file and rerun to resume")
                STOP.set()
                break
            job = queue.pop(0)
            attempted.add(job["out"])
            try:
                results[run_job(args, job)] += 1
            except Exception:
                results["failed"] += 1
                emit(args, None, "runner_job_error", category="local_runner_error")
            # A single request remains active at most. New role jobs and priority
            # changes are picked up after the active paid request safely finishes.
            current_stamp = args.jobs.stat().st_mtime_ns
            if current_stamp != stamp:
                jobs = selected_jobs(args)
                queue = [j for j in fair_order(jobs) if j["out"] not in attempted
                         and not verify_output(scoped_path(j["out"]), j["kind"])]
                if args.limit is not None:
                    queue = queue[:max(0, args.limit - len(attempted))]
                stamp = current_stamp
                emit(args, None, "queue_reloaded", pending=len(queue))
    else:
        with ThreadPoolExecutor(max_workers=args.concurrency) as pool:
            futures = [pool.submit(run_job, args, job) for job in queue]
            for future in futures:
                try:
                    results[future.result()] += 1
                except Exception:
                    results["failed"] += 1
                    emit(args, None, "runner_job_error", category="local_runner_error")
    emit(args, None, "run_finished", seconds=round(time.monotonic() - started, 1), results=dict(results), skipped=skipped, interrupted=STOP.is_set(),
         pausedForRateLimit=RATE_PAUSED.is_set(), credentialOrQuotaFailure=AUTH_FAILED.is_set())
    return 1 if results["failed"] or results["locked"] or STOP.is_set() else 0


def selected_jobs(args) -> list[dict]:
    wanted = {c if c.startswith("character-") else "character-" + c for c in args.character}
    return [j for j in read_jobs(args.jobs) if (not wanted or j["characterId"] in wanted)
            and (args.kind == "all" or j["kind"] == args.kind)]


def stop_children(signum=None, frame=None) -> None:
    STOP.set()
    with PROCESS_LOCK:
        for process in tuple(PROCESSES):
            try:
                process.terminate()
            except OSError:
                pass


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jobs", type=Path, default=SOURCE / "jobs.json")
    parser.add_argument("--cli", type=Path, default=DEFAULT_CLI)
    parser.add_argument("--log", type=Path, default=SOURCE / "run-events.jsonl")
    parser.add_argument("--concurrency", type=int, default=1, help="Global active CLI requests for this runner; 1 avoids provider concurrency limits")
    parser.add_argument("--attempts", type=int, default=3, help="Maximum CLI invocations per job; SDK may also retry internally")
    parser.add_argument("--timeout", type=float, default=900, help="Maximum seconds per CLI invocation")
    parser.add_argument("--backoff", type=float, default=15)
    parser.add_argument("--backoff-max", type=float, default=120)
    parser.add_argument("--limit", type=int, help="Maximum new jobs to attempt; verified existing outputs do not count")
    parser.add_argument("--character", action="append", default=[], help="Character ID or slug; repeat for multiple")
    parser.add_argument("--kind", choices=("all", "image", "sticker-sheet"), default="all")
    parser.add_argument("--quality", choices=("low", "medium", "high", "auto"), help="Explicitly override job quality")
    parser.add_argument("--dry-run", action="store_true", help="Validate and show queue without API calls")
    parser.add_argument("--pause-file", type=Path, default=SOURCE / "PAUSE", help="Finish the active request, then pause when this file exists")
    args = parser.parse_args()
    if not 1 <= args.concurrency <= 8 or not 1 <= args.attempts <= 5:
        parser.error("concurrency must be 1..8 and attempts 1..5")
    if args.timeout <= 0 or args.backoff < 0 or args.backoff_max < args.backoff or (args.limit is not None and args.limit < 1):
        parser.error("Invalid timeout/backoff/limit")
    if not args.cli.is_file():
        parser.error("Installed imagegen CLI not found; use --cli with its exact path")
    args.log = args.log.resolve()
    args.log.parent.mkdir(parents=True, exist_ok=True)
    wanted = {c if c.startswith("character-") else "character-" + c for c in args.character}
    jobs = selected_jobs(args)
    if wanted - {j["characterId"] for j in jobs}:
        parser.error("Unknown character or empty character/kind selection")
    queue, skipped = [], 0
    for job in fair_order(jobs):
        if verified := verify_output(scoped_path(job["out"]), job["kind"]):
            skipped += 1
            emit(args, job, "skipped_verified", **verified)
        else:
            queue.append(job)
    if args.limit is not None:
        queue = queue[:args.limit]
    emit(args, None, "queue_ready", selected=len(jobs), skipped=skipped, pending=len(queue), concurrency=args.concurrency, dryRun=args.dry_run)
    if args.dry_run:
        for job in queue:
            emit(args, job, "planned")
        return 0
    if queue and not os.environ.get("OPENAI_API_KEY"):
        parser.error("OPENAI_API_KEY is not set in the environment")
    signal.signal(signal.SIGINT, stop_children)
    if hasattr(signal, "SIGTERM"):
        signal.signal(signal.SIGTERM, stop_children)
    # A second runner cannot accidentally multiply the provider concurrency.
    with job_lock(args.jobs.resolve().with_suffix(".runner.lock")) as acquired:
        if not acquired:
            emit(args, None, "runner_already_active", message="Existing runner holds the global queue lock")
            return 1
        return execute_queue(args, queue, skipped)


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (OSError, ValueError, KeyError, json.JSONDecodeError):
        print(json.dumps({"status": "configuration_error", "message": "Cannot read or validate generation metadata; inspect sanitized progress log"}), file=sys.stderr)
        raise SystemExit(2)
