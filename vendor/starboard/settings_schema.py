"""The shared settings model (DASH-856, issue 584): one checker for every settings schema, and the one validator for
the values a settings page sends.

A schema is plain data (design system DESIGN-SYSTEM.md 9.1 and 9.2, and the control plan's platform.md, section 2):

    {"schema": 1, "id": "reelix.files", "title": "Files", "about": "...", "help": "topic", "app": "Reelix",
     "gate": "none", "levels": [...], "scope": "level id", "preview": {...},
     "groups": [{"id": "moving", "title": "...", "about": "...", "save": "now" | "group", "advanced": false,
                 "test": "connection", "preview": {...},
                 "fields": [{"key": "import_mode", "kind": "choice", "label": "...", "hint": "...", ...}]}]}

Three functions, as the plan names them:

- check(schema) gives the schema back in its one form (old kind names read as the new ones, the save mode and the
  password gate of each group and field filled in), or raises SchemaError with every problem found.
- view(schema, values, about=None) gives what a page draws: the values, with a secret only ever as {"set": true or
  false}, and for each field its origin, inherited value, unavailable reason or the app that owns it elsewhere.
- clean(schema, values, current=None) checks what a page sent and gives the values to save. A secret left as it was
  keeps the one saved. Errors are one list of {key, message}, in one set of words, raised as Invalid.

Nothing here is kept in memory: a schema is read from disk for each request and freed (lightweight first).
"""
import copy
import re

KINDS = ("switch", "choice", "choices", "text", "number", "address", "secret", "list", "pairs", "folder", "schedule",
         "time", "window", "order", "people", "custom")
# Old names, still read, so nothing published breaks: Reelix's forms and schema, and plug-in manifests.
OLD_KINDS = {"bool": "switch", "select": "choice", "multi_select": "choices", "optional_number": "number", "url": "address",
             "path": "folder"}
# A group with any of these saves as a whole with Save changes; a group of choices only saves each change at once (9.1, 3).
FORM_KINDS = ("text", "number", "address", "list", "pairs", "people")
GATES = ("none", "password", "app-admin")
# The owner, 19 December 2026: the password again for risky changes only: secrets, network and address changes, restores and
# deletes. Every secret and every address is gated at least "password" whatever the schema says, and so is a field the
# schema marks risky. A schema can raise a gate, never lower one.
RISKY_KINDS = ("secret", "address")
PREVIEW_KINDS = ("stage", "text", "custom")
SCHEDULE_EVERY = ("hour", "day", "week", "month")
ID = re.compile(r"^[a-z][a-z0-9_-]{0,47}$")
SCHEMA_ID = re.compile(r"^[a-z][a-z0-9_-]{0,47}(\.[a-z][a-z0-9_-]{0,47}){0,2}$")
KEY = re.compile(r"^[A-Za-z][A-Za-z0-9_.-]{0,63}$")
TIME = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
# One run of host characters (dots included), then an optional port and path: no nested or overlapping repeats, so a
# long hostile string fails in one pass (CodeQL py/redos, alert 94). The length is also bounded before it is matched.
ADDRESS = re.compile(r"^(?:https?://)?[A-Za-z0-9._~%-]{1,253}(?::\d{1,5})?(?:/\S*)?$")
ADDRESS_MAX = 2000
SECRET_MASKS = ("", "********")  # what older pages sent back for "keep it"; both keep the saved secret
FIELD_PROPS = {"key", "kind", "label", "hint", "help", "required", "default", "min", "max", "pattern", "max_length", "unit",
               "choices", "advanced", "show_if", "needs_restart", "gate", "test", "cost", "risky", "inherits", "confirm",
               "columns", "noun", "rights", "people", "max_items", "decimal", "keep_current"}
GROUP_PROPS = {"id", "title", "about", "save", "advanced", "test", "preview", "fields"}
SCHEMA_PROPS = {"schema", "id", "title", "about", "help", "app", "gate", "levels", "scope", "preview", "groups"}


class SchemaError(ValueError):
    """A schema that is not well formed; .problems lists each one in words."""

    def __init__(self, problems):
        super().__init__("; ".join(problems))
        self.problems = problems


class Invalid(ValueError):
    """Values a page sent that cannot be saved; .errors is [{key, message}], one for each field."""

    def __init__(self, errors):
        super().__init__(errors[0]["message"] if errors else "Check the settings")
        self.errors = errors


def _text(value, most=300):
    return isinstance(value, str) and 0 < len(value.strip()) <= most and not re.search(r"[\r\n<>]", value)


def _gate_floor(f):
    return "password" if f["kind"] in RISKY_KINDS or f.get("risky") else "none"


def _raise_gate(asked, floor):
    """The stronger of the two. app-admin (the app's own admin sign-in for one change) counts as a gate too."""
    if asked in ("password", "app-admin"):
        return asked
    return floor


def check(schema):
    """The schema in its one form, or SchemaError with every problem."""
    out, problems = copy.deepcopy(schema), []
    if not isinstance(out, dict):
        raise SchemaError(["A settings schema is an object"])
    say = problems.append
    for k in sorted(set(out) - SCHEMA_PROPS):
        say(f"{k} is not part of a settings schema")
    if out.get("schema") != 1:
        say("schema must be 1")
    if not SCHEMA_ID.match(str(out.get("id", ""))):
        say("id must be short lower-case words joined by dots, such as reelix.files")
    if not _text(out.get("title"), 80):
        say("title must be one line of up to 80 characters")
    for k in ("about", "help", "app"):
        if k in out and not _text(out[k], 300):
            say(f"{k} must be one line of text")
    page_gate = out.setdefault("gate", "none")
    if page_gate not in GATES:
        say(f"gate must be one of {', '.join(GATES)}")
    levels = out.get("levels")
    level_ids = []
    if levels is not None:
        if not isinstance(levels, list) or not levels:
            say("levels must be a list of levels, the widest first")
        else:
            for i, lv in enumerate(levels):
                if not (isinstance(lv, dict) and ID.match(str(lv.get("id", ""))) and _text(lv.get("label"), 60)
                        and set(lv) <= {"id", "label", "label_one", "min_members"}):
                    say(f"levels[{i}] needs an id and a label (and may have label_one and min_members)")
                    continue
                if "label_one" in lv and not _text(lv["label_one"], 60):
                    say(f"levels[{i}].label_one must be one line")
                if "min_members" in lv and not (isinstance(lv["min_members"], int) and lv["min_members"] >= 0):
                    say(f"levels[{i}].min_members must be a whole number")
                level_ids.append(lv["id"])
        if out.get("scope") not in level_ids:
            say("scope must name one of the levels: the level this page changes")
    elif "scope" in out:
        say("scope needs levels")
    if "preview" in out:
        _check_preview(out["preview"], "preview", say)
    groups = out.get("groups")
    if not isinstance(groups, list) or not groups:
        say("groups must be a list with at least one group")
        groups = []
    seen_groups, seen_keys = set(), {}
    for gi, g in enumerate(groups):
        where = f"groups[{gi}]"
        if not isinstance(g, dict):
            say(f"{where} must be an object")
            continue
        for k in sorted(set(g) - GROUP_PROPS):
            say(f"{where}: {k} is not part of a group")
        if not ID.match(str(g.get("id", ""))) or g.get("id") in seen_groups:
            say(f"{where}: id must be a short lower-case name, used once")
        seen_groups.add(g.get("id"))
        if not _text(g.get("title"), 80):
            say(f"{where}: title must be one line of up to 80 characters")
        if "about" in g and not _text(g["about"], 300):
            say(f"{where}: about must be one line of text")
        if "advanced" in g and not isinstance(g["advanced"], bool):
            say(f"{where}: advanced must be true or false")
        if "test" in g and not (isinstance(g["test"], str) and ID.match(g["test"])):
            say(f"{where}: test must be connection or an action name")
        if "preview" in g:
            _check_preview(g["preview"], f"{where}.preview", say)
        fields = g.get("fields")
        if not isinstance(fields, list) or not fields:
            say(f"{where}: fields must be a list with at least one field")
            continue
        for fi, f in enumerate(fields):
            _check_field(f, f"{where}.fields[{fi}]", say, seen_keys, g.get("id"), page_gate, bool(level_ids))
        kinds = {f.get("kind") for f in fields if isinstance(f, dict)}
        mode = "group" if kinds & set(FORM_KINDS) else "now"
        if "save" in g and g["save"] not in ("now", "group"):
            say(f"{where}: save must be now or group")
        elif g.get("save") == "now" and mode == "group":
            say(f"{where}: a group with entered text saves with Save changes, so save cannot be now")
        g["save"] = g.get("save") or mode
    if problems:
        raise SchemaError(problems)
    return out


def _check_preview(p, where, say):
    if not (isinstance(p, dict) and p.get("kind") in PREVIEW_KINDS and isinstance(p.get("fields", []), list)
            and all(isinstance(k, str) for k in p.get("fields", [])) and set(p) <= {"kind", "fields"}):
        say(f"{where} must be {{kind: stage, text or custom, fields: [keys]}}")


def _check_field(f, where, say, seen, group_id, page_gate, has_levels):
    if not isinstance(f, dict):
        say(f"{where} must be an object")
        return
    for k in sorted(set(f) - FIELD_PROPS):
        say(f"{where}: {k} is not part of a field")
    key = f.get("key")
    if not isinstance(key, str) or not KEY.match(key):
        say(f"{where}: key must be a short name of letters, numbers, dots, dashes or lines")
    elif key in seen:
        say(f"{where}: key {key} is used twice on this page")
    else:
        seen[key] = group_id
    kind = OLD_KINDS.get(f.get("kind"), f.get("kind"))
    if f.get("kind") == "optional_number":
        f.setdefault("required", False)
    if kind not in KINDS:
        say(f"{where}: kind must be one of {', '.join(KINDS)}")
        return
    f["kind"] = kind
    if not _text(f.get("label"), 80):
        say(f"{where}: label must be one line of up to 80 characters")
    for k in ("hint", "cost", "unit", "help", "noun"):
        if k in f and f[k] is not None and not _text(f[k], 300):
            say(f"{where}: {k} must be one line of text")
    for k in ("required", "advanced", "risky", "inherits", "decimal", "keep_current"):
        if k in f and not isinstance(f[k], bool):
            say(f"{where}: {k} must be true or false")
    if "inherits" in f and not has_levels:
        say(f"{where}: inherits needs levels on the page")
    for k in ("min", "max"):
        if k in f and not (isinstance(f[k], (int, float)) and not isinstance(f[k], bool)):
            say(f"{where}: {k} must be a number")
    if isinstance(f.get("min"), (int, float)) and isinstance(f.get("max"), (int, float)) and f["min"] > f["max"]:
        say(f"{where}: min is more than max")
    for k in ("max_length", "max_items"):
        if k in f and not (isinstance(f[k], int) and not isinstance(f[k], bool) and f[k] > 0):
            say(f"{where}: {k} must be a whole number above 0")
    if "pattern" in f:
        try:
            re.compile(f["pattern"])
        except (re.error, TypeError):
            say(f"{where}: pattern is not a pattern that can be read")
    if kind in ("choice", "choices", "order") and ("choices" in f or kind != "order"):
        raw = f.get("choices")
        if not isinstance(raw, list) or not raw:
            say(f"{where}: choices must be a list")
        else:
            norm = []
            for c in raw:
                c = {"value": c, "label": c} if isinstance(c, str) else c
                if not (isinstance(c, dict) and isinstance(c.get("value"), str) and _text(c.get("label"), 120)
                        and set(c) <= {"value", "label", "hint"}):
                    say(f"{where}: each choice is a value or {{value, label, hint}} with a label of up to 120 characters")
                    break
                norm.append(c)
            f["choices"] = norm
            if len({c["value"] for c in norm}) != len(norm):
                say(f"{where}: a choice value is used twice")
    if kind == "pairs" and "columns" in f and not (isinstance(f["columns"], list) and len(f["columns"]) == 2
                                                    and all(_text(c, 40) for c in f["columns"])):
        say(f"{where}: columns names the two columns")
    if kind == "people" and not (isinstance(f.get("rights"), list) and f["rights"]
                                 and all(isinstance(r, dict) and ID.match(str(r.get("id", ""))) and _text(r.get("label"), 60) for r in f["rights"])):
        say(f"{where}: rights must be a list of {{id, label}}")
    restart = f.get("needs_restart", "none")
    f["needs_restart"] = "app" if restart is True else "none" if restart in (False, None) else restart
    if f["needs_restart"] not in ("app", "none"):
        say(f"{where}: needs_restart must be app or none")
    if "gate" in f and f["gate"] not in GATES:
        say(f"{where}: gate must be one of {', '.join(GATES)}")
    f["gate"] = _raise_gate(f.get("gate") if f.get("gate") not in (None, "none") else page_gate, _gate_floor(f))
    if "test" in f and not (isinstance(f["test"], str) and ID.match(f["test"])):
        say(f"{where}: test must be connection or an action name")
    if "confirm" in f:
        c = f["confirm"]
        if not (isinstance(c, dict) and _text(c.get("message"), 300) and _text(c.get("button"), 60) and set(c) <= {"message", "button"}):
            say(f"{where}: confirm needs the words said first (message) and the outcome button (button)")
        elif f["gate"] == "none":
            f["gate"] = "password"  # a change risky enough to confirm is risky enough to ask for the password
    show_if = f.get("show_if")
    if show_if is not None:
        if not (isinstance(show_if, dict) and isinstance(show_if.get("key"), str) and (("value" in show_if) ^ ("not" in show_if))
                and set(show_if) <= {"key", "value", "not"}):
            say(f"{where}: show_if is {{key, value}} or {{key, not}}")
        elif seen.get(show_if["key"]) != group_id or show_if["key"] == key:
            say(f"{where}: show_if must name a field before it in the same group")
    if "default" in f and kind not in ("secret", "custom"):
        try:
            _clean_one(f, f["default"], None)
        except ValueError as e:
            say(f"{where}: default is not a value this field takes ({e})")


# The values a page draws -----------------------------------------------------------------------------------------

def fields(schema):
    """Every field of a checked schema, with its group id, in page order."""
    return [(g["id"], f) for g in schema["groups"] for f in g["fields"]]


def view(schema, values, about=None):
    """What the page draws. values is what the app holds now; about is {key: {origin, inherited, unavailable,
    elsewhere}} from the adapter. A secret is never sent, only whether one is saved."""
    about = about or {}
    level_words = {lv["id"]: lv.get("label") for lv in schema.get("levels") or []}
    shown, meta = {}, {}
    for _, f in fields(schema):
        k = f["key"]
        v = (values or {}).get(k)
        if f["kind"] == "secret":
            shown[k] = {"set": bool(v.get("set") if isinstance(v, dict) else v)}
        elif f["kind"] != "custom":
            shown[k] = f.get("default") if v is None else v
        extra = {}
        a = about.get(k) or {}
        if a.get("origin"):
            extra["origin"] = {"level": a["origin"], "label": level_words.get(a["origin"], a["origin"])}
        if "inherited" in a and f["kind"] != "secret":
            extra["inherited"] = {"value": a["inherited"], "label": str(a.get("inherited_label") or a["inherited"])}
        if a.get("unavailable"):
            extra["unavailable"] = {"reason": str(a["unavailable"]), "link": a.get("link")}
        if a.get("elsewhere"):
            extra["elsewhere"] = {"app": str(a["elsewhere"]), "value": "" if f["kind"] == "secret" else a.get("value"), "link": a.get("link")}
        if extra:
            meta[k] = extra
    return {"schema": schema, "values": shown, "about": meta}


# The one validator ---------------------------------------------------------------------------------------------

def _lower(f):
    """The label inside a sentence: "Enter port", but "Enter PIN" and "Enter TheTVDB key" keep their capitals."""
    label = f["label"]
    return label if len(label) > 1 and (label[1].isupper() or label.split()[0][1:] != label.split()[0][1:].lower()) else label[0].lower() + label[1:]


def _need(f):
    return f"Enter {_lower(f)}"


def _clean_one(f, value, current):
    """One field's value, checked; raises ValueError with the words for the page."""
    kind, label = f["kind"], _lower(f)
    empty = value is None or value == "" or value == [] or value == {}
    if kind == "switch":
        if isinstance(value, bool):
            return value
        if value in ("true", "on", 1):
            return True
        if value in ("false", "off", 0, None):
            return False
        raise ValueError(f"Choose on or off for {label}")
    if empty and kind not in ("choice",):
        if f.get("required"):
            raise ValueError(_need(f) if kind in FORM_KINDS + ("folder", "time") else f"Choose {label}")
        return [] if kind in ("choices", "list", "pairs", "order") else None
    if kind == "choice":
        listed = [c["value"] for c in f.get("choices") or []]
        if value in listed or (f.get("keep_current") and value == current and value is not None):
            return value
        if empty and not f.get("required") and "" not in listed:
            return None
        raise ValueError(f"Choose one of the choices for {label}")
    if kind == "choices":
        listed = [c["value"] for c in f.get("choices") or []]
        if not isinstance(value, list) or any(v not in listed for v in value):
            raise ValueError(f"Choose from the choices for {label}")
        return [c for c in listed if c in value]
    if kind == "order":
        if not isinstance(value, list) or len(set(map(str, value))) != len(value):
            raise ValueError(f"Put each of {label} in order once")
        listed = [c["value"] for c in f.get("choices") or []]
        if listed and sorted(value) != sorted(listed):
            raise ValueError(f"Put each of {label} in order once")
        return value
    if kind == "number":
        try:
            n = float(value) if f.get("decimal") else int(str(value).strip())
        except (TypeError, ValueError):
            raise ValueError(f"Enter {label} as a {'number' if f.get('decimal') else 'whole number'}") from None
        if isinstance(value, bool):
            raise ValueError(f"Enter {label} as a number")
        lo, hi = f.get("min"), f.get("max")
        if (lo is not None and n < lo) or (hi is not None and n > hi):
            if lo is not None and hi is not None:
                raise ValueError(f"Enter {label} from {lo:g} to {hi:g}")
            raise ValueError(f"Enter {label} of {lo:g} or more" if lo is not None else f"Enter {label} of {hi:g} or less")
        return n
    if kind == "list":
        items = value if isinstance(value, list) else str(value).split(",")
        items = [str(x).strip() for x in items if str(x).strip()]
        most, longest = f.get("max_items", 100), f.get("max_length", 200)
        if len(items) > most or any(len(x) > longest or re.search(r"[\r\n,]", x) for x in items):
            raise ValueError(f"Enter {label} as short words with a comma between each, up to {most}")
        if f.get("pattern") and not all(re.fullmatch(f["pattern"], x) for x in items):
            raise ValueError(f"Enter {label} in the form the hint gives")
        return items
    if kind == "pairs":
        if not isinstance(value, list) or len(value) > f.get("max_items", 100):
            raise ValueError(f"Enter {label} as a list of names and values")
        out, keys = [], set()
        for p in value:
            if not isinstance(p, dict):
                raise ValueError(f"Enter {label} as a list of names and values")
            k, v = str(p.get("key") or "").strip(), str(p.get("value") or "").strip()
            if not k and not v:
                continue
            if not k:
                raise ValueError(f"Enter a name for each of {label}")
            if k in keys:
                raise ValueError(f"Each name in {label} is used once: {k[:40]} is there twice")
            if len(k) > 200 or len(v) > 1000 or re.search(r"[\r\n]", k + v):
                raise ValueError(f"Each of {label} is one short line")
            keys.add(k)
            out.append({"key": k, "value": v})
        return out
    if kind == "people":
        rights = {r["id"] for r in f.get("rights") or []}
        if not isinstance(value, dict) or any(not isinstance(v, list) or not set(v) <= rights for v in value.values()):
            raise ValueError(f"Choose what each person can do in {label}")
        return {str(k): [r for r in sorted(rights) if r in v] for k, v in value.items()}
    if kind == "time":
        if not isinstance(value, str) or not TIME.match(value):
            raise ValueError(f"Enter {label} as a time, such as 22:00")
        return value
    if kind == "window":
        ok = (isinstance(value, dict) and TIME.match(str(value.get("from", ""))) and TIME.match(str(value.get("to", "")))
              and isinstance(value.get("days", []), list) and all(d in range(7) for d in value.get("days", [])))
        if not ok:
            raise ValueError(f"Enter {label} as two times and the days, such as 01:00 to 06:00")
        return {"from": value["from"], "to": value["to"], "days": sorted(set(value.get("days", [])))}
    if kind == "schedule":
        if not (isinstance(value, dict) and value.get("every") in SCHEDULE_EVERY
                and (value.get("at") is None or TIME.match(str(value["at"])))):
            raise ValueError(f"Choose when for {label}")
        return {k: value[k] for k in ("every", "at", "day", "days") if k in value}
    text = str(value).strip()
    if kind == "folder":
        if not text.startswith("/") or "\x00" in text or len(text) > 4096 or re.search(r"[\r\n]", text):
            raise ValueError(f"Enter {label} as a folder that starts with /")
    elif kind == "address":
        if len(text) > ADDRESS_MAX or not ADDRESS.match(text):
            raise ValueError(f"Enter {label} as an address, such as http://jellyfin:8096")
    elif kind == "secret":
        if len(text) > f.get("max_length", 500) or re.search(r"[\x00-\x1f]", text):
            raise ValueError(f"Check {label}: it is one line of up to {f.get('max_length', 500)} characters")
    else:  # text
        if len(text) > f.get("max_length", 300) or re.search(r"[\r\n]", text):
            raise ValueError(f"Enter {label} as one line of up to {f.get('max_length', 300)} characters")
    if f.get("pattern") and not re.fullmatch(f["pattern"], text):
        raise ValueError(f"Enter {label} in the form the hint gives")
    return text


def clean(schema, values, current=None):
    """The values to save, checked against the schema. Only the keys sent are checked and given back, so a page can
    save one field at once or one group. A key that is not on the page is refused: Starboard saves only what the
    person saw. A secret sent as {"value": text} is set; {"clear": true} removes it when it is not required; anything
    else (nothing, an empty box, {"set": true} or an old mask) keeps the one saved and is left out. A field hidden by
    show_if is still checked (9.1, rule 8)."""
    if not isinstance(values, dict):
        raise Invalid([{"key": "", "message": "Send the settings as an object"}])
    by_key = {f["key"]: f for _, f in fields(schema)}
    current = current or {}
    out, errors = {}, []
    for k, v in values.items():
        f = by_key.get(k)
        if f is None:
            errors.append({"key": k, "message": f"{str(k)[:40]} is not a setting on this page"})
            continue
        if f["kind"] == "custom":
            errors.append({"key": k, "message": f"{f['label']} is saved on its own page"})
            continue
        try:
            if f["kind"] == "secret":
                if isinstance(v, dict) and v.get("clear") is True:
                    if f.get("required"):
                        raise ValueError(f"{f['label']} is needed, so it can be replaced but not removed")
                    out[k] = None
                elif isinstance(v, dict) and isinstance(v.get("value"), str):
                    if not v["value"].strip():
                        raise ValueError(_need(f))
                    out[k] = _clean_one(f, v["value"], None)
                elif v is None or v in SECRET_MASKS or (isinstance(v, dict) and set(v) <= {"set"}):
                    continue  # keep the saved one
                elif isinstance(v, str):
                    out[k] = _clean_one(f, v, None)
                else:
                    raise ValueError(f"Check {_lower(f)}")
                continue
            out[k] = _clean_one(f, v, current.get(k))
        except ValueError as e:
            errors.append({"key": k, "message": str(e)})
    if errors:
        raise Invalid(errors)
    return out


def gate_for(schema, keys):
    """The strongest gate any of these fields needs: none, password or app-admin."""
    by_key = {f["key"]: f for _, f in fields(schema)}
    gates = {by_key[k]["gate"] for k in keys if k in by_key}
    return "app-admin" if "app-admin" in gates else "password" if "password" in gates else "none"


def confirms(schema, keys):
    """The confirm words of the fields being changed, for the dialog before a risky save."""
    by_key = {f["key"]: f for _, f in fields(schema)}
    return [dict(by_key[k]["confirm"], key=k) for k in keys if k in by_key and by_key[k].get("confirm")]


def restart_needed(schema, keys):
    by_key = {f["key"]: f for _, f in fields(schema)}
    return any(by_key[k].get("needs_restart") == "app" for k in keys if k in by_key)
