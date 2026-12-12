"""Every listed plug-in has pictures: at least two, each with a file, alt text, a caption and a size, light in weight."""
import json
import pathlib
import unittest

import helpers  # noqa: F401
import listing as lst

ROOT = pathlib.Path(__file__).resolve().parent.parent
MAX_FILE = 120 * 1024          # one picture
MAX_TOTAL = 900 * 1024         # all of a plug-in's pictures (Library clean-up has 12 help pictures and is the largest)


class Pictures(unittest.TestCase):
    def setUp(self):
        self.shots = json.loads((ROOT / "data" / "shots.json").read_text())["plugins"]
        self.listed = sorted(p.stem for p in (ROOT / "listings").glob("*.json"))

    def test_every_listing_has_at_least_two_pictures(self):
        """The owner's own listings need two or more. A listing from a submission has none when it arrives (the approval workflow cannot add
        pictures) and shows drawings until some are added, so for it none is allowed, but never exactly one."""
        listings = lst.load_all(ROOT / "listings")
        for pid in self.listed:
            n = len(self.shots.get(pid, []))
            if listings[pid].get("own"):
                self.assertGreaterEqual(n, 2, f"{pid} has fewer than two pictures")
            else:
                self.assertNotEqual(n, 1, f"{pid} has one picture; add a second or remove it")

    def test_each_picture_has_a_file_alt_text_caption_and_size(self):
        for pid, rows in self.shots.items():
            for r in rows:
                where = f"{pid}/{r.get('file')}"
                self.assertTrue((ROOT / "assets" / "shots" / pid / r["file"]).is_file(), f"{where} is missing")
                self.assertGreaterEqual(len(r.get("alt", "")), 20, f"{where} needs alt text")
                self.assertTrue(r.get("caption"), f"{where} needs a caption")
                self.assertTrue(r.get("w") and r.get("h"), f"{where} needs its width and height")
                for bad in ("—", "See ", "Look "):
                    self.assertNotIn(bad, r["alt"] + r["caption"], f"{where}: {bad!r} in its words")

    def test_pictures_are_light(self):
        for pid, rows in self.shots.items():
            sizes = [(ROOT / "assets" / "shots" / pid / r["file"]).stat().st_size for r in rows if (ROOT / "assets" / "shots" / pid / r["file"]).is_file()]
            self.assertLessEqual(max(sizes or [0]), MAX_FILE, f"{pid} has a picture over {MAX_FILE // 1024} KB")
            self.assertLessEqual(sum(sizes), MAX_TOTAL, f"{pid} has over {MAX_TOTAL // 1024} KB of pictures")

    def test_no_picture_file_without_a_row(self):
        for d in sorted((ROOT / "assets" / "shots").iterdir()):
            rows = {r["file"] for r in self.shots.get(d.name, [])}
            for f in d.iterdir():
                self.assertIn(f.name, rows, f"assets/shots/{d.name}/{f.name} has no row in data/shots.json")


if __name__ == "__main__":
    unittest.main()
