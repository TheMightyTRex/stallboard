"""Named capabilities for the optional parts of the plug-in API (API 1.22, DASH-603).

A version number says "this Starboard has the whole API up to here". An optional part, such as the media server slot or a first
sign-in, is better asked for by name: a plug-in says it needs a capability (it cannot work without it) or uses it if it is
there (it works either way and looks at `GET /api/v1/` to decide). Names are never reused or renamed once published.

    "capabilities": {"needs": ["first-sign-in"], "uses": ["sparkline-card"]}

`GET /api/v1/` answers `capabilities`, the names this Starboard has. A plug-in that needs one this Starboard does not have is not
added, and a catalogue version that needs one is not offered. Nothing here runs at rest: a constant and a short check.
"""
import re

# name -> what it is, in words, and the API version that brought it
CAPABILITIES = {
    "media-server-slot": ("Be Starboard's media server", "1.17"),
    "first-sign-in": ("A first password Starboard makes and shows once", "1.20"),
    "sparkline-card": ("The sparkline card", "1.17"),
    "guide-card": ("The guide card, what is on now", "1.8"),
    "alerts-send": ("Raise and clear alerts through Starboard", "1.17"),
    "partial-pages": ("Custom pages that save in place, choose several and come in cards", "1.16"),
    "api-socket": ("Starboard's API on a Unix socket in the run folder", "1.16"),
    "update-steps": ("Steps before and after an update, a health wait and settings that move with a version", "1.14"),
    "app-plugins": ("A whole app as a plug-in, with its own port, secrets and data", "1.13"),
    "fetch": ("Fetch from named sites through Starboard, with a record of every fetch", "1.25"),
    "handoff": ("A shared hand-off folder one plug-in sends files to and another receives", "1.25"),
    "schedule-setting": ("A setting that is a time of day, week or month, and a job that uses it", "1.14"),
    "settings-schema": ("Settings and form pages in the shared settings schema, checked by Starboard", "1.32"),
    "task-progress": ("A task that reports its steps, progress and log to Starboard while it runs", "1.32"),
    "app-operations": ("Named operations in an app, such as refreshing a Jellyfin library, run by Starboard with the key it keeps", "1.33"),
    "download-operations": ("Pause, resume and recheck in the download apps, and change Jellyfin's library options and plug-in settings, through Starboard", "1.37"),
    "jellyfin-operations-more": ("Tell Jellyfin what changed, refresh its Live TV guide, add Live TV's own lists, and read its Live TV and a library's items, through Starboard", "1.38"),
    "settings-group": ("Its settings in the Settings group of the job they do, named by settings_group, not a tab of its own", "1.39"),
    "own-app-password": ("An own app that signs in with a password, kept encrypted by Starboard, such as Navidrome's Scan now", "1.36"),
    "more-resources": ("The app ceiling of memory and processor for a plug-in without its own page, with resources:more", "1.35"),
    "own-app-operations": ("Named tasks in the app an app plug-in installs, run by Starboard with the app's key it keeps", "1.34"),
}
NAME = re.compile(r"^[a-z][a-z0-9-]{1,39}$")


def names():
    return list(CAPABILITIES)


def problems(spec):
    """What is wrong with a manifest's capabilities, in words. An unknown name in `needs` is a problem (it cannot run here);
    one in `uses` is not (the plug-in copes without it)."""
    if spec is None:
        return []
    if not isinstance(spec, dict) or set(spec) - {"needs", "uses"}:
        return ["capabilities must be an object with needs and uses, each a list of names (API 1.22)"]
    out = []
    for key in ("needs", "uses"):
        got = spec.get(key, [])
        if not (isinstance(got, list) and len(got) <= 12 and all(isinstance(n, str) and NAME.match(n) for n in got)):
            out.append(f"capabilities.{key} must be up to 12 names such as first-sign-in")
    if not out:
        gone = [n for n in spec.get("needs", []) if n not in CAPABILITIES]
        if gone:
            out.append(f"It needs {', '.join(gone)}, which this Starboard does not have")
    return out


def missing(needed):
    """Which of these names this Starboard does not have."""
    return [n for n in needed or [] if n not in CAPABILITIES]
