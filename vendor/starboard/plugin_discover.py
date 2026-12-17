"""A Discover page from a plug-in (DASH-840, plug-in API 1.29, 16 December 2026).

A plug-in with its own container may name one Discover page in its manifest (`discover`). Starboard draws the page with its own
parts (a search box, the plug-in's views, rows of covers, Add), asks the plug-in's first container for what to show, serves the
covers itself from a short list of hosts the manifest names, and sends Add to Reelix: the plug-in answers with a link, Starboard does
the raw grab, so the plug-in needs neither Reelix's key nor a route to Reelix. The plug-in is only asked when a page is open.

Starboard keeps to its fields, cuts every text to length and never puts what a plug-in sends into a page as HTML.
"""
import json
import os
import re
import urllib.error
import urllib.parse
import urllib.request

from . import tls

MAX_BYTES = 256 * 1024
FIELDS = {"label", "icon", "media_type", "summary", "path", "add", "search", "views", "image_hosts"}
VIEW_FIELDS = {"id", "label", "kind"}
VIEW_ID = re.compile(r"^[a-z][a-z0-9-]{1,23}$")
PATH = re.compile(r"^/[A-Za-z0-9/_.-]{0,80}$")
HOST = re.compile(r"^(?=.{4,100}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$")
WORDS = re.compile(r"^[^<>`\r\n]{1,30}$")
KINDS = ("items", "groups")
MAX_VIEWS = 6
MAX_HOSTS = 8
CONTENT_KINDS = ("ebook", "audiobook", "music", "radio")
MAGNET = re.compile(r"^magnet:\?xt=urn:btih:[0-9a-fA-F]{40}(&[A-Za-z0-9_.%:/+=~,-]+)*$")


def problems(d, icons=None, media_ids=()):
    """What is wrong with a manifest's `discover`, as plain sentences; an empty list when it is fine."""
    if not isinstance(d, dict):
        return ["discover must be an object with label, path and views"]
    out = []
    for k in sorted(set(d) - FIELDS):
        out.append(f"discover: unknown field {k}")
    if not (isinstance(d.get("label"), str) and WORDS.match(d["label"].strip())):
        out.append("discover: label must be words of up to 30 characters")
    if "icon" in d and not (isinstance(d["icon"], str) and (icons is None or d["icon"] in icons)):
        out.append("discover: icon must be the name of one icon in Starboard's set, such as headphones")
    if "media_type" in d and not (isinstance(d["media_type"], str) and (not media_ids or d["media_type"] in media_ids)):
        out.append("discover: media_type must be one of Starboard's media types, such as audiobooks")
    if "summary" in d and not (isinstance(d["summary"], str) and 0 < len(d["summary"]) <= 160 and not re.search(r"[<>`\r\n]", d["summary"])):
        out.append("discover: summary must be a sentence of up to 160 characters")
    for key in ("path", "add"):
        if key in d or key == "path":
            if not (isinstance(d.get(key), str) and PATH.match(d[key])):
                out.append(f"discover: {key} must be a path on the plug-in, such as /discover")
    if "search" in d and not isinstance(d["search"], bool):
        out.append("discover: search must be true or false")
    views = d.get("views")
    if not (isinstance(views, list) and 1 <= len(views) <= MAX_VIEWS):
        out.append(f"discover: views must list one to {MAX_VIEWS} views")
    else:
        seen = set()
        for n, v in enumerate(views, 1):
            at = f"discover, view {n}"
            if not isinstance(v, dict):
                out.append(f"{at}: must be an object with id, label and kind")
                continue
            for k in sorted(set(v) - VIEW_FIELDS):
                out.append(f"{at}: unknown field {k}")
            if not (isinstance(v.get("id"), str) and VIEW_ID.match(v["id"])) or v.get("id") in seen:
                out.append(f"{at}: id must be 2 to 24 lower case letters, numbers or hyphens, starting with a letter, and not repeated")
            seen.add(v.get("id"))
            if not (isinstance(v.get("label"), str) and WORDS.match(v["label"].strip())):
                out.append(f"{at}: label must be words of up to 30 characters")
            if v.get("kind") not in KINDS:
                out.append(f"{at}: kind must be items or groups")
    hosts = d.get("image_hosts", [])
    if not (isinstance(hosts, list) and len(hosts) <= MAX_HOSTS and all(isinstance(h, str) and HOST.match(h) for h in hosts)):
        out.append(f"discover: image_hosts must list up to {MAX_HOSTS} host names, such as covers.example.com")
    return out


def _manifest(data_dir, pid):
    from . import plugins_admin
    m = plugins_admin._read_kept(os.path.join(plugins_admin.folder(data_dir, pid), "manifest.json"), {}) or {}
    return m if isinstance(m, dict) else {}


def pages(data_dir):
    """The Discover pages of plug-ins that are turned on: [{plugin, name, label, icon, summary, search, views}]."""
    from . import plugins, plugins_admin
    icons, out = plugins.icon_names(), []
    for p in plugins_admin.basics(data_dir):
        if p["state"] != "enabled":
            continue
        m = _manifest(data_dir, p["id"])
        d = m.get("discover")
        if not m.get("containers") or problems(d, icons):
            continue
        out.append({"plugin": p["id"], "name": str(m.get("name") or p["id"])[:40], "label": d["label"].strip(), "icon": d.get("icon") or "compass",
                    "summary": str(d.get("summary") or ""), "search": bool(d.get("search")), "media_type": d.get("media_type") or "",
                    "views": [{"id": v["id"], "label": v["label"].strip(), "kind": v["kind"]} for v in d["views"]]})
    return out


def _one(data_dir, pid):
    for p in pages(data_dir):
        if p["plugin"] == pid:
            return p, _manifest(data_dir, pid)
    raise LookupError("That page is not there. Check that the plug-in is turned on in Settings, Plug-ins")


def _ask(data_dir, pid, m, path, body, opener=None):
    from . import plugin_cards, plugins_admin
    try:
        with open(f"{plugins_admin.folder(data_dir, pid)}/key", encoding="utf-8") as f:
            key = f.read().strip()
    except OSError:
        key = ""
    main = m["containers"][0]
    req = urllib.request.Request(f"http://{plugin_cards._host(pid, main)}:{int(main.get('port') or 80)}{path}", data=json.dumps(body).encode(),
                                 method="POST", headers={"Accept": "application/json", "Content-Type": "application/json", "User-Agent": "Starboard",
                                                         "X-Api-Key": key})
    name = m.get("name", pid)
    try:
        with (opener or tls.opener()).open(req, timeout=30) as r:  # the plug-in's own container  # nosec B310
            raw = r.read(MAX_BYTES + 1)
    except urllib.error.HTTPError as e:
        try:
            said = (json.loads(e.read(4096) or b"{}") or {}).get("error")
        except ValueError:
            said = None
        raise ValueError(_t(said, 200) or f"{name} answered {e.code}") from None
    except OSError as e:
        late = isinstance(getattr(e, "reason", e), TimeoutError)
        raise ValueError(f"{name} did not answer within 30 seconds" if late else f"Starboard could not reach {name}. Check that it is turned on in Settings, Plug-ins") from None
    if len(raw) > MAX_BYTES:
        raise ValueError("The answer is too large")
    try:
        got = json.loads(raw)
    except ValueError:
        raise ValueError(f"{name} did not answer in the way Starboard expects") from None
    if not isinstance(got, dict):
        raise ValueError(f"{name} did not answer in the way Starboard expects")
    return got


def _t(v, limit):
    return " ".join(str(v or "").split())[:limit]


def _n(v, top=10_000_000):
    try:
        return max(0, min(int(v), top))
    except (TypeError, ValueError):
        return 0


def _url(v):
    v = str(v or "")
    return v if v.startswith(("https://", "http://")) and len(v) < 800 and not re.search(r"\s", v) else ""


def image_allowed(manifest, url):
    """A cover may come only from a host the plug-in's manifest names, over https."""
    try:
        u = urllib.parse.urlsplit(url)
    except ValueError:
        return False
    hosts = (manifest.get("discover") or {}).get("image_hosts") or []
    return u.scheme == "https" and not (u.username or u.password) and (u.hostname or "").lower() in hosts and u.port in (None, 443)


def clean_view(pid, manifest, got):
    """The plug-in's answer reduced to what the page draws."""
    out = {"page": max(1, _n(got.get("page"), 100000)), "pages": max(1, _n(got.get("pages"), 100000)), "total": _n(got.get("total")),
           "note": _t(got.get("note"), 200)}
    if got.get("kind") == "entries":
        out["kind"] = "entries"
        out["entries"] = [{"key": _t(e.get("key"), 200), "label": _t(e.get("label") or e.get("key"), 200), "count": _n(e.get("count"))}
                          for e in (got.get("entries") or [])[:200] if isinstance(e, dict) and e.get("key")]
        return out
    out["kind"] = "items"
    items = []
    for i in (got.get("items") or [])[:100]:
        if not isinstance(i, dict) or not i.get("id") or not i.get("title"):
            continue
        img = str(i.get("image") or "")
        items.append({"id": _t(i["id"], 60), "title": _t(i["title"], 200), "detail": _t(i.get("detail"), 200), "extra": _t(i.get("extra"), 200),
                      "image": f"/api/plugin-discover/{pid}/image?src={urllib.parse.quote(img, safe='')}" if img and image_allowed(manifest, img) else "",
                      "link": _url(i.get("link")), "categories": [_t(c, 30) for c in (i.get("categories") or [])[:4] if isinstance(c, str)],
                      "language": _t(i.get("language"), 30), "has_link": bool(i.get("has_link", True))})
    out["items"] = items
    return out


def view(data_dir, pid, body, opener=None):
    page, m = _one(data_dir, pid)
    known = {v["id"]: v for v in page["views"]}
    want = _t(body.get("view"), 24) or page["views"][0]["id"]
    if want != "search" and want not in known:
        raise ValueError("Choose a view from the list")
    if want == "search" and not page["search"]:
        raise ValueError("This page has no search")
    ask = {"view": want, "q": _t(body.get("q"), 100), "key": _t(body.get("key"), 200), "page": max(1, _n(body.get("page"), 100000) or 1)}
    return clean_view(pid, m, _ask(data_dir, pid, m, m["discover"]["path"], ask, opener))


def add_link(data_dir, pid, item_id, opener=None):
    """What Add sends to Reelix: {title, link, categories, content_kind}, from the plug-in's own add path."""
    page, m = _one(data_dir, pid)
    path = m["discover"].get("add")
    if not path:
        raise ValueError("This page cannot add anything")
    got = _ask(data_dir, pid, m, path, {"id": _t(item_id, 60)}, opener)
    link = str(got.get("magnet") or "")
    if not MAGNET.match(link) or len(link) > 3000:
        raise ValueError("The plug-in gave no link Starboard can use")
    kind = got.get("content_kind")
    cats = [c for c in (got.get("categories") or [])[:20] if isinstance(c, int) and not isinstance(c, bool) and 0 < c < 1_000_000]
    return {"title": _t(got.get("title"), 300) or "Download", "link": link, "categories": cats, "content_kind": kind if kind in CONTENT_KINDS else ""}


def pick_site(sites):
    """The Reelix site a raw magnet grab is filed under: its own AudioBookBay when it has one, else the first enabled torrent site."""
    live = [s for s in sites or [] if isinstance(s, dict) and s.get("enabled", True) and s.get("id") is not None]
    torrent = [s for s in live if str(s.get("protocol") or "torrent") != "usenet"]
    named = [s for s in torrent if "audiobookbay" in f"{s.get('name', '')} {s.get('implementation', '')}".lower()]
    return (named or torrent or [None])[0]


def add(data_dir, services, pid, item_id, opener=None):
    """Asks the plug-in for the link, then grabs it through Reelix (a raw grab with a magnet), as an audiobook when the plug-in says so."""
    from . import reelix_search
    got = add_link(data_dir, pid, item_id, opener)
    reelix = reelix_search._reelix(services)
    try:
        site = pick_site(reelix_search.services._api(reelix, "/indexers"))
    except reelix_search.services.ServiceError as e:
        raise ValueError(f"Reelix did not list its sites: {e}") from None
    if not site:
        raise ValueError("Reelix has no site turned on to file this under. Turn one on in Settings, Reelix, Sites")
    body = {"guid": got["link"][:200], "indexer_id": int(site["id"]), "download_url": got["link"], "title": got["title"]}
    if got["categories"]:
        body["categories"] = got["categories"]
    if got["content_kind"]:
        body["content_kind"] = got["content_kind"]
    try:
        out = reelix_search.services._api(reelix, "/releases/grab", method="POST", body=body, timeout=60) or {}
    except reelix_search.services.ServiceError as e:
        raise ValueError(f"Reelix did not get it: {e}") from None
    reelix_search.services.forget("queue")
    client = out.get("download_client") or "the download app"
    return {"done": f"Sent to {client}", "title": got["title"], "client": client}
