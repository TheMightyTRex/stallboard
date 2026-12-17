"""The media types registry (DASH-836, 16 December 2026): one definition of Films, TV, Music, Radio, Books and Audiobooks
that the server, the pages and the API share, and the space for a plug-in to add another (plug-in API 1.28).

The core types are in media-types.json beside this file and cannot be changed or replaced by a plug-in. web/js/media-types.js
holds a copy the pages read at once, so a page draws before anything is asked; tests/test_media_types.py fails when the two
differ (run tools/media_types_sync.py to write the copy). A plug-in adds types with `media_types` in its manifest; they are
read from the manifests of plug-ins that are turned on and kept for 30 seconds, so a page or an API call costs no disk reads."""
import json
import os
import re

CAPABILITIES = ("library", "discover", "search", "add", "wanted", "upcoming", "downloads", "site_search")
ID = re.compile(r"^[a-z][a-z0-9-]{2,23}$")
WORDS = re.compile(r"^[^<>`\r\n]{1,30}$")
MAX_PER_PLUGIN = 4
RESERVED = {"all", "other", "none", "everything", "film", "movie", "movies", "series", "show", "shows", "episode", "episodes", "artist", "album",
            "music-artist", "book", "ebook", "ebooks", "audiobook", "podcast", "tvshows", "radioshow", "radio-show"}
GENERIC_ICON = "puzzle"  # what a type with no usable icon is drawn with

_HERE = os.path.dirname(os.path.abspath(__file__))
_core = None


def core():
    """The six core types, in the order Starboard lists them: [{id, label, plural, area, icon, capabilities, ...}]."""
    global _core
    if _core is None:
        with open(os.path.join(_HERE, "media-types.json"), encoding="utf-8") as f:
            _core = json.load(f)["core"]
    return _core


def core_ids():
    return tuple(t["id"] for t in core())


def labels():
    """{id: area word} such as {"tv": "TV"}, for the Library tabs and messages."""
    return {t["id"]: t["area"] for t in core()}


def problems(types, icons=None):
    """What is wrong with a manifest's media_types, as plain sentences; an empty list when it is fine. `icons` is the set of
    icon names Starboard has (None skips that check, for tests)."""
    if not isinstance(types, list) or not 1 <= len(types) <= MAX_PER_PLUGIN:
        return [f"media_types must list one to {MAX_PER_PLUGIN} media types"]
    out, seen = [], set()
    for n, t in enumerate(types, 1):
        at = f"media_types, item {n}"
        if not isinstance(t, dict):
            out.append(f"{at}: must be an object with id, label, plural, icon and capabilities")
            continue
        extra = set(t) - {"id", "label", "plural", "icon", "capabilities"}
        if extra:
            out.append(f"{at}: unknown field {sorted(extra)[0]}")
        i = t.get("id")
        if isinstance(i, str) and (i in core_ids() or i in RESERVED):
            out.append(f"{at}: {i} is one of Starboard's own media types and cannot be used")
        elif not (isinstance(i, str) and ID.match(i)):
            out.append(f"{at}: id must be 3 to 24 lower case letters, numbers or hyphens, starting with a letter")
        elif i in seen:
            out.append(f"{at}: {i} is listed twice")
        else:
            seen.add(i)
        for key in ("label", "plural"):
            if not (isinstance(t.get(key), str) and WORDS.match(t[key].strip())):
                out.append(f"{at}: {key} must be words of up to 30 characters")
        if "icon" in t and not (isinstance(t["icon"], str) and (icons is None or t["icon"] in icons)):
            out.append(f"{at}: icon must be the name of one icon in Starboard's set, such as film or book-open")
        caps = t.get("capabilities", [])
        if not (isinstance(caps, list) and len(set(map(str, caps))) == len(caps) and all(c in CAPABILITIES for c in caps)):
            out.append(f"{at}: capabilities must list none, some or all of {', '.join(CAPABILITIES)}, each once")
    return out


def clean(plugin, t, icons):
    """One manifest type as the registry holds it. Anything unusable is replaced, never raised: the registry must not break."""
    icon = t.get("icon")
    return {"id": t["id"], "label": str(t["label"]).strip(), "plural": str(t["plural"]).strip(), "area": str(t["plural"]).strip(),
            "icon": icon if isinstance(icon, str) and icon in icons else GENERIC_ICON,
            "capabilities": [c for c in t.get("capabilities") or [] if c in CAPABILITIES], "core": False, "plugin": plugin}


_kept = {"at": 0.0, "key": None, "value": None}


def plugin_types(data_dir, now=None):
    """The types plug-ins that are turned on add: [{id, label, plural, area, icon, capabilities, core: False, plugin}].
    Core ids and ids an earlier plug-in (in id order) already added are skipped, so one cannot override another."""
    import time
    from . import plugins, plugins_admin
    now = time.time() if now is None else now
    if _kept["key"] == data_dir and now - _kept["at"] < 30:
        return _kept["value"]
    icons = plugins.icon_names()
    out, taken = [], set(core_ids())
    for p in plugins_admin.basics(data_dir):
        if p["state"] != "enabled":
            continue
        m = plugins_admin._read_kept(os.path.join(plugins_admin.folder(data_dir, p["id"]), "manifest.json"), {}) or {}
        types = m.get("media_types")
        if not isinstance(types, list):
            continue
        for t in types[:MAX_PER_PLUGIN]:
            if isinstance(t, dict) and not problems([t], icons) and t["id"] not in taken:
                taken.add(t["id"])
                out.append(clean(p["id"], t, icons))
    _kept.update(at=now, key=data_dir, value=out)
    return out


def forget():
    _kept["key"] = None


def registry(data_dir):
    """What GET /api/media-types and GET /api/v1/media-types answer: the core types, then the plug-ins'."""
    items = [{"id": t["id"], "label": t["label"], "plural": t["plural"], "area": t["area"], "icon": t["icon"],
              "capabilities": list(t["capabilities"]), "core": True, "plugin": ""} for t in core()]
    return {"items": items + plugin_types(data_dir), "capabilities": list(CAPABILITIES), "generic_icon": GENERIC_ICON}
