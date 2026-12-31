"""Prevent unreviewed refinements, edge clipping and metadata drift."""
from contextlib import redirect_stdout
from hashlib import sha256
from io import StringIO
import json
from pathlib import Path
import tempfile
import unittest

from PIL import Image, ImageDraw

from publish import publish
from sticker_repairs import normalize_single, single_source, read_requests
from watch import signature


def sample_art(color="#bb7799", *, clipped=False):
    image = Image.new("RGB", (1024, 1024), "white")
    draw = ImageDraw.Draw(image)
    draw.ellipse((0 if clipped else 180, 140, 840, 880), fill=color)
    return image


class SingleRefinementChecks(unittest.TestCase):
    def test_normalize_keeps_full_content_and_safe_square_padding(self):
        art, info = normalize_single(sample_art())
        self.assertEqual(art.size, (480, 480))
        self.assertEqual(info["sourceKind"], "reviewed-single")
        for x, y in ((0, 0), (24, 24), (479, 479)):
            self.assertEqual(art.getpixel((x, y)), (255, 255, 255))

    def test_source_edge_and_blank_and_small_sources_are_rejected(self):
        for image in (sample_art(clipped=True), Image.new("RGB", (1024, 1024), "white"), sample_art().resize((480, 480))):
            with self.assertRaises(ValueError):
                normalize_single(image)

    def test_revision_path_and_request_validation(self):
        self.assertEqual(single_source(Path("source"), "character-test:hello", {"revision": 2}),
                         Path("source/character-test/stickers-single/hello-r2.png"))
        with tempfile.TemporaryDirectory() as folder:
            source = Path(folder)
            for data in ({"../escape:hello": {"revision": 1, "reason": "bad"}},
                         {"character-test:hello": {"revision": 0, "reason": "bad"}}):
                (source/"sticker-repairs.json").write_text(json.dumps(data), encoding="utf-8")
                with self.assertRaises(ValueError):
                    read_requests(source)

    def test_only_exact_reviewed_single_pixels_are_published_with_stable_metadata(self):
        with tempfile.TemporaryDirectory() as folder:
            source, destination = Path(folder)/"source", Path(folder)/"public"
            role, reaction, key = "character-test", "hello", "character-test:hello"
            source.mkdir()
            item = {"id": "sticker-hello", "kind": "sticker", "name": "Hello", "tags": ["greeting"], "category": "Greeting",
                    "url": f"/media-packs/{role}/stickers/{reaction}.webp"}
            plan = {"packs": [{"id": role, "items": [item]}]}
            (source/"planned-manifest.json").write_text(json.dumps(plan), encoding="utf-8")
            request = {"revision": 1, "reason": "Refine malformed hand"}
            (source/"sticker-repairs.json").write_text(json.dumps({key: request}), encoding="utf-8")
            original = single_source(source, key, request)
            original.parent.mkdir(parents=True)
            sample_art().save(original)
            with redirect_stdout(StringIO()):
                pending = publish(source, destination, set(), False)
                accepted = publish(source, destination, set(), False, {key})
                repeated = publish(source, destination, set(), False)
            self.assertEqual(pending["total"], 0)
            self.assertEqual(pending["stickerRefinements"]["pending"], [key])
            self.assertEqual(accepted["total"], 1)
            self.assertEqual(accepted["stickerRefinements"]["approved"], 1)
            self.assertEqual(repeated["assets"], accepted["assets"])
            asset = accepted["assets"][0]
            self.assertEqual(asset["sourceKind"], "reviewed-single")
            self.assertEqual(asset["repairRevision"], 1)
            self.assertIn("?v=", asset["url"])
            manifest = json.loads((destination/"manifest.json").read_text(encoding="utf-8"))
            published = manifest["packs"][0]["items"][0]
            self.assertEqual({**published, "url": published["url"].split("?")[0]}, item)
            first_signature = signature(source)
            sample_art("#7799aa").save(original)
            self.assertNotEqual(signature(source), first_signature)
            with redirect_stdout(StringIO()):
                changed = publish(source, destination, set(), False)
            self.assertEqual(changed["total"], 0)
            self.assertEqual(changed["stickerRefinements"]["approved"], 0)
            self.assertNotEqual(sha256(original.read_bytes()).hexdigest(), asset["sourceSha256"])
            # Restore reviewed r1, then request r2: the old good art stays live
            # until the new exact source has also been visually reviewed.
            sample_art().save(original)
            (source/"sticker-repairs.json").write_text(json.dumps({key: {**request, "revision": 2}}), encoding="utf-8")
            with redirect_stdout(StringIO()):
                retry_pending = publish(source, destination, set(), False)
            self.assertEqual(retry_pending["total"], 1)
            self.assertEqual(retry_pending["assets"][0]["sha256"], asset["sha256"])
            self.assertEqual(retry_pending["stickerRefinements"]["retainedPrevious"], 1)
            self.assertEqual(retry_pending["stickerRefinements"]["pending"], [key])

    def test_unknown_single_cannot_be_approved(self):
        with tempfile.TemporaryDirectory() as folder:
            source = Path(folder)
            (source/"planned-manifest.json").write_text('{"packs":[]}', encoding="utf-8")
            with self.assertRaises(ValueError):
                publish(source, source/"public", set(), False, {"character-test:hello"})


if __name__ == "__main__":
    unittest.main()
