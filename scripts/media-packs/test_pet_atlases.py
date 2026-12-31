"""Offline pet atlas checks; test drawings stay in temporary directories."""
import importlib.util
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from PIL import Image, ImageDraw

SPEC = importlib.util.spec_from_file_location("media_pack_pet_atlases", Path(__file__).with_name("pet_atlases.py"))
PETS = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(PETS)
BASE = PETS._load_script("normalize-pet-atlas.py")
INTERACTIONS = PETS._load_script("normalize-pet-interactions.py")
SKILL_DIR = Path.home() / ".codex/skills/.system/imagegen/scripts"


class PetAtlasSafeguards(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.root = Path(self.folder.name).resolve()
        self.out = self.root / "output/imagegen/media-packs"
        self.patch_root = patch.object(PETS, "ROOT", self.root)
        self.patch_root.start()

    def tearDown(self):
        self.patch_root.stop()
        self.folder.cleanup()

    def source(self, rows, *, duplicate=False):
        # Small disposable geometry tests transparency, seams and frame identity.
        image = Image.new("RGB", (384, rows * 96), (0, 255, 0))
        draw = ImageDraw.Draw(image)
        for index in range(rows * 4):
            x, y = index % 4 * 96, index // 4 * 96
            variant = 0 if duplicate else index
            draw.rectangle((x + 34, y + 20, x + 61, y + 78), fill=(70 + variant * 7, 30, 110 + variant * 4))
            draw.rectangle((x + 28, y + 35, x + 33, y + 43 + variant), fill=(150, 70, 80))
        folder = self.out / "character-maple-witch"
        folder.mkdir(parents=True, exist_ok=True)
        image.save(folder / ("pet-base.png" if rows == 2 else "pet-interactions.png"))

    def test_prepare_returns_eight_scoped_priority_jobs(self):
        characters = [(slug, slug, f"{slug}.png", f"original {slug} identity") for slug in PETS.PET_SLUGS]
        jobs = PETS.prepare_pet_jobs(self.out, characters + [("dusk-star", "old", "old.png", "old identity")])
        self.assertEqual(len(jobs), 8)
        self.assertEqual(sum(job["priority"] == 0 for job in jobs), 4)
        self.assertEqual(sum(job["priority"] == 1 for job in jobs), 4)
        self.assertTrue(all(job["kind"] == "image" and job["quality"] == "high" for job in jobs))
        self.assertEqual({job["size"] for job in jobs}, {"1536x768", "1536x1536"})
        self.assertTrue(all(not Path(job["out"]).is_absolute() for job in jobs))
        for job in jobs:
            prompt = (self.root / job["promptFile"]).read_text(encoding="utf-8")
            self.assertIn("#00FF00", prompt)
            self.assertIn("static", prompt)
            self.assertIn("original " + job["characterId"].removeprefix("character-") + " identity", prompt)
        self.assertFalse((self.root / "src/assets/pets").exists())

    def test_missing_real_source_does_not_create_runtime_assets(self):
        with self.assertRaisesRegex(FileNotFoundError, "Real generated source"):
            PETS.postprocess_pet_atlases(self.out, ["maple-witch"], image_skill_dir=SKILL_DIR)
        self.assertFalse((self.root / "src/assets/pets").exists())

    def test_translation_of_one_static_pose_is_rejected(self):
        path = self.root / "duplicate.png"
        atlas = Image.new("RGBA", (1536, 768))
        draw = ImageDraw.Draw(atlas)
        for index in range(8):
            x, y = index % 4 * 384 + index, index // 4 * 384
            draw.rectangle((x + 90, y + 70, x + 250, y + 300), fill=(100, 20, 120, 255))
        atlas.save(path)
        with self.assertRaisesRegex(ValueError, "duplicates a static pose"):
            PETS._validate_atlas(path, 2)

    def test_white_background_is_not_auto_keyed_out_of_white_costume(self):
        path = self.root / "wrong-background.png"
        Image.new("RGB", (384, 192), "white").save(path)
        with self.assertRaisesRegex(ValueError, "pure-green chroma"):
            PETS._validate_source(path, 2)

    def test_verified_violet_floor_removes_only_weak_corner_residue(self):
        source = Image.new("RGBA", (384, 192))
        draw = ImageDraw.Draw(source)
        for index in range(8):
            x, y = index % 4 * 96, index // 4 * 96
            draw.rectangle((x + 30, y + 20, x + 60, y + 78), fill=(110, 40, 130, 255))
        source.putpixel((0, 0), (54, 53, 43, 10))
        with self.assertRaisesRegex(ValueError, "touches a cell boundary"):
            BASE.normalize(source, alpha_floor=9, cell_size=384)
        override = PETS.MATTE_OVERRIDES[("violet-aria", "pet-base")]
        _, report = BASE.normalize(source, alpha_floor=override["alphaFloor"], cell_size=384)
        self.assertEqual(report["alphaFloor"], 10)
        self.assertEqual(report["sharedAlphaBounds"], (30, 20, 61, 79))

    def test_verified_maple_interaction_floor_is_minimal(self):
        source = Image.new("RGBA", (384, 384))
        draw = ImageDraw.Draw(source)
        for index in range(16):
            x, y = index % 4 * 96, index // 4 * 96
            draw.rectangle((x + 30, y + 20, x + 60, y + 78), fill=(110, 40, 130, 255))
        source.putpixel((0, 0), (46, 57, 58, 11))
        with self.assertRaisesRegex(ValueError, "outside canvas edge"):
            INTERACTIONS.normalize(source, alpha_floor=10, cell_size=384)
        override = PETS.MATTE_OVERRIDES[("maple-witch", "pet-interactions")]
        _, report = INTERACTIONS.normalize(source, alpha_floor=override["alphaFloor"], cell_size=384)
        self.assertEqual(report["alphaFloor"], 11)
        left, top, right, bottom = report["sharedAlphaBounds"]
        self.assertEqual((right - left, bottom - top), (31, 59))

    def _normalizer(self, filename):
        return BASE if filename == "normalize-pet-atlas.py" else INTERACTIONS

    @unittest.skipUnless((SKILL_DIR / "remove_chroma_key.py").is_file(), "bundled imagegen chroma extractor unavailable")
    def test_keys_normalizes_and_installs_two_validated_assets(self):
        self.source(2)
        self.source(4)
        with patch.object(PETS, "_load_script", side_effect=self._normalizer):
            report = PETS.postprocess_pet_atlases(self.out, ["maple-witch"], image_skill_dir=SKILL_DIR)
        self.assertEqual(len(report["assets"]), 2)
        self.assertEqual([row["validation"]["frames"] for row in report["assets"]], [8, 16])
        for row in report["assets"]:
            self.assertEqual(PETS._sha256(self.root / row["output"]), row["outputSha256"])
        self.assertTrue((self.out / "pet-atlases-manifest.json").is_file())

    @unittest.skipUnless((SKILL_DIR / "remove_chroma_key.py").is_file(), "bundled imagegen chroma extractor unavailable")
    def test_late_validation_failure_installs_no_assets(self):
        self.source(2)
        self.source(4, duplicate=True)
        with patch.object(PETS, "_load_script", side_effect=self._normalizer):
            with self.assertRaisesRegex(ValueError, "duplicates a static pose"):
                PETS.postprocess_pet_atlases(self.out, ["maple-witch"], image_skill_dir=SKILL_DIR)
        self.assertFalse((self.root / "src/assets/pets").exists())
        self.assertFalse((self.out / "pet-atlases-manifest.json").exists())

    @unittest.skipUnless((SKILL_DIR / "remove_chroma_key.py").is_file(), "bundled imagegen chroma extractor unavailable")
    def test_base_only_does_not_require_optional_interactions(self):
        self.source(2)
        with patch.object(PETS, "_load_script", side_effect=self._normalizer):
            report = PETS.postprocess_pet_atlases(self.out, ["maple-witch"], image_skill_dir=SKILL_DIR, base_only=True)
        self.assertEqual(len(report["assets"]), 1)
        self.assertEqual(report["assets"][0]["id"], "pet-base")


if __name__ == "__main__":
    unittest.main()
