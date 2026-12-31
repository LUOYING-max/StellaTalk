"""Verify visual review evidence against real published sticker bytes offline."""
from hashlib import sha256
import json
from pathlib import Path
import tempfile
import unittest

from PIL import Image

from hand_audit import combine


class HandAuditChecks(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        root = Path(self.temporary.name)
        self.source, self.destination = root / "source", root / "public"
        self.source.mkdir()
        self.role = "character-test"
        self.folder = self.destination / self.role / "stickers"
        self.folder.mkdir(parents=True)
        self.report = root / "visual-review.json"
        self.planned, self.assets, self.rows = [], [], []
        for index, reaction in enumerate(("hello", "thanks")):
            file = self.folder / f"{reaction}.webp"
            Image.new("RGB", (480, 480), (40 + index * 60, 80, 140)).save(file)
            data = file.read_bytes()
            digest = sha256(data).hexdigest()
            url = f"/media-packs/{self.role}/stickers/{reaction}.webp"
            self.planned.append({"id": "sticker-" + reaction, "kind": "sticker",
                                 "name": reaction, "category": "greeting", "url": url})
            self.assets.append({"characterId": self.role, "id": "sticker-" + reaction,
                                "url": url + "?v=" + digest[:12], "sha256": digest,
                                "sourceSha256": "a" * 64, "size": [480, 480], "bytes": len(data)})
            self.rows.append({"characterId": self.role, "reactionId": reaction,
                              "status": "pass", "reason": "Two naturally connected waving hands.",
                              "sha256": digest})
        self.approved = {}
        self.save()

    def save(self):
        files = {
            self.source / "planned-manifest.json": {"packs": [{"id": self.role, "items": self.planned}]},
            self.source / "publication-report.json": {"assets": self.assets},
            self.source / "reviewed-singles.json": self.approved,
            self.report: self.rows,
        }
        for file, data in files.items():
            file.write_text(json.dumps(data), encoding="utf-8")

    def result(self):
        self.save()
        return combine([self.report], self.source, self.destination)

    def replace_first(self, size=(480, 480)):
        file = self.folder / "hello.webp"
        Image.new("RGB", size, "#eeaa88").save(file)
        data = file.read_bytes()
        digest = sha256(data).hexdigest()
        self.assets[0].update(sha256=digest, bytes=len(data), size=list(size),
                              url=self.planned[0]["url"] + "?v=" + digest[:12],
                              sourceKind="reviewed-single", sourceSha256="b" * 64)

    def test_complete_record_verifies_actual_files_and_preserves_evidence(self):
        result = self.result()
        self.assertTrue(result["complete"])
        self.assertEqual(result["reviewed"], 2)
        self.assertEqual(result["roles"], {self.role: 2})
        self.assertEqual(result["counts"], {"pass": 2})
        self.assertEqual(result["items"][0]["reviewedSha256"], self.rows[0]["sha256"])
        self.assertEqual(result["items"][0]["finalSha256"], self.assets[0]["sha256"])

    def test_missing_visual_record_fails(self):
        self.rows.pop()
        with self.assertRaisesRegex(ValueError, "missing 1 stickers"):
            self.result()

    def test_duplicate_visual_record_fails(self):
        self.rows.append(dict(self.rows[0]))
        with self.assertRaisesRegex(ValueError, "duplicate visual audit record"):
            self.result()

    def test_missing_published_file_fails(self):
        (self.folder / "hello.webp").unlink()
        with self.assertRaisesRegex(ValueError, "file is missing"):
            self.result()

    def test_tampered_runtime_bytes_fail_even_with_unchanged_report(self):
        Image.new("RGB", (480, 480), "red").save(self.folder / "hello.webp")
        with self.assertRaisesRegex(ValueError, "bytes differ from publication report"):
            self.result()

    def test_replacement_requires_matching_source_approval(self):
        self.replace_first()
        self.approved[self.role + ":hello"] = "c" * 64
        with self.assertRaisesRegex(ValueError, "replacement is not approved"):
            self.result()

    def test_approved_replacement_resolves_only_its_exact_reaction(self):
        self.rows[0]["status"] = "repair"
        self.replace_first()
        self.approved[self.role + ":hello"] = "b" * 64
        result = self.result()
        self.assertTrue(result["complete"])
        self.assertEqual(result["originalHandDefects"], 1)
        self.assertEqual(result["counts"], {"refined": 1, "pass": 1})
        self.assertEqual(result["items"][0]["reviewedSha256"], self.rows[0]["sha256"])
        self.assertNotEqual(result["items"][0]["finalSha256"], self.rows[0]["sha256"])

    def test_wrong_cache_version_fails(self):
        self.assets[0]["url"] = self.planned[0]["url"] + "?v=000000000000"
        with self.assertRaisesRegex(ValueError, "cache version differs"):
            self.result()

    def test_traversal_fails_even_if_planned_url_matches(self):
        path = "/media-packs/../outside.webp"
        self.planned[0]["url"] = path
        self.assets[0]["url"] = path + "?v=" + self.assets[0]["sha256"][:12]
        with self.assertRaisesRegex(ValueError, "Unsafe or mismatched"):
            self.result()

    def test_wrong_runtime_dimensions_fail_even_if_hash_and_report_match(self):
        self.replace_first(size=(320, 320))
        self.approved[self.role + ":hello"] = "b" * 64
        with self.assertRaisesRegex(ValueError, "480x480 WebP"):
            self.result()

    def test_duplicate_published_asset_fails(self):
        self.assets.append(dict(self.assets[0]))
        with self.assertRaisesRegex(ValueError, "duplicate published sticker"):
            self.result()


if __name__ == "__main__":
    unittest.main()
