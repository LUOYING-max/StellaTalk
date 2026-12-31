"""Check true grid drift, intact labels/poses, and no neighboring fragments."""
import unittest
import numpy as np
from PIL import Image, ImageDraw
from sticker_cut import cut_sticker_sheet, OUTPUT_SIZE, OUTPUT_PADDING


class AdaptiveStickerCutChecks(unittest.TestCase):
    def test_unequal_rows_and_columns_keep_their_own_caption_and_body(self):
        source = Image.new("RGB", (1000, 1400), "white")
        draw = ImageDraw.Draw(source)
        rows = [0, 190, 380, 570, 760, 950, 1140, 1400]
        colors = []
        for row in range(7):
            columns = [0, 180+row*3, 390+row*2, 605-row*2, 810-row, 1000]
            top, bottom = rows[row:row+2]
            # The last real sticker row ends early, leaving a large sheet footer.
            bottom = min(bottom, top+190)
            for col in range(5):
                left, right = columns[col:col+2]
                color = (40+row*25, 40+col*35, 30+(row*5+col)*5)
                colors.append(color)
                draw.rectangle((left+28, top+12, left+112, top+40), fill=(15, 15, 25))
                draw.ellipse((left+25, top+32, right-25, bottom-15), fill=color)
        cuts = cut_sticker_sheet(source)
        self.assertEqual(len(cuts), 35)
        for index, (image, info) in enumerate(cuts):
            self.assertEqual(image.size, (OUTPUT_SIZE, OUTPUT_SIZE))
            pixels = np.asarray(image)
            self.assertGreater(np.all(pixels == colors[index], axis=2).sum(), 100)
            # Captions and bodies remain in one item, and adjacent figures do not.
            self.assertGreater(np.all(pixels == (15, 15, 25), axis=2).sum(), 30)
            for neighbor in (index-1, index+1, index-5, index+5):
                if 0 <= neighbor < 35:
                    self.assertLess(np.all(pixels == colors[neighbor], axis=2).sum(), 2)
            margin = OUTPUT_PADDING - 3
            self.assertTrue(np.all(pixels[:margin] == 255))
            self.assertTrue(np.all(pixels[-margin:] == 255))
            self.assertTrue(np.all(pixels[:, :margin] == 255))
            self.assertTrue(np.all(pixels[:, -margin:] == 255))
            self.assertEqual(info["cropVersion"], 2)

    def test_no_gutter_is_rejected_instead_of_slicing_artwork(self):
        with self.assertRaisesRegex(ValueError, "No safe white gutter"):
            cut_sticker_sheet(Image.new("RGB", (1000, 1400), "#443366"))


if __name__ == "__main__":
    unittest.main()
