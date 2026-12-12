import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
for p in (ROOT / "tools" / "lib", ROOT / "tools", ROOT / "vendor"):
    if str(p) not in sys.path:
        sys.path.insert(0, str(p))


def listed_ids():
    """The ids of every listing in the repository, so no test hard-codes how many plug-ins are listed."""
    return sorted(p.stem for p in (ROOT / "listings").glob("*.json"))
