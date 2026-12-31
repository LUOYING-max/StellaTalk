"""Ensure the small premium campaign cannot resume old grids or exceed its scope."""
from contextlib import redirect_stdout
from hashlib import sha256
from io import StringIO
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from PIL import Image, ImageDraw

import prepare
import run
import sticker_repairs
from publish import publish
from regenerate_stickers import CAMPAIGN, CURATED_REACTIONS, CURATED_SCENES, CURATED_TAGS, regenerate_all
from single_sticker_prompt import HAND_PLANS


class CuratedCampaignChecks(unittest.TestCase):
    def test_ten_distinct_scenes_cover_user_requested_situations(self):
        self.assertEqual(len(set(CURATED_SCENES)), 10)
        self.assertEqual(len(set(CURATED_REACTIONS)), 10)
        scenes = {row[0]: row for _, rows in prepare.SCENE_GROUPS for row in rows}
        reactions = {row[0]: row for row in prepare.REACTIONS}
        self.assertFalse(set(CURATED_SCENES) - scenes.keys())
        self.assertFalse(set(CURATED_REACTIONS) - reactions.keys())
        tags = {tag for key in CURATED_SCENES for tag in scenes[key][3] + CURATED_TAGS.get(key, [])}
        for required in ("吃饭", "睡觉", "摸鱼", "游戏", "运动", "放松", "风景", "想念", "伤心", "难过", "孤单", "热情", "开心"):
            self.assertIn(required, tags)
        self.assertFalse(set(CURATED_REACTIONS) - HAND_PLANS.keys())

    def test_preparation_is_idempotent_and_never_reuses_old_sticker_cells(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder).resolve()
            source = root / "output/imagegen/media-packs"
            source.mkdir(parents=True)
            (source / "references").mkdir()
            Image.new("RGB", (100, 100), "white").save(source / "references/sticker-style.png")
            packs, jobs = [], []
            for slug, name, *_ in prepare.CHARACTERS:
                role = "character-" + slug
                role_folder = source / role
                role_folder.mkdir()
                Image.new("RGB", (100, 200), "white").save(role_folder / "identity-reference.png")
                prompt = role_folder / "scene.txt"
                prompt.write_text("A scene", encoding="utf-8")
                items = []
                for scene in (*CURATED_SCENES, "train-night"):
                    items.append({"id": "image-" + scene, "kind": "image", "tags": ["scene"], "url": f"/media-packs/{role}/images/{scene}.webp"})
                    jobs.append({"characterId": role, "id": scene, "kind": "image", "out": str((role_folder / "images" / (scene + ".png")).relative_to(root)),
                                 "promptFile": str(prompt.relative_to(root)), "images": [str((role_folder / "identity-reference.png").relative_to(root))], "size": "1536x1024", "quality": "medium"})
                for reaction in (*CURATED_REACTIONS, "bye"):
                    items.append({"id": "sticker-" + reaction, "kind": "sticker", "tags": ["reaction"], "url": f"/media-packs/{role}/stickers/{reaction}.webp"})
                packs.append({"id": role, "name": name, "items": items})
            (source / "planned-manifest.json").write_text(json.dumps({"version": 1, "packs": packs}), encoding="utf-8")
            (source / "jobs.json").write_text(json.dumps(jobs), encoding="utf-8")
            prior = {"character-dusk-star:hello": {"revision": 2, "reason": "Old cell repair"},
                     "character-dusk-star:bye": {"revision": 4, "reason": "Inactive old repair"}}
            (source / "sticker-repairs.json").write_text(json.dumps(prior), encoding="utf-8")
            with patch.object(sticker_repairs, "ROOT", root), patch.object(run, "ROOT", root):
                first = regenerate_all(source)
                requests = sticker_repairs.read_requests(source)
                jobs_first = run.read_jobs(source / "jobs.json")
                second = regenerate_all(source)
                self.assertEqual(requests, sticker_repairs.read_requests(source))
                jobs_second = run.read_jobs(source / "jobs.json")
            self.assertEqual(first["newRequests"], 140)
            self.assertEqual(second["newRequests"], 0)
            self.assertEqual(requests["character-dusk-star:hello"]["revision"], 3)
            self.assertNotIn("character-dusk-star:bye", requests)
            self.assertEqual(jobs_first, jobs_second)
            singles = [job for job in jobs_first if job.get("mediaKind") == "sticker-single"]
            scenes = [job for job in jobs_first if job.get("scheduleLane") == "scene"]
            self.assertEqual(len(singles), 140)
            self.assertEqual(len(scenes), 140)
            self.assertTrue(all(job["size"] == "1536x1536" and job["quality"] == "high" for job in singles))
            self.assertTrue(all(job["size"] == "2048x1360" and job["quality"] == "high" for job in scenes))
            self.assertTrue(all(job["kind"] != "sticker-sheet" for job in jobs_first))
            self.assertTrue(all(Path(job["images"][1]).as_posix().endswith("references/sticker-style.png") for job in singles))
            self.assertFalse(any("sticker-repair-references" in str(job["images"]) for job in singles))
            ordered = run.fair_order(jobs_first)
            self.assertEqual(ordered[0]["id"], "sticker-single-hello-r3")
            self.assertIn("scene", {job["scheduleLane"] for job in ordered[:30]})
            self.assertIn("sticker-single", {job["scheduleLane"] for job in ordered[:30]})
            plan = json.loads((source / "planned-manifest.json").read_text(encoding="utf-8"))
            self.assertEqual(plan["targetCounts"], {"image": 10, "sticker": 10})
            self.assertTrue(all(len(pack["items"]) == 20 for pack in plan["packs"]))
            self.assertTrue(all(request["campaign"] == CAMPAIGN for request in requests.values()))

    def test_single_only_publication_rejects_old_approvals_and_uses_declared_targets(self):
        with tempfile.TemporaryDirectory() as folder:
            source, destination = Path(folder) / "source", Path(folder) / "public"
            role, key = "character-test", "character-test:hello"
            art_folder = source / role
            (art_folder / "images").mkdir(parents=True)
            (art_folder / "stickers-single").mkdir()
            Image.new("RGB", (900, 600), "#88bbcc").save(art_folder / "images/scene.png")
            items = [{"id": "image-scene", "kind": "image", "name": "scene", "category": "daily", "tags": ["daily"], "url": f"/media-packs/{role}/images/scene.webp"},
                     {"id": "sticker-hello", "kind": "sticker", "name": "hello", "category": "greeting", "tags": ["hello"], "url": f"/media-packs/{role}/stickers/hello.webp"}]
            plan = {"version": 1, "stickerMode": "single", "campaign": CAMPAIGN, "targetCounts": {"image": 1, "sticker": 1}, "packs": [{"id": role, "items": items}]}
            (source / "planned-manifest.json").write_text(json.dumps(plan), encoding="utf-8")
            (source / "sticker-repairs.json").write_text(json.dumps({key: {"revision": 2, "mode": "regenerate", "campaign": CAMPAIGN, "reason": "New independent source"}}), encoding="utf-8")
            old = art_folder / "stickers-single/hello-r1.png"
            Image.new("RGB", (1024, 1024), "white").save(old)
            (source / "reviewed-singles.json").write_text(json.dumps({key: sha256(old.read_bytes()).hexdigest()}), encoding="utf-8")
            with redirect_stdout(StringIO()):
                unreviewed = publish(source, destination, set(), False)
                self.assertEqual(unreviewed["total"], 0)
                self.assertEqual(unreviewed["sceneReviews"]["pending"], [role + ":scene"])
                pending = publish(source, destination, set(), False, set(), {role + ":scene"})
                self.assertEqual(pending["stickerRefinements"]["retainedPrevious"], 0)
                self.assertEqual(pending["total"], 1)
                self.assertFalse(pending["complete"])
                with self.assertRaisesRegex(ValueError, "single stickers only"):
                    publish(source, destination, {role + ":1"}, False)
                image = Image.new("RGB", (1536, 1536), "white")
                ImageDraw.Draw(image).ellipse((300, 300, 1200, 1200), fill="#bb8899")
                image.save(art_folder / "stickers-single/hello-r2.png")
                accepted = publish(source, destination, set(), True, {key})
            self.assertTrue(accepted["complete"])
            asset = next(item for item in accepted["assets"] if item["id"] == "sticker-hello")
            self.assertEqual(asset["generationMode"], "independent-single")
            self.assertEqual(asset["generationCampaign"], CAMPAIGN)


if __name__ == "__main__":
    unittest.main()
