"""App operations through Starboard (plug-in API 1.33, capability app-operations, DASH-859).

A plug-in asks Starboard to do one named thing in an app, such as refreshing a Jellyfin library:

    POST /api/v1/plugin/apps/<app>/<operation>      with its own key, and a JSON object of arguments
    {"item_id": "e9843c0b...", "mode": "default"}

Starboard finds the operation in its own registry (app_operations.json, read from disk on each call), checks that the
plug-in was approved the operation's permission, checks every argument, builds the request itself from the address
and key saved now, calls the app, keeps only the fields the operation lists, masks them and answers. The plug-in never
gets the app's key, its other routes or Starboard's settings.

Security (control plan, platform.md 4c):
- Allow-list: only operations in the registry; a plug-in cannot add one. Only GET and POST (DELETE only with the person
  gate). Paths are templates with typed holes: a value must match its pattern in full and is URL-encoded, so no `..`,
  `?`, `#`, `%2e` or line break can change the path. Bodies are built by Starboard, never passed through.
- 404 for an operation the plug-in was not approved for, an unknown one, or another app's. The route answers only the
  plug-in's own key while it is active (api_v1.plugin_of_key), so a person's key, another plug-in's, a renewed or
  expired key, or a turned-off plug-in gets 404 or 401, and a refused key is counted as for any route.
- Person gate: an operation marked gate "person" does not run. It waits (at most 5 for each plug-in, 24 hours) for a
  person to review it on the plug-in's page and agree with Starboard's password. The page sends back the SHA-256
  fingerprint of what it showed; Starboard rebuilds the request and runs it only when the fingerprint is the same, then
  forgets it, so it cannot run twice.
- Rate limits: a token bucket for each plug-in and operation, from the registry, and one call at a time for each
  plug-in (a second waits up to 10 seconds). 429 with Retry-After.
- Answers: only the fields in keep, each of its listed kind (an id must look like an id, a number must be a number);
  words go through masker.py. At most 500 rows and 256 KB. An app's own error is reduced to words. A redirect is never
  followed, so the key goes only to the address saved for the app.
- Audit: one plugin_app_call line for each call (plug-in, operation, result), never an argument value or a key. The
  last 50 calls are kept in the plug-in's folder for its page, "What it asked other apps to do".

Own apps (plug-in API 1.34, capability own-app-operations, DASH-865): an app plug-in such as Kavita runs the app in its
own container. The registry names such an app with "plugin", the container and port, and where Starboard finds the
app's key: a file or a SQLite database in the plug-in's data folder, a secret Starboard made for it, or a secret setting
the person gave. Only that plug-in, with the permission app:own, may run its operations, from a button on its page (an
action with "operation") or from its own code. The key is read on each call and never handed to the plug-in. A key
file must be a plain file inside the plug-in's data folder: a link, or a path that leaves the folder, is refused, so the
app cannot point Starboard at another file. An argument of kind "from" is filled by Starboard from one of the same
app's list operations, never by the caller.

Own apps with a password (plug-in API 1.36, capability own-app-password, DASH-886): an app with no API key, such as
Navidrome, whose Subsonic API signs in with a user name and password. The registry marks it auth "subsonic", with the
password in a secret setting that is "sealed": Starboard encrypts it when the person saves it on the plug-in's settings
form, which asks for Starboard's password (starboard/sealed.py). Starboard opens it only for a call, and sends a
salted MD5 token, never the password itself. Navidrome answers 200 even when it refuses, so the answer is always read.

Downloads and Jellyfin settings (plug-in API 1.37, capability app-operations-more, DASH-883): the permission
downloads:control reaches the download apps saved in Starboard (qBittorrent, SABnzbd and NZBGet) to pause, resume
and recheck. qBittorrent takes the API key Starboard made for it or, before qBittorrent 5.2, a cookie sign-in with the
password Install apps made up (kept in data/stack/.env, never handed out); SABnzbd takes its key in a form, never in
the address; NZBGet its control user and password. Each answers 200 when it refuses, so the answer is always read.
jellyfin:manage also changes a library's options and a Jellyfin plug-in's settings, each after a person reviews it.
Such an operation "merges": Starboard reads the current settings from the app, lays the reviewed changes over them
and sends the whole back, so nothing else changes. A named setting must be there already, keeps its type, and can
never be one whose name suggests a key or password.

Built-in plug-ins off the whole key (plug-in API 1.38, capability jellyfin-operations-more, DASH-882): Live TV, Library
clean-up and On demand can work without jellyfin:key; Live TV does from now on. jellyfin:refresh also tells Jellyfin a path changed, refreshes the
Live TV guide and adds Live TV's own channel lists and guides (only those file names, in one folder, with no ".."); and
jellyfin:read lists Live TV's lists and guides and a library's items. An argument of kind "from" may now fill from a
Jellyfin list too, but only with "where", one row picked by fixed values, such as the task whose Key is RefreshGuide. A
text argument may carry a whole pattern. The keep kind hex32s keeps a list of ids, and path keeps a file or folder whole,
unmasked, so a plug-in can match it with its own; an address or anything else is dropped.

Nothing runs at rest: no thread, no timer. The rate buckets hold one small entry for each plug-in and operation used in
the last hour, pruned when read; the waiting reviews hold at most 5 for each plug-in.
"""
import hashlib
import json
import os
import re
import secrets
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

REGISTRY = os.path.join(os.path.dirname(os.path.abspath(__file__)), "app_operations.json")
APP = re.compile(r"^[a-z][a-z0-9-]{1,30}$")
OP = re.compile(r"^[a-z][a-z0-9-]{1,30}(\.[a-z][a-z0-9-]{1,30}){1,3}$")
RATE = re.compile(r"^([1-9][0-9]{0,3})/(minute|hour)$")
HOLE = re.compile(r"\{([a-z][a-z0-9_]{0,30})\}")
WINDOW = {"minute": 60, "hour": 3600}
KINDS = ("id", "number", "choice", "bool", "from", "text")  # text: API 1.37, never in a path
TEXT_ARG = re.compile(r"^[^\x00-\x1f\x7f]{0,200}$")
SAVED_AUTH = ("mediabrowser", "x-api-key", "qbittorrent", "sabnzbd", "nzbget")  # nzbget and the others: API 1.37
SAVED_NAMES = {"jellyfin": "Jellyfin", "reelix": "Reelix", "qbittorrent": "qBittorrent", "sabnzbd": "SABnzbd", "nzbget": "NZBGet"}
# API 1.37 (DASH-883): a permission shared by several apps, such as the download apps
SHARED = {"downloads:control": ("qbittorrent", "sabnzbd", "nzbget")}
MAX_FIELDS = 200
KEEP_KINDS = ("text", "hex32", "number", "bool", "hex32s", "path")  # hex32s, a list of ids, and path: API 1.38
METHODS = ("GET", "POST", "DELETE")
GATES = ("none", "person")
SECRET = re.compile(r"(api_?key|token|password|secret|cookie|authori[sz]ation|pass|pin|hash|session)", re.I)
MAX_ARGS_BYTES = 2048
MAX_VALUE = 200
MAX_ROWS = 500
MAX_ANSWER = 256 * 1024
MAX_READ = 4 * 1024 * 1024
TEXT = 300
TIMEOUT = 20
BUSY_WAIT = 10
MAX_WAITING = 5
KEEP_WAITING = 24 * 3600
KEEP_RECORD = 50
RECORD = "app-calls.jsonl"
HEX32 = re.compile(r"^[0-9a-f]{32}$")

_lock = threading.Lock()
_turn = threading.Condition(_lock)
_busy = set()  # plug-in ids with a call running now
_buckets = {}  # (plug-in id, operation id) -> [tokens, last time]
_waiting = {}  # plug-in id -> {request id: the request waiting for a person}


class Refused(ValueError):
    """An argument or body that is not right: 400, before any call."""


class TooMany(Exception):
    def __init__(self, message, wait):
        super().__init__(message)
        self.wait = int(max(1, wait))


class Full(Exception):
    """Five requests wait for review already: 409."""


class Changed(Exception):
    """The request is not what the person reviewed: 409."""


class NotSetUp(Exception):
    """The app has no saved address and key: 409."""


OWN_AUTH = ("x-api-key", "none", "subsonic")  # subsonic: API 1.36 (DASH-886)
SUBSONIC_VERSION = "1.16.1"
PASSWORD_TEXT = re.compile(r"^[^\x00-\x1f\x7f]{1,200}$")
USER_TEXT = re.compile(r"^[A-Za-z0-9_.@-]{1,60}$")
OWN_PERMISSION = "app:own"
KEY_SOURCES = ("file", "sqlite", "secret", "setting")
REL = re.compile(r"^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,60}(/[A-Za-z0-9_-][A-Za-z0-9_.-]{0,60}){0,4}$")
KEY_TEXT = re.compile(r"^[A-Za-z0-9_=+/.-]{8,200}$")
SAID_HOLE = re.compile(r"\{([A-Za-z_][A-Za-z0-9_.]{0,60})\}")


class Failed(Exception):
    """The app did not do it: 502, in words."""


# The registry -------------------------------------------------------------------------------------------------------

def registry(path=None):
    """The registry, read from disk now. Every entry is checked; a broken one is left out (and the tests fail)."""
    with open(path or REGISTRY, encoding="utf-8") as f:
        raw = json.load(f)
    apps = {k: a for k, a in (raw.get("apps") or {}).items() if not app_problems(k, a)}
    ops = {}
    for op in raw.get("operations") or []:
        if not problems(op, apps):
            ops[op["id"]] = op
    return apps, ops


def app_problems(name, a):
    """What is wrong with one app entry. An own app (API 1.34) names its plug-in, container, port and key source."""
    if not (isinstance(a, dict) and APP.match(str(name)) and isinstance(a.get("name"), str)):
        return [f"{name}: an app needs a plain id and a name"]
    if "plugin" not in a:
        return [] if a.get("auth") in SAVED_AUTH else [f"{name}: auth must be one of {', '.join(SAVED_AUTH)}"]
    out = []
    if not APP.match(str(a.get("plugin"))) or not re.match(r"^[a-z0-9-]{1,30}$", str(a.get("container"))):
        out.append(f"{name}: plugin and container must be plain ids")
    if not (isinstance(a.get("port"), int) and 1 <= a["port"] <= 65535):
        out.append(f"{name}: port must be the app's own port")
    if a.get("auth") not in OWN_AUTH:
        out.append(f"{name}: auth must be {' or '.join(OWN_AUTH)}")
    key = a.get("key")
    if a.get("auth") == "none":
        if key is not None:
            out.append(f"{name}: an app with auth none has no key")
        return out
    if not (isinstance(key, dict) and len(set(key) & set(KEY_SOURCES)) == 1):
        return out + [f"{name}: key must name one of {', '.join(KEY_SOURCES)}"]
    if "file" in key and not (REL.match(str(key["file"])) and isinstance(key.get("pattern"), str) and "(" in key["pattern"]):
        out.append(f"{name}: a key file is a plain path in the data folder with a pattern that captures the key")
    if "sqlite" in key and not (REL.match(str(key["sqlite"])) and re.match(r"^SELECT [A-Za-z0-9_ ,.()=<>'*]+$", str(key.get("query")))):
        out.append(f"{name}: a key database is a plain path with one SELECT")
    if "secret" in key and not re.match(r"^[a-z][a-z0-9_]{0,29}$", str(key["secret"])):
        out.append(f"{name}: secret must name one of the plug-in's secrets")
    if "setting" in key and not re.match(r"^[a-z][a-z0-9_]{0,40}$", str(key["setting"])):
        out.append(f"{name}: setting must name one of the plug-in's secret settings")
    if "prefix" in key and not re.match(r"^[A-Za-z0-9_]{1,10}$", str(key["prefix"])):
        out.append(f"{name}: prefix is a few letters")
    if "sealed" in key and not (key["sealed"] is True and "setting" in key):
        out.append(f"{name}: sealed is true, on a key in a secret setting")
    if a.get("auth") == "subsonic":  # API 1.36 (DASH-886): a password, kept sealed, and the user name it belongs to
        if key.get("sealed") is not True:
            out.append(f"{name}: a password is kept sealed")
        if not (isinstance(a.get("user"), dict) and set(a["user"]) == {"setting"} and re.match(r"^[a-z][a-z0-9_]{0,40}$", str(a["user"]["setting"]))):
            out.append(f"{name}: user names the setting with the app's user name")
    elif "user" in a:
        out.append(f"{name}: user is only for auth subsonic")
    return out


def sealed_settings(pid, path=None):
    """The settings of this plug-in that Starboard keeps sealed (API 1.36): {key: app name}."""
    try:
        apps, _ = registry(path)
    except (OSError, ValueError):
        return {}
    return {a["key"]["setting"]: a["name"] for a in apps.values()
            if a.get("plugin") == pid and (a.get("key") or {}).get("sealed") is True}


def problems(op, apps):
    """What is wrong with one registry entry, in words. Used on every read and by the tests."""
    from . import plugins
    out = []
    if not isinstance(op, dict):
        return ["An operation must be an object"]
    if not (isinstance(op.get("id"), str) and OP.match(op["id"])):
        out.append("id must be app.thing.verb")
    elif op.get("app") not in apps or not op["id"].startswith(op["app"] + "."):
        out.append(f"{op.get('id')}: app must be one of the registry's apps and start the id")
    own = isinstance(apps.get(op.get("app")), dict) and "plugin" in apps[op.get("app")]
    if own and op.get("permission") != OWN_PERMISSION:
        out.append(f"{op.get('id')}: an own app's operation has the permission {OWN_PERMISSION}")
    elif not own and (op.get("permission") not in plugins.APP_OPERATIONS
                      or not (str(op.get("permission")).startswith(str(op.get("app")) + ":") or op.get("app") in SHARED.get(op.get("permission"), ()))):
        out.append(f"{op.get('id')}: permission must be one of the app's own operation permissions, never a whole key")
    if "said" in op and not (isinstance(op["said"], str) and 0 < len(op["said"]) <= 160
                             and all(f in (op.get("keep") or {}) for f in SAID_HOLE.findall(op["said"]))):
        out.append(f"{op.get('id')}: said is one sentence whose holes are kept fields")
    if op.get("list") == "*" and not own:
        out.append(f"{op.get('id')}: a list of an object's values is only for an own app")
    if op.get("method") not in METHODS:
        out.append(f"{op.get('id')}: method must be GET or POST")
    if op.get("method") == "DELETE" and op.get("gate") != "person":
        out.append(f"{op.get('id')}: DELETE needs gate person")
    if op.get("gate") not in GATES:
        out.append(f"{op.get('id')}: gate must be none or person")
    if not (isinstance(op.get("rate"), str) and RATE.match(op["rate"])):
        out.append(f"{op.get('id')}: rate must be such as 6/hour")
    if not (isinstance(op.get("words"), str) and 0 < len(op["words"]) <= 80):
        out.append(f"{op.get('id')}: words must say what it does")
    path = op.get("path")
    args = op.get("args")
    if not isinstance(args, dict):
        return out + [f"{op.get('id')}: args must be an object"]
    if not (isinstance(path, str) and path.startswith("/") and re.match(r"^[A-Za-z0-9/_{}.-]+$", path) and ".." not in path):
        out.append(f"{op.get('id')}: path must be a plain path with holes such as {{item_id}}")
    for name, a in args.items():
        if not (re.match(r"^[a-z][a-z0-9_]{0,30}$", name) and isinstance(a, dict) and a.get("kind") in KINDS) or SECRET.search(name):
            out.append(f"{op.get('id')}: argument {name} must be a plain name with a kind from {', '.join(KINDS)}")
            continue
        if a["kind"] == "id" and not (isinstance(a.get("pattern"), str) and a["pattern"].startswith("^") and a["pattern"].endswith("$")):
            out.append(f"{op.get('id')}: argument {name} needs a whole pattern, from ^ to $")
        if a["kind"] == "choice" and not (isinstance(a.get("choices"), dict) and a["choices"]):
            out.append(f"{op.get('id')}: argument {name} needs choices")
        if a["kind"] == "number" and not (isinstance(a.get("min"), int) and isinstance(a.get("max"), int)):
            out.append(f"{op.get('id')}: argument {name} needs min and max")
        if a["kind"] == "text" and "pattern" in a and not (isinstance(a["pattern"], str) and a["pattern"].startswith("^") and a["pattern"].endswith("$")):
            out.append(f"{op.get('id')}: argument {name} needs a whole pattern, from ^ to $")
        where = a.get("where")  # API 1.38: from a saved app's list only with fixed values that pick the row
        picked = isinstance(where, dict) and bool(where) and all(isinstance(k, str) and isinstance(v, str) for k, v in where.items())
        if a["kind"] == "from" and not ((own or picked) and isinstance(a.get("op"), str) and a["op"].startswith(op["app"] + ".")
                                        and isinstance(a.get("field"), str) and isinstance(a.get("pattern"), str)
                                        and a["pattern"].startswith("^") and a["pattern"].endswith("$")):
            out.append(f"{op.get('id')}: argument {name} comes from one of the same own app's lists, with a field and a whole pattern")
        elif a["kind"] == "from" and "where" in a and not picked:
            out.append(f"{op.get('id')}: argument {name} has where, with fixed words for each field")
    for hole in HOLE.findall(str(path)):
        if hole not in args or args[hole]["kind"] not in ("id", "choice", "number", "from") or not (args[hole].get("required") or args[hole]["kind"] == "from"):
            out.append(f"{op.get('id')}: the path hole {hole} must be a required id, choice or number")
    if "form" in op and not (op["form"] is True and op.get("method") == "POST" and isinstance(op.get("body"), dict)
                             and all(isinstance(v, str) for v in op["body"].values())):
        out.append(f"{op.get('id')}: form is true, on a POST whose body is plain words")
    if "merge" in op:
        out += merge_problems(op)
    keep = op.get("keep")
    if isinstance(keep, dict) and "*" in keep:  # API 1.37: every plain field, except ones that look like a key or password
        if keep != {"*": "any"} or op.get("list") is not None:
            out.append(f"{op.get('id')}: keep * is alone, with the kind any, on one object")
    elif not isinstance(keep, dict) or any(k not in KEEP_KINDS for k in keep.values()):
        out.append(f"{op.get('id')}: keep must name fields and their kinds")
    elif any(SECRET.search(f) for f in keep):
        out.append(f"{op.get('id')}: keep must never name a key, token or password field")
    return out


def merge_problems(op):
    """What is wrong with a merge (API 1.37): where to read the current settings, and how to find and change them."""
    m, args, oid = op["merge"], op.get("args") or {}, op.get("id")
    if not (isinstance(m, dict) and set(m) <= {"read", "find", "take", "into", "named"} and isinstance(m.get("read"), str)
            and m["read"].startswith("/") and re.match(r"^[A-Za-z0-9/_{}.-]+$", m["read"]) and ".." not in m["read"]):
        return [f"{oid}: merge reads a plain path"]
    out = []
    if op.get("method") != "POST" or op.get("gate") != "person" or not isinstance(op.get("body"), dict) or "form" in op:
        out.append(f"{oid}: a merge is a POST with a JSON body, after a person reviews it")
    for hole in HOLE.findall(m["read"]):
        if hole not in args or not args[hole].get("required") or args[hole]["kind"] not in ("id", "number", "choice"):
            out.append(f"{oid}: the merge path hole {hole} must be a required id, choice or number")
    f = m.get("find")
    if f is not None and not (isinstance(f, dict) and set(f) == {"field", "arg"} and isinstance(f["field"], str)
                              and (args.get(f["arg"]) or {}).get("required")):
        out.append(f"{oid}: merge find names a field and a required argument")
    for k in ("take", "into"):
        if k in m and not (isinstance(m[k], str) and re.match(r"^[A-Za-z][A-Za-z0-9]{0,60}$", m[k])):
            out.append(f"{oid}: merge {k} names one field")
    if "into" in m and not isinstance((op.get("body") or {}).get(m["into"]), dict):
        out.append(f"{oid}: merge into names an object in the body")
    n = m.get("named")
    if n is not None and not (isinstance(n, dict) and set(n) == {"name", "value"}
                              and (args.get(n["name"]) or {}).get("kind") == "id" and (args.get(n["value"]) or {}).get("kind") == "text"
                              and args[n["name"]].get("required") and args[n["value"]].get("required")):
        out.append(f"{oid}: merge named takes a required id for the name and a required text for the value")
    return out


def find(app, op_id, path=None):
    """(app entry, operation) or LookupError. The operation must belong to the app in the address."""
    if not (APP.match(app or "") and OP.match(op_id or "")):
        raise LookupError("Nothing here for this key")
    apps, ops = registry(path)
    op = ops.get(op_id)
    if not op or op["app"] != app:
        raise LookupError("Nothing here for this key")
    return apps[app], op


def operations_for(permissions, path=None):
    """[{id, app, words, permission, gate}] a plug-in with these permissions may ask for: for its page and the docs."""
    _, ops = registry(path)
    return [{"id": o["id"], "app": o["app"], "words": o["words"], "permission": o["permission"], "gate": o["gate"]}
            for o in ops.values() if o["permission"] in (permissions or [])]


# Arguments and the request -------------------------------------------------------------------------------------------

def clean_args(op, body):
    """The arguments, each checked against its kind, with defaults. Refused on anything else."""
    if body is None:
        body = {}
    if not isinstance(body, dict):
        raise Refused("Send the arguments as a JSON object, such as {}")
    if len(json.dumps(body, separators=(",", ":"))) > MAX_ARGS_BYTES:
        raise Refused(f"The arguments are too long: up to {MAX_ARGS_BYTES} bytes")
    extra = sorted(set(body) - set(op["args"]))
    if extra:
        raise Refused(f"{op['id']} takes no argument named {str(extra[0])[:40]}")
    out = {}
    for name, a in op["args"].items():
        if a["kind"] == "from":
            if name in body:
                raise Refused(f"Starboard fills {name} itself")
            continue
        if name not in body:
            if a.get("required"):
                raise Refused(f"{op['id']} needs {name}")
            if "default" in a:
                out[name] = a["default"]
            continue
        v = body[name]
        if a["kind"] == "id":
            if not (isinstance(v, str) and len(v) <= MAX_VALUE and v.isascii() and v.isprintable() and re.fullmatch(a["pattern"], v)):
                raise Refused(f"{name} must be an id such as the app gives")
        elif a["kind"] == "number":
            if not (isinstance(v, int) and not isinstance(v, bool) and a["min"] <= v <= a["max"]):
                raise Refused(f"{name} must be a whole number from {a['min']} to {a['max']}")
        elif a["kind"] == "choice":
            if not (isinstance(v, str) and v in a["choices"]):
                raise Refused(f"{name} must be one of {', '.join(a['choices'])}")
        elif a["kind"] == "bool":
            if not isinstance(v, bool):
                raise Refused(f"{name} must be true or false")
        elif a["kind"] == "text":
            if not (isinstance(v, str) and TEXT_ARG.match(v)):
                raise Refused(f"{name} must be words, up to 200 characters, on one line")
            if "pattern" in a and not re.fullmatch(a["pattern"], v):  # API 1.38
                raise Refused(f"{name} is not one Starboard takes here")
        out[name] = v
    m = op.get("merge") or {}
    if m:  # API 1.37: a merge changes something, or there is nothing to review
        fixed = {(m.get("find") or {}).get("arg")} | set(HOLE.findall(m["read"]))
        if not set(out) - fixed:
            raise Refused(f"{op['id']} needs at least one change")
        named = m.get("named")
        if named and SECRET.search(str(out.get(named["name"], ""))):
            raise Refused(f"Starboard never changes {out[named['name']]}: its name suggests a key or password")
    return out


def _fill(value, op, args):
    """A query or body value with its {hole} filled from the cleaned arguments; None when the argument is not given."""
    if isinstance(value, list):
        return [x for x in (_fill(v, op, args) for v in value) if x is not None]
    if isinstance(value, dict):
        return {k: x for k, x in ((k, _fill(v, op, args)) for k, v in value.items()) if x is not None}
    m = HOLE.fullmatch(value) if isinstance(value, str) else None
    if not m:
        return value
    name = m.group(1)
    if name not in args:
        return None
    a = op["args"][name]
    return a["choices"][args[name]] if a["kind"] == "choice" else args[name]


def build(op, args):
    """(method, path with query, JSON body or None), from the template and the cleaned arguments only."""
    def hole(m):
        a = op["args"][m.group(1)]
        v = args[m.group(1)]
        v = a["choices"][v] if a["kind"] == "choice" else v
        return urllib.parse.quote(str(v), safe="")
    path = HOLE.sub(hole, op["path"])
    query = {k: v for k, v in (_fill(op.get("query") or {}, op, args)).items()}
    if query:
        path += "?" + urllib.parse.urlencode({k: str(v).lower() if isinstance(v, bool) else v for k, v in sorted(query.items())})
    body = _fill(op["body"], op, args) if "body" in op else None
    return op["method"], path, body


def service_of(services_list, app, data_dir=None):
    """{url, api_key} saved for the app now, or NotSetUp. Read on every call, so a changed address is used at once.
    qBittorrent with no API key (before 5.2, API 1.37) signs in with the password Install apps made up."""
    from . import services as svc
    name = SAVED_NAMES.get(app, app.capitalize())
    if app in SHARED["downloads:control"]:
        s = next((s for s in services_list or [] if s.get("type") == app and s.get("enabled", True) and s.get("url")), None)
        url, extra = (s or {}).get("url", ""), {}
        if s and app == "qbittorrent" and not s.get("api_key"):
            from . import stack
            password = stack.qbittorrent_password(data_dir) if data_dir else None
            if not password:
                raise NotSetUp(f"Starboard has no key or sign-in for {name}. Add its API key in Settings, Manage apps")
            extra = {"user": "admin", "password": password}
        elif s and (not s.get("api_key") or (app == "nzbget" and ":" not in s["api_key"])):
            s = None
        if s:
            s = {"api_key": s.get("api_key") or "", **extra}
    elif app == "jellyfin":
        s = next((s for s in services_list or [] if s.get("type") == "jellyfin" and s.get("enabled", True)
                  and s.get("url") and s.get("api_key")), None)
        url = (s or {}).get("url", "")
    elif app == "reelix":
        s = next((r for r in svc.reelix_native(services_list or []) if r.get("api_key")), None)
        url = (s or {}).get("url", "")
    else:
        s, url = None, ""
    if not s:
        raise NotSetUp(f"Add {name} in Settings, Manage apps, with its key")
    parts = urllib.parse.urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.hostname or parts.username or parts.password:
        raise NotSetUp(f"The address saved for {name} is not an http or https address")
    return {**s, "url": url.rstrip("/")}


def _plain_open(base, rel):
    """An open plain file at base/rel, or None. A link anywhere on the way, or a path that leaves base, is refused: the
    app writes its own data folder, so it must not be able to point Starboard at another file."""
    base = os.path.realpath(base)
    path = os.path.join(base, *rel.split("/"))
    if os.path.realpath(path) != path or not path.startswith(base + os.sep):
        return None
    try:
        fd = os.open(path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0))
    except OSError:
        return None
    f = os.fdopen(fd, "rb")
    import stat
    if not stat.S_ISREG(os.fstat(fd).st_mode):
        f.close()
        return None
    return f


def _plain_file(base, rel, limit=1024 * 1024):
    f = _plain_open(base, rel)
    if not f:
        return None
    with f:
        raw = f.read(limit + 1)
    return raw if len(raw) <= limit else None


def _key_from_database(base, rel, query, tmp_in):
    """The key from the app's SQLite database. A copy is read, on disk in the plug-in's folder (never in memory), with
    its write-ahead log, so the app's database is never opened in place and a key made a moment ago is there too."""
    import shutil
    import sqlite3
    import tempfile
    with tempfile.TemporaryDirectory(dir=tmp_in, prefix=".key-") as tmp:
        copy = os.path.join(tmp, "app.db")
        for side, limit in (("", 512 * 1024 * 1024), ("-wal", 128 * 1024 * 1024)):
            f = _plain_open(base, rel + side)
            if not f:
                if side:
                    continue
                return None
            with f, open(copy + side, "wb") as out:
                shutil.copyfileobj(f, out, 64 * 1024)
                if out.tell() > limit:
                    return None
        row = None
        # A file system without locks (some pooled disks) cannot open it normally; the copy is Starboard's own, so it
        # is then read as unchanging (without the write-ahead log). The app's own database needs locks, so this is rare.
        for where in (copy, f"file:{copy}?immutable=1"):
            try:
                con = sqlite3.connect(where, uri=where.startswith("file:"))
                try:
                    row = con.execute(query).fetchone()
                finally:
                    con.close()
                break
            except sqlite3.Error:
                continue
    return str(row[0]) if row and row[0] is not None else None


def own_service(data_dir, app_entry):
    """{url, api_key} for an app that runs in a plug-in (API 1.34): the plug-in's own container, and the key read now
    from where the registry says. NotSetUp, in words, when the plug-in is not there or the app has no key yet."""
    from . import plugin_cards, plugins_admin
    pid, name = app_entry["plugin"], app_entry["name"]
    where = plugins_admin.folder(data_dir, pid)
    man = plugins_admin._read(os.path.join(where, "manifest.json"), {}) or {}
    box = next((c for c in man.get("containers") or [] if isinstance(c, dict) and c.get("name") == app_entry["container"]), None)
    if man.get("id") != pid or not box:
        raise NotSetUp(f"Add the {name} plug-in first")
    key, values = "", {}
    src = app_entry.get("key") or {}
    data = os.path.join(where, "data", app_entry["container"])
    if "file" in src:
        raw = _plain_file(data, src["file"]) or b""
        m = re.search(src["pattern"], raw.decode("utf-8", "replace"))
        key = m.group(1) if m else ""
    elif "sqlite" in src:
        key = _key_from_database(data, src["sqlite"], src["query"], where) or ""
    elif "secret" in src:
        key = str((plugins_admin._read(os.path.join(where, "secrets.json"), {}) or {}).get(src["secret"]) or "")
    elif "setting" in src:
        values = plugins_admin._read(os.path.join(where, "settings.json"), {}) or {}
        key = str(values.get(src["setting"]) or "")
        if src.get("sealed"):  # API 1.36 (DASH-886): kept encrypted, opened only for this call
            from . import sealed
            key = sealed.unseal(data_dir, pid, src["setting"], key)
    if key and src.get("prefix"):
        key = src["prefix"] + key
    host = plugin_cards._host(pid, box)
    if app_entry["auth"] == "subsonic":
        user = str(values.get(app_entry["user"]["setting"]) or next(
            (s.get("default") for s in man.get("settings") or [] if isinstance(s, dict) and s.get("key") == app_entry["user"]["setting"]), "") or "")
        if not (PASSWORD_TEXT.match(key) and USER_TEXT.match(user)):
            raise NotSetUp(f"Starboard has no {name} password yet. Give the user name and password of {name}'s admin "
                           f"in the plug-in's settings, with your Starboard password")
        return {"url": f"http://{host}:{int(app_entry['port'])}", "api_key": key, "user": user}
    if app_entry["auth"] != "none" and not KEY_TEXT.match(key):
        raise NotSetUp(f"{name} has no key for Starboard yet. Finish setting {name} up on its own page first"
                       + (", then give Starboard its key in the plug-in's settings" if "setting" in src else ""))
    return {"url": f"http://{host}:{int(app_entry['port'])}", "api_key": key}


def service_for(services_list, app, data_dir=None, registry_path=None):
    """The address and key for any app in the registry: saved in Starboard, or (API 1.34) in the plug-in that runs it."""
    apps, _ = registry(registry_path)
    entry = apps.get(app) or {}
    if "plugin" in entry:
        if not data_dir:
            raise NotSetUp(f"Starboard cannot reach {entry.get('name', app)} here")
        return own_service(data_dir, entry)
    return service_of(services_list, app, data_dir)


def fingerprint(pid, rid, op, args, base):
    """SHA-256 of what the person reviews: the plug-in, the request, the operation, the request built and the address."""
    method, path, body = build(op, args)
    raw = json.dumps({"plugin": pid, "request": rid, "operation": op["id"], "method": method, "path": path, "body": body,
                      "address": base}, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(raw.encode()).hexdigest()


# The call ------------------------------------------------------------------------------------------------------------

class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """Never follows a redirect: the app's key goes only to the address saved for it."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _opener():
    from . import tls
    return tls.opener(_NoRedirect)


def _headers(app_entry, key):
    h = {"User-Agent": "Starboard", "Accept": "application/json"}
    if app_entry["auth"] == "mediabrowser":
        h["Authorization"] = f'MediaBrowser Token="{key}"'
    elif app_entry["auth"] == "qbittorrent":  # API 1.37: its API key (5.2 and later); a cookie otherwise, in _send
        if key:
            h["Authorization"] = f"Bearer {key}"
    elif app_entry["auth"] == "nzbget":  # its control user and password, kept as "user:password"
        import base64
        h["Authorization"] = "Basic " + base64.b64encode(key.encode()).decode()
    elif app_entry["auth"] in ("none", "subsonic", "sabnzbd"):  # sabnzbd: the key goes in the form, in _send  # API 1.34: no sign-in, such as Maintainerr; 1.36: in the address
        pass
    else:
        h["X-Api-Key"] = key
    return h


def subsonic_query(user, password):
    """The Subsonic sign-in for one call (API 1.36): the user, a fresh salt and MD5(password + salt), never the password."""
    salt = secrets.token_hex(8)
    token = hashlib.md5((password + salt).encode("utf-8")).hexdigest()  # noqa: S324 - the Subsonic API's own scheme
    return urllib.parse.urlencode({"u": user, "t": token, "s": salt, "v": SUBSONIC_VERSION, "c": "Starboard", "f": "json"})


def subsonic_answer(name, raw):
    """A Subsonic app answers 200 when it refuses: Failed, in words, unless its status is ok."""
    try:
        got = (json.loads(raw or b"null") or {}).get("subsonic-response") or {}
    except (ValueError, AttributeError):
        raise Failed(f"{name} did not answer with JSON") from None
    if got.get("status") == "ok":
        return
    code = (got.get("error") or {}).get("code") if isinstance(got.get("error"), dict) else None
    if code in (40, 41, 44, 50):
        raise Failed(f"{name} refused the user name or password Starboard keeps. Give them again in the plug-in's settings")
    raise Failed(f"{name} answered with error {code}" if isinstance(code, int) else f"{name} did not do it")


def _http_failed(name, code):
    if 300 <= code < 400:
        return Failed(f"{name} answered with a redirect, which Starboard does not follow")
    if code in (401, 403):
        return Failed(f"{name} refused Starboard's key")
    if code == 404:
        return Failed(f"{name} did not find that")
    return Failed(f"{name} answered with error {code}")


def qbit_cookie(service, opener=None):
    """qBittorrent's sign-in cookie (API 1.37), for one call: before 5.2 it has no API key. It answers 200 "Fails."
    for a wrong password, and 403 once it stops taking sign-ins from Starboard's address."""
    base = service["url"]
    req = urllib.request.Request(base + "/api/v2/auth/login", method="POST", headers={"Referer": base, "User-Agent": "Starboard"},
                                 data=urllib.parse.urlencode({"username": service["user"], "password": service["password"]}).encode())
    try:
        with (opener or _opener()).open(req, timeout=TIMEOUT) as r:
            text = r.read(200).decode("utf-8", "replace")
            cookies = r.headers.get_all("Set-Cookie") or []
    except urllib.error.HTTPError as e:
        code = e.code
        e.close()
        if code == 403:
            raise Failed("qBittorrent stopped taking sign-ins from Starboard for a while, after too many wrong ones") from None
        raise _http_failed("qBittorrent", code) from None
    except (urllib.error.URLError, TimeoutError, OSError, ValueError):
        raise Failed("Starboard cannot reach qBittorrent") from None
    sid = next((m.group(1) for c in cookies for m in [re.match(r"^\s*SID=([A-Za-z0-9+/=_-]{8,200})", c)] if m), None)
    if "fail" in text.lower() or not sid:
        raise Failed("qBittorrent refused the sign-in Starboard made up. Give Starboard its API key in Settings, Manage apps")
    return sid


def _send(app_entry, service, method, path, body, opener=None, form=False):
    """One request to the app, signed in its own way, without following a redirect. The raw answer, or Failed."""
    name, auth = app_entry["name"], app_entry["auth"]
    headers = _headers(app_entry, service["api_key"])
    if auth == "subsonic":
        path += ("&" if "?" in path else "?") + subsonic_query(service["user"], service["api_key"])
    if auth == "sabnzbd":  # API 1.37: the key and the values as a form, never in the address
        path, _, query = path.partition("?")
        body, form = {**dict(urllib.parse.parse_qsl(query)), "apikey": service["api_key"], "output": "json"}, True
        method = "POST"
    if auth == "qbittorrent" and not service.get("api_key"):
        headers["Cookie"] = "SID=" + qbit_cookie(service, opener)
        headers["Referer"] = service["url"]
    if form:
        data = urllib.parse.urlencode(body or {}).encode()
        headers["Content-Type"] = "application/x-www-form-urlencoded"
    else:
        data = json.dumps(body).encode() if body is not None else (b"" if method == "POST" else None)
        if data is not None:
            headers["Content-Type"] = "application/json"
    req = urllib.request.Request(service["url"] + path, data=data, method=method, headers=headers)
    try:
        with (opener or _opener()).open(req, timeout=TIMEOUT) as r:
            raw = r.read(MAX_READ + 1)
    except urllib.error.HTTPError as e:
        code = e.code
        e.close()
        raise _http_failed(name, code) from None
    except (urllib.error.URLError, TimeoutError, OSError, ValueError):
        raise Failed(f"Starboard cannot reach {name}") from None
    if len(raw) > MAX_READ:
        raise Failed(f"{name} answered with more than Starboard reads")
    if auth == "subsonic":
        subsonic_answer(name, raw)
    elif auth in ("sabnzbd", "nzbget"):
        download_answer(name, auth, raw)
    elif auth == "qbittorrent" and raw.strip().lower().startswith(b"fail"):
        raise Failed(f"{name} did not do it")
    return raw


def download_answer(name, auth, raw):
    """SABnzbd and NZBGet answer 200 when they refuse (API 1.37): Failed, in words, unless the answer says it worked."""
    try:
        got = json.loads(raw or b"null")
    except ValueError:
        raise Failed(f"{name} did not answer with JSON") from None
    if not isinstance(got, dict):
        raise Failed(f"{name} did not answer with JSON")
    if got.get("error"):
        if auth == "sabnzbd" and "api key" in str(got["error"]).lower():
            raise Failed(f"{name} refused Starboard's key")
        raise Failed(f"{name} did not do it")
    if (auth == "sabnzbd" and got.get("status") is False) or (auth == "nzbget" and got.get("result") is False):
        raise Failed(f"{name} did not do it")


def merged(app_entry, op, args, body, service, opener=None):
    """The body of a merge (API 1.37): the app's current settings, read now, with only the reviewed changes laid over
    them, so nothing else changes. Failed, in words, when the thing or the named setting is not there."""
    m, name = op["merge"], app_entry["name"]
    read = HOLE.sub(lambda h: urllib.parse.quote(str(args[h.group(1)]), safe=""), m["read"])
    try:
        current = json.loads(_send(app_entry, service, "GET", read, None, opener) or b"null")
    except ValueError:
        raise Failed(f"{name} did not answer with JSON") from None
    if m.get("find"):
        want = str(args[m["find"]["arg"]]).replace("-", "").lower()
        current = next((r for r in current if isinstance(r, dict)
                        and str(_dig(r, m["find"]["field"]) or "").replace("-", "").lower() == want), None) if isinstance(current, list) else None
    if m.get("take"):
        current = current.get(m["take"]) if isinstance(current, dict) else None
    if not isinstance(current, dict):
        raise Failed(f"{name} did not find that")
    current = dict(current)
    if m.get("named"):
        key, value = args[m["named"]["name"]], args[m["named"]["value"]]
        if SECRET.search(key):
            raise Failed(f"Starboard never changes {key}: its name suggests a key or password. Change it in {name} itself")
        if key not in current:
            raise Failed(f"{name} has no setting named {key} there")
        current[key] = _same_kind(key, current[key], value)
        return current
    changes = body[m["into"]] if m.get("into") else body
    current.update(changes)
    return {**body, m["into"]: current} if m.get("into") else current


def _same_kind(key, old, value):
    """The new value as the same kind as the one there: a switch stays a switch, a number a number, words words."""
    if isinstance(old, bool):
        if value not in ("true", "false"):
            raise Failed(f"{key} is a switch: send true or false")
        return value == "true"
    if isinstance(old, int):
        if not re.fullmatch(r"-?[0-9]{1,15}", value):
            raise Failed(f"{key} is a whole number")
        return int(value)
    if isinstance(old, float):
        try:
            return float(value)
        except ValueError:
            raise Failed(f"{key} is a number") from None
    if isinstance(old, str) or old is None:
        return value
    raise Failed(f"Starboard changes only plain settings, and {key} is a list or a group")


def call(app_entry, op, args, service, opener=None):
    """Calls the app and answers what the operation keeps. Failed, in words, on anything else."""
    method, path, body = build(op, args)
    name = app_entry["name"]
    if op.get("merge"):
        body = merged(app_entry, op, args, body, service, opener)
    raw = _send(app_entry, service, method, path, body, opener, form=op.get("form") is True)
    if not op["keep"]:
        return {"ok": True}
    try:
        got = json.loads(raw or b"null")
    except ValueError:
        raise Failed(f"{name} did not answer with JSON") from None
    return keep(op, got)


def _dig(row, dotted):
    for part in dotted.split("."):
        if not isinstance(row, dict) or part not in row:
            return None
        row = row[part]
    return row


def _put(out, dotted, value):
    parts = dotted.split(".")
    for part in parts[:-1]:
        out = out.setdefault(part, {})
    out[parts[-1]] = value


def _kept(kind, v):
    from . import masker
    if kind == "hex32":
        return v.lower() if isinstance(v, str) and HEX32.match(v.lower()) else None
    if kind == "number":
        return v if isinstance(v, (int, float)) and not isinstance(v, bool) else None
    if kind == "bool":
        return v if isinstance(v, bool) else None
    if kind == "path":  # API 1.38: a file or folder as the app sees it, kept whole so the plug-in can match it; never an address
        return v if isinstance(v, str) and v.startswith("/") and len(v) <= 1000 and not re.search(r"[\x00-\x1f\x7f]", v) else None
    if kind == "hex32s":  # API 1.38: a list of ids, such as the channel lists a Live TV guide is for
        return [x.lower() for x in v if isinstance(x, str) and HEX32.match(x.lower())][:50] if isinstance(v, list) else None
    if not isinstance(v, str):
        return None
    v = masker.mask(v[: TEXT * 2])[0]
    return v if len(v) <= TEXT else v[: TEXT - 1] + "…"


def keep(op, got):
    """Only the fields the operation lists, each of its kind; rows cut to 500 and the answer to 256 KB."""
    if op["keep"] == {"*": "any"}:  # API 1.37: every plain field of one object, never one whose name suggests a key
        item = {}
        for k, v in (got.items() if isinstance(got, dict) else []):
            if len(item) >= MAX_FIELDS or not isinstance(k, str) or SECRET.search(k) or len(k) > 80:
                continue
            v = _kept("bool" if isinstance(v, bool) else "number" if isinstance(v, (int, float)) else "text", v)
            if v is not None:
                item[k] = v
        return {"ok": True, "item": item}
    where = op.get("list")
    if where == "*":  # API 1.34: an object keyed by id, such as Tdarr's nodes; the key is kept as _key
        rows = [{**v, "_key": k} for k, v in got.items() if isinstance(v, dict)] if isinstance(got, dict) else []
    else:
        rows = got if where == "" else (got.get(where) if isinstance(got, dict) and where else None)
    single = where is None
    if single:
        rows = [got] if isinstance(got, dict) else []
    if not isinstance(rows, list):
        rows = []
    out, cut = [], len(rows) > MAX_ROWS
    for row in rows[:MAX_ROWS]:
        if not isinstance(row, dict) or (op.get("only_with") and not row.get(op["only_with"])):
            continue
        one = {}
        for field, kind in op["keep"].items():
            v = _kept(kind, _dig(row, field))
            if v is not None:
                _put(one, field, v)
        out.append(one)
    while out and len(json.dumps(out, separators=(",", ":"))) > MAX_ANSWER:
        out, cut = out[: len(out) // 2], True
    if single:
        return {"ok": True, "item": out[0] if out else {}}
    return {"ok": True, "items": out, "cut": cut}


# Limits --------------------------------------------------------------------------------------------------------------

def _take(pid, op, now):
    """Takes one token from the plug-in's bucket for this operation, or TooMany. Buckets idle for an hour are pruned."""
    n, per = RATE.match(op["rate"]).groups()
    n, window = int(n), WINDOW[per]
    for k in [k for k, b in _buckets.items() if now - b[1] > 3600]:
        del _buckets[k]
    tokens, last = _buckets.get((pid, op["id"]), [float(n), now])
    tokens = min(float(n), tokens + (now - last) * n / window)
    if tokens < 1:
        _buckets[(pid, op["id"])] = [tokens, now]
        raise TooMany(f"Up to {n} of {op['id']} a {per} for each plug-in", (1 - tokens) * window / n)
    _buckets[(pid, op["id"])] = [tokens - 1, now]


def _enter(pid):
    with _turn:
        end = time.monotonic() + BUSY_WAIT
        while pid in _busy:
            left = end - time.monotonic()
            if left <= 0:
                raise TooMany("One call at a time for each plug-in. Try again in a moment", 5)
            _turn.wait(left)
        _busy.add(pid)


def _leave(pid):
    with _turn:
        _busy.discard(pid)
        _turn.notify_all()


# Record and audit ----------------------------------------------------------------------------------------------------

def _audit(data_dir, pid, op_id, result, by="plug-in"):
    from . import api_v1
    try:
        api_v1.audit(data_dir, "plugin_app_call", plugin=pid, operation=op_id, result=result, by=by)
    except OSError:
        pass


def _record(data_dir, pid, op, result, by="plug-in", now=None):
    from . import plugins_admin
    path = os.path.join(plugins_admin.folder(data_dir, pid), RECORD)
    line = json.dumps({"at": int(now or time.time()), "operation": op["id"], "words": op["words"], "result": result[:160], "by": by})
    try:
        with open(path, "a", encoding="utf-8") as f:
            f.write(line + "\n")
        with open(path, encoding="utf-8") as f:
            lines = f.readlines()
        if len(lines) > KEEP_RECORD * 2:
            tmp = path + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                f.writelines(lines[-KEEP_RECORD:])
            os.replace(tmp, path)
    except OSError:
        pass


def record_of(data_dir, pid):
    """The last 50 calls, newest first: when, which operation in words, the result and who asked."""
    from . import plugins_admin
    try:
        with open(os.path.join(plugins_admin.folder(data_dir, pid), RECORD), encoding="utf-8") as f:
            lines = f.readlines()[-KEEP_RECORD:]
    except OSError:
        return []
    out = []
    for line in reversed(lines):
        try:
            r = json.loads(line)
        except ValueError:
            continue
        if isinstance(r, dict):
            out.append({k: r.get(k) for k in ("at", "operation", "words", "result", "by")})
    return out


# The route -----------------------------------------------------------------------------------------------------------

def ask(data_dir, plugin, permissions, services_list, app, op_id, body, opener=None, now=None, registry_path=None):
    """One call from a plug-in. LookupError (404) unless the plug-in was approved the operation's permission."""
    pid = plugin["id"]
    app_entry, op = find(app, op_id, registry_path)
    if op["permission"] not in (permissions or []) or ("plugin" in app_entry and app_entry["plugin"] != pid):
        raise LookupError("Nothing here for this key")
    args = clean_args(op, body)
    now = now or time.time()
    with _lock:
        _take(pid, op, now)
    service = service_for(services_list, app, data_dir, registry_path)
    _enter(pid)
    try:
        args = _from_lists(app_entry, op, args, service, opener, registry_path)
    finally:
        _leave(pid)
    if op["gate"] == "person":
        return _wait_for_person(data_dir, pid, op, args, now)
    _enter(pid)
    try:
        out = call(app_entry, op, args, service, opener)
    except Failed as e:
        _audit(data_dir, pid, op["id"], "failed")
        _record(data_dir, pid, op, f"Failed: {e}", now=now)
        raise
    finally:
        _leave(pid)
    _audit(data_dir, pid, op["id"], "ok")
    _record(data_dir, pid, op, "Done" if not op["keep"] else f"Read {len(out.get('items') or [])} rows" if "items" in out else "Read", now=now)
    if op.get("said"):
        out["said"] = said(op, out)
    return out


def said(op, out):
    """The operation's sentence with its holes filled from the kept item, as text (API 1.34)."""
    item = out.get("item") or ((out.get("items") or [{}])[0])
    return SAID_HOLE.sub(lambda m: str(_dig(item, m.group(1)) if _dig(item, m.group(1)) is not None else "").strip(), op["said"])[:160]


def _from_lists(app_entry, op, args, service, opener=None, registry_path=None):
    """Arguments of kind "from" (API 1.34), filled from one of the same app's list operations: every value of the
    field that matches the pattern in full, or the first one. Failed, in words, when the app has none yet."""
    wanted = {n: a for n, a in op["args"].items() if a["kind"] == "from"}
    if not wanted:
        return args
    _, ops = registry(registry_path)
    out = dict(args)
    for name, a in wanted.items():
        src = ops.get(a["op"])
        where = a.get("where") or {}
        if not src or src["app"] != op["app"] or src["method"] != "GET" or a["field"] not in src["keep"] or any(f not in src["keep"] for f in where):
            raise Failed(f"Starboard cannot fill {name}")
        rows = call(app_entry, src, {}, service, opener).get("items") or []
        rows = [r for r in rows if all(_dig(r, f) == v for f, v in where.items())]
        vals = [_dig(r, a["field"]) for r in rows]
        vals = [v for v in vals if v is not None and not isinstance(v, bool) and re.fullmatch(a["pattern"], str(v))]
        if not vals:
            raise Failed(f"{app_entry['name']} has no {a.get('label', name).lower()} yet")
        out[name] = vals[:50] if a.get("all") else vals[0]
    return out


def run_action(data_dir, pid, manifest, act, services_list=None, opener=None, registry_path=None):
    """A button on an own app plug-in's page that names an operation (API 1.34): Starboard runs it for the person who
    pressed it. Arguments come from the manifest, as fixed values or {setting:<key>} from the plug-in's settings."""
    from . import plugins_admin
    app = str(act.get("operation", "")).split(".", 1)[0]
    settings = plugins_admin._read(os.path.join(plugins_admin.folder(data_dir, pid), "settings.json"), {}) or {}
    body = {}
    for k, v in (act.get("args") or {}).items():
        m = re.fullmatch(r"\{setting:([a-z][a-z0-9_]{0,40})\}", v) if isinstance(v, str) else None
        if m:
            v = settings.get(m.group(1), next((st.get("default") for st in manifest.get("settings") or []
                                               if isinstance(st, dict) and st.get("key") == m.group(1)), None))
            if v is None:
                raise Refused("Save the plug-in's settings first")
        body[k] = v
    out = ask(data_dir, {"id": pid}, manifest.get("permissions") or [], services_list, app, act["operation"], body,
              opener=opener, registry_path=registry_path)
    if out.get("waiting"):
        return {"said": "It waits for you to review it under What it asked other apps to do, on this page"}
    return {"said": out.get("said") or f"Done: {act.get('label', '')}"}


def _tidy(now):
    for pid in list(_waiting):
        for rid in [r for r, w in _waiting[pid].items() if now - w["at"] > KEEP_WAITING]:
            del _waiting[pid][rid]
        if not _waiting[pid]:
            del _waiting[pid]


def _wait_for_person(data_dir, pid, op, args, now):
    with _lock:
        _tidy(now)
        mine = _waiting.setdefault(pid, {})
        if len(mine) >= MAX_WAITING:
            if not mine:
                del _waiting[pid]
            raise Full(f"{MAX_WAITING} changes already wait for review on its page")
        rid = secrets.token_hex(16)
        mine[rid] = {"id": rid, "operation": op["id"], "app": op["app"], "args": args, "at": now}
    _audit(data_dir, pid, op["id"], "waiting for review")
    _record(data_dir, pid, op, "Waiting for review", now=now)
    return {"ok": True, "waiting": rid, "said": "Waiting for a person to review it on the plug-in's page"}


def waiting(pid, services_list, registry_path=None, now=None, data_dir=None):
    """What waits for review, as the page shows it: the operation in words, each argument with its label, and the
    fingerprint of exactly that. A request whose operation left the registry, or whose app has no address, is shown
    as such and cannot be run."""
    with _lock:
        _tidy(now or time.time())
        rows = [dict(w) for w in (_waiting.get(pid) or {}).values()]
    apps, ops = registry(registry_path)
    out = []
    for w in sorted(rows, key=lambda w: w["at"]):
        op = ops.get(w["operation"])
        row = {"id": w["id"], "operation": w["operation"], "at": int(w["at"]), "app": (apps.get(w["app"]) or {}).get("name", w["app"])}
        if not op:
            out.append({**row, "words": "An operation this Starboard no longer has", "lines": [], "fingerprint": None})
            continue
        lines = [{"label": op["args"][k].get("label", k), "value": str(v)} for k, v in w["args"].items()]
        try:
            base = service_for(services_list, op["app"], data_dir, registry_path)["url"]
            fp = fingerprint(pid, w["id"], op, w["args"], base)
        except NotSetUp:
            fp = None
        out.append({**row, "words": op["words"], "lines": lines, "fingerprint": fp})
    return out


def decide(data_dir, pid, rid, decision, given, services_list, opener=None, registry_path=None, now=None):
    """The person's answer to one waiting request: decline, or run after the password (checked by the caller). The
    request is taken out first, so it can never run twice; a changed request is refused and nothing runs."""
    with _lock:
        w = (_waiting.get(pid) or {}).pop(rid, None) if isinstance(rid, str) else None
        if pid in _waiting and not _waiting[pid]:
            del _waiting[pid]
    if not w:
        raise LookupError("Nothing waits for review with that id. It may have run or been declined already")
    apps, ops = registry(registry_path)
    op = ops.get(w["operation"])
    if decision == "decline" or not op:
        _audit(data_dir, pid, w["operation"], "declined", by="person")
        if op:
            _record(data_dir, pid, op, "Declined", by="person", now=now)
        return {"ok": True, "said": "Declined. Nothing was changed"}
    if decision != "run":
        with _lock:
            _waiting.setdefault(pid, {})[rid] = w
        raise Refused("Choose run or decline")
    service = service_for(services_list, op["app"], data_dir, registry_path)
    if not (isinstance(given, str) and secrets.compare_digest(given, fingerprint(pid, rid, op, w["args"], service["url"]))):
        _audit(data_dir, pid, op["id"], "refused: changed after review", by="person")
        _record(data_dir, pid, op, "Refused: it changed after review", by="person", now=now)
        raise Changed("This request is not the one you reviewed. Nothing was changed. The plug-in can ask again")
    _enter(pid)
    try:
        call(apps[op["app"]], op, w["args"], service, opener)
    except Failed as e:
        _audit(data_dir, pid, op["id"], "failed", by="person")
        _record(data_dir, pid, op, f"Failed: {e}", by="person", now=now)
        raise
    finally:
        _leave(pid)
    _audit(data_dir, pid, op["id"], "ok", by="person")
    _record(data_dir, pid, op, "Done after review", by="person", now=now)
    return {"ok": True, "said": f"Done: {op['words']}"}


def forget(pid):
    """A plug-in removed: its buckets and waiting requests go with it."""
    with _lock:
        _waiting.pop(pid, None)
        for k in [k for k in _buckets if k[0] == pid]:
            del _buckets[k]


def reset():
    with _lock:
        _waiting.clear()
        _buckets.clear()
        _busy.clear()
