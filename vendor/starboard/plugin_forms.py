"""Plug-in settings and form pages in the shared settings schema (plug-in API 1.32, capability settings-schema, DASH-858).

A plug-in describes its own settings; Starboard checks every value with the one validator (settings_schema.clean) and
draws them with the one renderer (web/js/settings-schema.js on the design system's settings-form). Two ways in:

- The manifest's `settings` list may use the shared field properties (help, advanced, show_if, needs_restart, test,
  pattern, max_length, cost, gate, confirm, columns, max_items, rights, noun, decimal) and the new kinds (choices,
  pairs, window, order, people). Starboard then draws the plug-in's settings as one schema page, "settings".
- A custom page (a setting of type custom) may answer {"type": "form", "title", "schema": {...}, "values": {...}}.
  Starboard draws the form and sends a save to the plug-in only after settings_schema.clean passed it.

Security (control plan, platform.md 4a):
- Text only: every label, hint and choice is one line without < or > (settings_schema), drawn as text.
- help names a help topic or one https address on a public site, with no user name or password in it.
- The gate is raised, never lowered: every secret and address is at least "password", whatever the plug-in says, and
  "app-admin" (Reelix's own sign-in) is not for plug-ins.
- A secret is never sent to the browser, and never back to the plug-in's page on GET: a form's secrets are kept by
  Starboard in the plug-in's settings.json, under the page's key, as the manifest's secrets are.
- A form's save is checked against the schema the person saw: the page sends back the SHA-256 fingerprint it was given,
  Starboard asks the plug-in again, and refuses the save if the schema changed. Nothing is kept between requests.
- Limits: 200 fields, 20 groups, 64 KB of schema; a pattern is short and has no nested repeats (no slow matching).

The `schedule`, `folder` and `switch` settings stay on the older route and renderer: their saved shape is the one jobs
and needs_plugins read (API 1.14 and 1.21), and a folder is chosen inside what the plug-in mounts (API 1.3).
"""
import hashlib
import json
import os
import re
import urllib.parse

from . import settings_schema

MAX_FIELDS, MAX_GROUPS, MAX_SCHEMA_BYTES = 200, 20, 64 * 1024
MAX_PATTERN = 120
NEW_KINDS = ("choices", "pairs", "window", "order", "people")
# The shared field properties a manifest setting may use from API 1.32, besides the older ones.
NEW_PROPS = {"help", "advanced", "show_if", "needs_restart", "test", "pattern", "max_length", "cost", "gate", "confirm",
             "columns", "max_items", "rights", "noun", "decimal"}
OLD_ROUTE_TYPES = ("schedule", "custom", "folder")  # drawn and saved as before, beside the schema form (folder: its own picker)
TOPIC = re.compile(r"^[a-z0-9][a-z0-9-]{0,60}$")
# A repeat applied to a group that itself repeats, such as (a+)+ or (a|aa)*: the shape of slow (catastrophic) matching.
NESTED = re.compile(r"\([^()]*[*+}][^()]*\)\s*[*+{]|\([^()]*\|[^()]*\)\s*[*+{]")
SAVE_WORDS = "This page changed since you opened it, so nothing was saved. Open it again to change it"


class Changed(ValueError):
    """The form changed between drawing and saving (409)."""


# Checks --------------------------------------------------------------------------------------------------------

def help_problem(value):
    """Why a help value is not allowed, in words, or ''. A topic name in the plug-in's own help, or one https address
    on a public site, with no user name or password, shown in full and opened in a new tab."""
    if not isinstance(value, str) or not value or len(value) > 300:
        return "help must be a help topic name or one https address"
    if TOPIC.match(value):
        return ""
    from . import plugin_fetch
    parts = urllib.parse.urlsplit(value)
    if parts.scheme != "https":
        return "help must be a help topic name or an https address"
    if parts.username or parts.password or "@" in parts.netloc:
        return "help must not hold a user name or password"
    host = (parts.hostname or "").rstrip(".")
    if parts.port or plugin_fetch.host_problem(host):
        return "help must be an address on a public site, not a computer at home or a number address"
    if re.search(r"[\s<>\"'`]", value):
        return "help must be one address with no spaces"
    return ""


def pattern_problem(value):
    if not isinstance(value, str) or not value or len(value) > MAX_PATTERN:
        return f"pattern must be up to {MAX_PATTERN} characters"
    if NESTED.search(value) or re.search(r"\\\d", value):
        return "pattern must not repeat a group that itself repeats, or refer back to a group"
    return ""


def _walk(schema):
    for g in schema.get("groups") or []:
        if isinstance(g, dict):
            for f in g.get("fields") or []:
                if isinstance(f, dict):
                    yield g, f


def _plugin_problems(schema):
    """What the shared checker does not know: the rules for a schema that came from a plug-in."""
    out = []
    try:
        size = len(json.dumps(schema, separators=(",", ":")).encode())
    except (TypeError, ValueError):
        return ["the schema must be plain JSON"]
    if size > MAX_SCHEMA_BYTES:
        out.append(f"the schema is {size // 1024} KB; the most is {MAX_SCHEMA_BYTES // 1024} KB")
    groups = schema.get("groups") if isinstance(schema.get("groups"), list) else []
    if len(groups) > MAX_GROUPS:
        out.append(f"the schema has {len(groups)} groups; the most is {MAX_GROUPS}")
    fields = list(_walk(schema))
    if len(fields) > MAX_FIELDS:
        out.append(f"the schema has {len(fields)} fields; the most is {MAX_FIELDS}")
    for k in ("levels", "scope", "app"):
        if k in schema:
            out.append(f"{k} is for Starboard's own pages, not a plug-in's")
    if schema.get("gate") == "app-admin":
        out.append("gate app-admin is for Starboard's own pages; use password")
    if "help" in schema and help_problem(schema["help"]):
        out.append(help_problem(schema["help"]))
    for g in groups:
        if isinstance(g, dict) and isinstance(g.get("preview"), dict) and g["preview"].get("kind") == "custom":
            out.append(f"group {g.get('id')}: a custom preview is for Starboard's own pages")
    for _, f in fields:
        key = f.get("key")
        if f.get("gate") == "app-admin":
            out.append(f"{key}: gate app-admin is for Starboard's own pages; use password")
        if "help" in f and help_problem(f["help"]):
            out.append(f"{key}: {help_problem(f['help'])}")
        if "pattern" in f and pattern_problem(f["pattern"]):
            out.append(f"{key}: {pattern_problem(f['pattern'])}")
        if "inherits" in f:
            out.append(f"{key}: inherits is for Starboard's own pages")
        if f.get("kind") == "custom":
            out.append(f"{key}: kind custom is a page of its own, not a field in a form")
    return out


def check(schema):
    """The schema in its one form, or settings_schema.SchemaError with every problem: the shared checks and the plug-in
    rules. Every secret and address comes back gated "password" (settings_schema raises it)."""
    if not isinstance(schema, dict):
        raise settings_schema.SchemaError(["A settings schema is an object"])
    problems = _plugin_problems(schema)
    try:
        out = settings_schema.check(schema)
    except settings_schema.SchemaError as e:
        problems = e.problems + problems
        out = None
    if problems:
        raise settings_schema.SchemaError(problems[:20])
    return out


def fingerprint(schema):
    return hashlib.sha256(json.dumps(schema, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


# The manifest's settings as one schema page -----------------------------------------------------------------------

def uses_schema(manifest):
    """True when the plug-in asks for the shared settings form: it names the capability, or a setting uses a property or
    kind that only the shared form has."""
    caps = manifest.get("capabilities") if isinstance(manifest.get("capabilities"), dict) else {}
    named = [n for k in ("needs", "uses") for n in (caps.get(k) or []) if isinstance(n, str)]
    if "settings-schema" in named:
        return True
    return any(isinstance(s, dict) and (s.get("type") in NEW_KINDS or set(s) & NEW_PROPS) for s in manifest.get("settings") or [])


def on_form(manifest, s):
    """True for a manifest setting drawn on the shared form (not a custom page, a schedule or the on and off switch)."""
    return isinstance(s, dict) and s.get("type") not in OLD_ROUTE_TYPES and s.get("key") != manifest.get("switch")


def manifest_schema(manifest):
    """The manifest's settings as a shared schema (not yet checked): one group for each `group`, in order of first use,
    the ungrouped ones in Settings."""
    groups, order = {}, []
    for s in manifest.get("settings") or []:
        if not on_form(manifest, s):
            continue
        title = s.get("group") or "Settings"
        if title not in groups:
            groups[title] = {"id": f"group-{len(order) + 1}", "title": title, "fields": []}
            order.append(title)
        f = {k: v for k, v in s.items() if k not in ("type", "group", "restart", "item")}
        f["kind"] = s.get("type")
        if s.get("restart") is True and "needs_restart" not in f:
            f["needs_restart"] = "app"
        groups[title]["fields"].append(f)
    return {"schema": 1, "id": "plugin.settings", "title": "Settings", "gate": "none", "groups": [groups[t] for t in order]}


def manifest_problems(manifest):
    """Problems with a manifest whose settings use the shared form, for the manifest check (plugins.check)."""
    schema = manifest_schema(manifest)
    if not schema["groups"]:
        return []
    out = []
    try:
        check(schema)
    except settings_schema.SchemaError as e:
        out += [f"settings: {p}" for p in e.problems]
    actions = {a.get("id") for a in manifest.get("actions") or [] if isinstance(a, dict) and a.get("id")}
    for _, f in _walk(schema):
        if "test" in f and f["test"] not in actions:
            out.append(f"settings: {f.get('key')}: test must name one of the plug-in's actions by its id")
    return out


# The adapters, in the shape settings_pages.act uses ---------------------------------------------------------------

class _Plugin:
    PAGES = ()

    def __init__(self, data_dir, pid):
        from . import plugins_admin
        self.data_dir, self.pid = data_dir, pid
        self.where = plugins_admin.folder(data_dir, pid)
        self.manifest = plugins_admin._read(os.path.join(self.where, "manifest.json"), {}) or {}
        if not self.manifest:
            raise LookupError("No plug-in with that id")
        self.name = self.manifest.get("name", pid)

    def session(self, handler, body):
        import contextlib
        return contextlib.nullcontext(body)

    def _values(self):
        from . import plugins_admin
        return plugins_admin._read(os.path.join(self.where, "settings.json"), {}) or {}

    def _save(self, values):
        from . import api_v1, plugins_admin
        plugins_admin._write(os.path.join(self.where, "settings.json"), values)
        return api_v1


class ManifestSettings(_Plugin):
    """The manifest's settings, drawn on the shared form."""
    PAGES = ("settings",)

    def __init__(self, data_dir, pid):
        super().__init__(data_dir, pid)
        if not uses_schema(self.manifest) or not manifest_schema(self.manifest)["groups"]:
            raise LookupError("This plug-in's settings are not on the shared form")

    def schema(self, page, current):
        return manifest_schema(self.manifest)

    def read(self, ctx, page):
        values = self._values()
        keys = {s["key"] for s in self.manifest.get("settings") or [] if on_form(self.manifest, s)}
        return {k: v for k, v in values.items() if k in keys}, {}

    def write(self, ctx, page, changes, current):
        from . import plugin_life, plugins
        by_key = {s["key"]: s for s in self.manifest.get("settings") or [] if isinstance(s, dict)}
        for k, v in changes.items():  # the checks the shared validator does not make for a plug-in
            t = by_key[k].get("type")
            if t == "address" and v:
                from . import outside
                outside.check_url(v if "://" in v else f"http://{v}")
            if t == "folder" and v:
                inside = plugins.media_mounts(self.manifest)
                v = v.rstrip("/") or "/"
                if ".." in v.split("/") or not any(v == top or v.startswith(top + "/") for top in inside):
                    raise ValueError(f"{by_key[k]['label']}: choose a folder inside {', '.join(inside) or 'the media folder'}")
                changes[k] = v
        values = self._values()
        from . import plugin_app_ops
        sealed_keys = plugin_app_ops.sealed_settings(self.pid)
        for k, v in changes.items():
            if v is None:
                values.pop(k, None)
            elif k in sealed_keys:  # API 1.36 (DASH-886): an app's password, kept encrypted; empty keeps the one there is
                if v != "":
                    from . import sealed
                    values[k] = sealed.seal(self.data_dir, self.pid, k, v)
            else:
                values[k] = v
        api_v1 = self._save(values)
        api_v1.audit(self.data_dir, "plugin_settings", plugin=self.pid, keys=sorted(changes))
        if not plugin_life.missing_settings(self.manifest, values):
            plugin_life.mark_set_up(self.data_dir, self.pid)
        return [f"{self.name}: saved {', '.join(by_key[k]['label'] for k in changes)}"]

    def test(self, ctx, page, values):
        """A field's test runs the plug-in action it names, with the values on the form (its own secrets included)."""
        from . import plugin_cards
        name = test_name(manifest_schema(self.manifest), ctx)
        if not name:
            raise ValueError("This page has nothing to test")
        return plugin_cards.test(self.data_dir, self.pid, name, values)


def test_name(schema, body):
    """The test of the first field sent that has one, else of its group."""
    sent = set(((body or {}).get("values") or {}) if isinstance((body or {}).get("values"), dict) else {})
    for g, f in _walk(schema):
        if f.get("key") in sent and (f.get("test") or g.get("test")):
            return f.get("test") or g.get("test")
    return None


class FormPage(_Plugin):
    """A custom page that answered {"type": "form"}: asked again for each request, never kept."""

    def __init__(self, data_dir, pid, key):
        from . import plugin_custom
        super().__init__(data_dir, pid)
        self.m, self.s = plugin_custom._setting(data_dir, pid, key)
        self.key = key
        self.PAGES = (key,)
        self._got = None

    def _ask(self, body=None):
        from . import plugin_custom
        got = plugin_custom.ask(self.data_dir, self.pid, self.m, self.s, body)
        if got.get("type") != "form" or not isinstance(got.get("schema"), dict):
            raise LookupError(f"{self.name}'s page is not a form")
        return got

    def form(self):
        if self._got is None:
            self._got = self._ask()
        return self._got

    def raw_schema(self):
        return self.form()["schema"]

    def schema(self, page, current):
        return self.raw_schema()

    def _secret_keys(self):
        return {f.get("key") for _, f in _walk(self.raw_schema()) if f.get("kind") == "secret"}

    def read(self, ctx, page):
        secrets = self._secret_keys()
        given = self.form().get("values") if isinstance(self.form().get("values"), dict) else {}
        values = {k: v for k, v in given.items() if k not in secrets}  # a secret from the plug-in is never drawn
        kept = self._values().get(self.key)
        kept = kept if isinstance(kept, dict) else {}
        values.update({k: kept[k] for k in secrets if kept.get(k)})
        return values, {}

    def write(self, ctx, page, changes, current):
        from . import api_v1
        secrets = self._secret_keys()
        plain = {k: v for k, v in changes.items() if k not in secrets}
        said = ""
        if plain:
            from . import plugin_custom
            got = plugin_custom.ask(self.data_dir, self.pid, self.m, self.s, {"action": "save", "values": plain})
            said = str(got.get("said") or "")[:160] if isinstance(got, dict) else ""
        if secrets & set(changes):
            values = self._values()
            kept = values.get(self.key) if isinstance(values.get(self.key), dict) else {}
            for k in secrets & set(changes):
                if changes[k] is None:
                    kept.pop(k, None)
                else:
                    kept[k] = changes[k]
            values[self.key] = kept
            self._save(values)
        self._got = None  # read again after the save
        api_v1.audit(self.data_dir, "plugin_form", plugin=self.pid, page=self.key, keys=sorted(changes))
        return [said or f"{self.name}: saved"]

    def test(self, ctx, page, values):
        name = test_name(self.raw_schema(), ctx)
        if not name:
            raise ValueError("This page has nothing to test")
        from . import plugin_custom
        got = plugin_custom.ask(self.data_dir, self.pid, self.m, self.s, {"action": "test", "test": name, "values": values})
        return {"ok": got.get("ok") is True, "message": str(got.get("message") or got.get("said") or "")[:200]}


def adapter(data_dir, pid, page):
    return ManifestSettings(data_dir, pid) if page == "settings" else FormPage(data_dir, pid, page)


def act(handler, mod, page, action, body):
    """open, save or test one plug-in page through the shared route's steps, with the form's fingerprint: given on
    open, and checked before a save or test is let through."""
    from . import settings_pages
    if isinstance(mod, FormPage):
        if action != "open" and body.get("fingerprint") != fingerprint(mod.raw_schema()):
            raise settings_pages.Refused(409, SAVE_WORDS, reason="changed")
    try:
        out = settings_pages.act(handler, mod, page, action, body, check=check)
    except settings_schema.SchemaError as e:  # the plug-in's own form is wrong: said as the plug-in's, not Starboard's
        raise ValueError(f"{mod.name}'s page could not be drawn: {e.problems[0]}") from None
    if isinstance(mod, FormPage) and "schema" in out:
        out["fingerprint"] = fingerprint(mod.raw_schema())
        out["title"] = str(mod.form().get("title") or mod.s.get("label") or "")[:80]
    return out
