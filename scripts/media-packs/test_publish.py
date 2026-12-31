"""Validate individual sticker files, review provenance and required coverage offline."""
from contextlib import redirect_stdout
from io import StringIO
import json
from pathlib import Path
import tempfile
import unittest

from PIL import Image, ImageDraw

from prepare import CHARACTERS, REACTIONS, SCENE_GROUPS
from publish import publish


class PublicationChecks(unittest.TestCase):
    def test_supplied_group_scenes_keep_participants_and_provenance(self):
        with tempfile.TemporaryDirectory() as folder:
            source, destination = Path(folder) / "source", Path(folder) / "public"
            (source / "groups/images").mkdir(parents=True)
            Image.new("RGB", (900, 600), "#99aaee").save(source / "groups/images/gaming.png")
            group = {"id": "gaming", "kind": "image", "name": "一起开黑", "category": "伙伴聚会",
                     "tags": ["大家", "游戏"], "participantIds": ["character-a", "character-b"],
                     "url": "/media-packs/groups/images/gaming.webp"}
            (source / "planned-manifest.json").write_text(json.dumps({"version": 1, "packs": [], "groups": [group]}), encoding="utf-8")
            with redirect_stdout(StringIO()):
                result = publish(source, destination, set(), False)
                repeated = publish(source, destination, set(), False)
            self.assertFalse(result["complete"])
            self.assertEqual(result["groupImages"], 1)
            self.assertEqual(result["assets"][0]["provenance"], "user-supplied")
            self.assertEqual(repeated["assets"], result["assets"])
            manifest = json.loads((destination / "manifest.json").read_text(encoding="utf-8"))
            self.assertEqual(manifest["groups"], [group])
            self.assertTrue((destination / "groups/images/gaming.webp").is_file())

    def test_every_character_has_seventy_scenes_and_seventy_distinct_reactions(self):
        self.assertEqual(len(CHARACTERS), 14)
        scenes = [s for _, group in SCENE_GROUPS for s in group]
        self.assertEqual(len(scenes), 70)
        self.assertEqual(len({s[0] for s in scenes}), 70)
        self.assertEqual(len(REACTIONS), 70)
        self.assertEqual(len({r[0] for r in REACTIONS}), 70)
        scene_tags = {tag for _, _, _, tags in scenes for tag in tags}
        sticker_tags = {tag for _, _, _, tags, _ in REACTIONS for tag in tags}
        for required in ("吃饭", "睡觉", "摸鱼", "游戏", "运动", "放松", "想念", "伤心", "难过", "孤单", "热情", "开心"):
            self.assertIn(required, scene_tags)
            self.assertIn(required, sticker_tags)
        self.assertIn("风景", scene_tags)

    def test_reviewed_sheet_publishes_thirty_five_individual_tagged_files_and_review_expires_on_change(self):
        with tempfile.TemporaryDirectory() as folder:
            source, destination = Path(folder) / "source", Path(folder) / "published"
            role = "character-test"
            (source / role).mkdir(parents=True)
            sheet = Image.new("RGB", (1000, 1400), "white")
            draw = ImageDraw.Draw(sheet)
            for index in range(35):
                row, col = divmod(index, 5)
                draw.rectangle((col*200+25, row*200+25, (col+1)*200-26, (row+1)*200-26), fill=(index*67%200, index*43%200, index*97%200))
            sheet_file = source / role / "stickers-sheet-1.png"
            sheet.save(sheet_file)
            items = [{"id": "sticker-"+slug, "kind": "sticker", "name": name, "category": category,
                      "tags": tags, "url": "/media-packs/"+role+"/stickers/"+slug+".webp"}
                     for slug, name, category, tags, _ in REACTIONS[:35]]
            (source / "planned-manifest.json").write_text(json.dumps({"version": 1, "packs": [{"id": role, "name": "test", "items": items}]}), encoding="utf-8")
            with redirect_stdout(StringIO()):
                empty = publish(source, destination, set(), False)
                first = publish(source, destination, {role+":1"}, False)
                resumed = publish(source, destination, set(), False)
            self.assertEqual(empty["total"], 0)
            self.assertEqual(first["total"], 35)
            self.assertEqual(resumed["total"], 35)
            files = list((destination / role / "stickers").glob("*.webp"))
            self.assertEqual(len(files), 35)
            self.assertEqual(len({a["sha256"] for a in first["assets"]}), 35)
            for file in files:
                with Image.open(file) as image:
                    self.assertEqual(image.size, (480, 480))
            manifest = json.loads((destination / "manifest.json").read_text(encoding="utf-8"))
            self.assertEqual([{**item, "url": item["url"].split("?")[0]} for item in manifest["packs"][0]["items"]], items)
            self.assertTrue(all("?v=" in item["url"] for item in manifest["packs"][0]["items"]))
            self.assertTrue(all(item["cropVersion"] == 2 for item in first["assets"]))
            draw.rectangle((30, 30, 40, 40), fill="white")
            sheet.save(sheet_file)
            with redirect_stdout(StringIO()):
                changed = publish(source, destination, set(), False)
                with self.assertRaises(SystemExit):
                    publish(source, destination, set(), True)
            self.assertEqual(changed["total"], 0)


if __name__ == "__main__":
    unittest.main()
