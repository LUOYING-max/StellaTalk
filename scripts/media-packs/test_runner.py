"""Offline safeguards for the resumable runner. No API requests are made."""
from contextlib import redirect_stdout
import importlib.util
from io import StringIO
import json
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from PIL import Image

SPEC = importlib.util.spec_from_file_location("media_pack_runner", Path(__file__).with_name("run.py"))
RUNNER = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(RUNNER)


class RunnerSafeguards(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.root = Path(self.folder.name).resolve()
        self.original_root = RUNNER.ROOT
        RUNNER.ROOT = self.root
        RUNNER.STOP.clear()
        RUNNER.RATE_PAUSED.clear()
        RUNNER.AUTH_FAILED.clear()
        RUNNER.update_rate_streak(False)
        self.args = SimpleNamespace(log=self.root / "events.jsonl", attempts=3, backoff=0, backoff_max=0)
        self.job = {"characterId": "character-test", "id": "test-scene", "kind": "image", "out": "images/scene.png"}

    def tearDown(self):
        RUNNER.ROOT = self.original_root
        RUNNER.STOP.clear()
        self.folder.cleanup()

    def write_image(self, path, size=(900, 600)):
        path.parent.mkdir(parents=True, exist_ok=True)
        Image.new("RGB", size, "#446688").save(path)

    def test_skips_only_valid_png_and_preserves_hash(self):
        target = self.root / self.job["out"]
        self.write_image(target)
        self.assertIsNotNone(RUNNER.verify_output(target, "image"))
        with patch.object(RUNNER, "invoke_cli") as invoke, redirect_stdout(StringIO()):
            result = RUNNER.run_job(self.args, self.job)
        self.assertEqual(result, "skipped")
        invoke.assert_not_called()
        target.write_bytes(b"corrupt")
        self.assertIsNone(RUNNER.verify_output(target, "image"))

    def test_three_consecutive_rate_errors_pause_queue_and_hide_provider_text(self):
        raw = "Concurrency limit exceeded for user, please retry later; secret sk-never-write-this-key"
        with patch.object(RUNNER, "invoke_cli", return_value=(1, raw)) as invoke, redirect_stdout(StringIO()):
            result = RUNNER.run_job(self.args, self.job)
            next_result = RUNNER.run_job(self.args, dict(self.job, id="next-scene", out="images/next.png"))
        self.assertEqual(invoke.call_count, 3)
        self.assertEqual((result, next_result), ("failed", "cancelled"))
        self.assertTrue(RUNNER.STOP.is_set())
        self.assertTrue(RUNNER.RATE_PAUSED.is_set())
        log = self.args.log.read_text(encoding="utf8")
        self.assertNotIn("sk-never-write-this-key", log)
        events = [json.loads(line) for line in log.splitlines()]
        self.assertEqual(sum(e["status"] == "queue_paused_rate_limit" for e in events), 1)

    def test_recovers_staging_before_paid_retry(self):
        target = self.root / self.job["out"]
        staging = target.with_name(".scene.pending-old.png")
        self.write_image(staging)
        with patch.object(RUNNER, "invoke_cli") as invoke, redirect_stdout(StringIO()):
            result = RUNNER.run_job(self.args, self.job)
        self.assertEqual(result, "recovered")
        self.assertTrue(target.is_file())
        self.assertFalse(staging.exists())
        invoke.assert_not_called()

    def test_os_lock_prevents_second_runner(self):
        lock = self.root / "queue.lock"
        with RUNNER.job_lock(lock) as first:
            self.assertTrue(first)
            with RUNNER.job_lock(lock) as second:
                self.assertFalse(second)
        with RUNNER.job_lock(lock) as released:
            self.assertTrue(released)

    def test_fair_order_rotates_roles_and_media_types(self):
        jobs = [{"characterId": role, "kind": kind, "id": str(index)} for role in ("b", "a")
                for kind in ("image", "sticker-sheet") for index in range(2)]
        ordered = RUNNER.fair_order(jobs)
        self.assertEqual([(j["characterId"], j["kind"]) for j in ordered[:4]],
                         [("a", "image"), ("b", "image"), ("a", "sticker-sheet"), ("b", "sticker-sheet")])
        self.assertEqual(len(ordered), len(jobs))

    def test_rejects_path_escape_and_landscape_sticker_sheet(self):
        with self.assertRaises(ValueError):
            RUNNER.scoped_path("../outside.png")
        landscape = self.root / "landscape.png"
        self.write_image(landscape, (1536, 1024))
        self.assertIsNone(RUNNER.verify_output(landscape, "sticker-sheet"))

    def test_new_pet_priority_precedes_ordinary_media(self):
        ordinary = {"characterId": "character-a", "kind": "image", "id": "scene"}
        pet = {"characterId": "character-z", "kind": "image", "id": "pet-base", "priority": 0}
        self.assertEqual(RUNNER.fair_order([ordinary, pet]), [pet, ordinary])

    def test_serial_queue_reloads_new_priority_jobs_between_completed_calls(self):
        jobs_file = self.root / "jobs.json"
        jobs_file.write_text("[]", encoding="utf-8")
        args = SimpleNamespace(log=self.args.log, concurrency=1, jobs=jobs_file,
                               pause_file=self.root / "PAUSE", limit=None)
        second = dict(self.job, id="second", out="images/second.png")
        new = dict(self.job, id="new-pet", out="images/new.png", priority=0)
        calls = []
        def finish(_args, job):
            calls.append(job["id"])
            if len(calls) == 1:
                jobs_file.write_text("[{}]", encoding="utf-8")
                import os
                os.utime(jobs_file, ns=(1, jobs_file.stat().st_mtime_ns + 1000000))
            return "completed"
        with patch.object(RUNNER, "run_job", side_effect=finish), patch.object(
                RUNNER, "selected_jobs", return_value=[self.job, second, new]), redirect_stdout(StringIO()):
            result = RUNNER.execute_queue(args, [self.job, second], 0)
        self.assertEqual(result, 0)
        self.assertEqual(calls, ["test-scene", "new-pet", "second"])

    def test_pause_file_prevents_next_paid_request(self):
        jobs_file = self.root / "jobs.json"
        jobs_file.write_text("[]", encoding="utf-8")
        pause = self.root / "PAUSE"
        pause.touch()
        args = SimpleNamespace(log=self.args.log, concurrency=1, jobs=jobs_file,
                               pause_file=pause, limit=None)
        with patch.object(RUNNER, "run_job") as run_job, redirect_stdout(StringIO()):
            result = RUNNER.execute_queue(args, [self.job], 0)
        run_job.assert_not_called()
        self.assertEqual(result, 1)


if __name__ == "__main__":
    unittest.main()
