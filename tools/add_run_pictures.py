#!/usr/bin/env python3
"""Adds the pictures of a plug-in running (its card on the dashboard in light and dark, and its own page) to assets/shots/<id>/
and data/shots.json, from a folder of <id>/run-card-light.png, run-card-dark.png and run-page.png made on a test Starboard with
made-up data (the plug-ins repository's tools/help-screenshots.sh with the shots from tools/make_run_shots.py there).
    python3 tools/add_run_pictures.py <folder holding one folder for each plug-in id>
The pictures come first in a plug-in's gallery, then its help pictures, then the Catalogue row and the install panel. WebP, at most 1100 wide."""
import json
import pathlib
import sys

from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parent.parent
src = pathlib.Path(sys.argv[1])
data = json.loads((ROOT / "data" / "shots.json").read_text())
names = {p["id"]: p["name"] for p in json.loads((ROOT / "site" / "catalogue.json").read_text())["plugins"]}
CAPTION = {"run-card-light": "On the dashboard, light theme.", "run-card-dark": "On the dashboard, dark theme.", "run-page": "Its own page in Starboard."}
ALT = {
    "run-card-light": "The {card} card from {name} on the Starboard dashboard, in the light theme, with made-up figures. The card is outlined in red with an arrow pointing to it.",
    "run-card-dark": "The same {card} card from {name} in the dark theme, with made-up figures. The card is outlined in red with an arrow pointing to it.",
    "run-page": "{name}'s own page in Starboard, under Settings, then Plug-ins, with its heading outlined in red and an arrow pointing to it.",
}
n = 0
for folder in sorted(p for p in src.iterdir() if p.is_dir()):
    pid = folder.name
    if pid not in names:
        continue
    out = ROOT / "assets" / "shots" / pid
    out.mkdir(parents=True, exist_ok=True)
    rows = []
    card = (json.loads((ROOT / "data" / "snapshots" / f"{pid}.json").read_text())["manifest_data"].get("cards") or [{}])[0].get("title", "dashboard")
    for key in ("run-card-light", "run-card-dark", "run-page"):
        f = folder / f"{key}.png"
        if not f.exists():
            continue
        im = Image.open(f).convert("RGB")
        if im.width > 1100:
            im = im.resize((1100, round(im.height * 1100 / im.width)), Image.LANCZOS)
        im.save(out / f"{key}.webp", "WEBP", quality=76, method=6)
        rows.append({"file": f"{key}.webp", "alt": ALT[key].format(name=names[pid], card=card), "caption": CAPTION[key], "w": im.width, "h": im.height, "kind": "running"})
        n += 1
    rest = [x for x in data["plugins"].get(pid, []) if x.get("kind") != "running"]
    data["plugins"][pid] = rows + rest
(ROOT / "data" / "shots.json").write_text(json.dumps(data, indent=1, ensure_ascii=False) + "\n")
print(n, "running pictures")
