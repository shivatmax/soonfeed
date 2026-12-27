"""Campaign templates: the shape of a series of posts (which day, what time, where, what for), never its finished words.

The app ships some in `starter/templates/`; a project keeps its own in `memory/templates/*.json`, which people edit by
hand, so every file is checked and a broken one is reported instead of stopping anything. A template is only ever chosen
by looking its id up in the listing, never by turning what was sent into a path.
"""

from __future__ import annotations

import json
import re
from datetime import date, datetime, timedelta
from pathlib import Path

from . import db, posts
from .posts import Invalid
from .workspace import STARTER, Workspace, write_atomic

ID = re.compile(r"[a-z0-9](?:[a-z0-9-]{0,59})")
CLOCK = re.compile(r"(?:[01]\d|2[0-3]):[0-5]\d")
MAX_BYTES = 200_000
MAX_STEPS = 60
GAPS = {"body": "[NEED: the post]", "reply": "[NEED: the reply]", "first_comment": "[NEED: the first comment]"}


def _text(value, what: str, most: int, *, needed: bool = True) -> str:
    if value is None and not needed:
        return ""
    if not isinstance(value, str) or (needed and not value.strip()):
        raise Invalid(f"{what} must be some words")
    if len(value) > most:
        raise Invalid(f"{what} is too long")
    return value.strip()


def _step(s, i: int) -> dict:
    where = f"step {i + 1}"
    if not isinstance(s, dict):
        raise Invalid(f"{where} is not a step")
    day, time, platform = s.get("day"), s.get("time"), s.get("platform")
    if type(day) is not int or not -365 <= day <= 365:
        raise Invalid(f"{where}: day must be a whole number from -365 to 365")
    if not isinstance(time, str) or not CLOCK.fullmatch(time):
        raise Invalid(f"{where}: time must look like 09:30")
    if platform not in posts.PLATFORMS:
        raise Invalid(f"{where}: platform must be linkedin or x")
    parts = s.get("parts") or [{"role": "body", "text": GAPS["body"]}]
    if not isinstance(parts, list) or len(parts) > 30 or not all(isinstance(p, dict) for p in parts):
        raise Invalid(f"{where}: parts must be a list of parts")
    for p in parts:
        if not isinstance(p.get("text", ""), str) or type(p.get("delay_min", 0)) is not int:
            raise Invalid(f"{where}: a part has text, and delay_min is a whole number")
        if p.get("media"):
            raise Invalid(f"{where}: a template can't carry pictures or videos")
    try:
        clean = posts._clean_parts(platform, parts)
    except Invalid as e:
        raise Invalid(f"{where}: {e}") from e
    return {"day": day, "time": time, "platform": platform, "role": _text(s.get("role"), f"{where}: role", 80),
            "brief": _text(s.get("brief"), f"{where}: brief", 4000, needed=False),
            "parts": [{"role": p["role"], "text": p["text"], "delay_min": p["delay_min"]} for p in clean]}


def _parse(raw) -> dict:
    if not isinstance(raw, dict):
        raise Invalid("this is not a template")
    steps = raw.get("steps")
    if not isinstance(steps, list) or not 1 <= len(steps) <= MAX_STEPS:
        raise Invalid(f"a template has 1 to {MAX_STEPS} steps")
    return {"name": _text(raw.get("name"), "name", 120), "about": _text(raw.get("about"), "about", 500, needed=False),
            "anchor": _text(raw.get("anchor"), "anchor", 40, needed=False) or "First day",
            "steps": [_step(s, i) for i, s in enumerate(steps)]}


def _read(path: Path, root: Path) -> dict:
    if not path.resolve().is_relative_to(root.resolve()):
        raise Invalid("this file points outside the project")
    if not path.is_file():
        raise Invalid("this is not a file")
    with path.open("rb") as f:
        data = f.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise Invalid("this file is too big for a template")
    return _parse(json.loads(data.decode("utf-8-sig")))


def listing(ws: Workspace) -> dict:
    """{"templates": [...], "broken": [{id, error}]}. A project's own file replaces a shipped one of the same id."""
    found: dict[str, dict] = {}
    broken: list[dict] = []
    for source, folder, root in (("starter", STARTER / "templates", STARTER), ("project", ws.memory / "templates", ws.memory)):
        try:
            files = sorted(folder.glob("*.json"))
        except OSError as e:
            broken.append({"id": "templates", "error": str(e.strerror or e)})
            continue
        for path in files:
            if path.name.startswith("."):
                continue
            try:
                if not ID.fullmatch(path.stem):
                    raise Invalid("name the file with small letters, digits and dashes")
                found[path.stem] = {"id": path.stem, "source": source} | _read(path, root)
            except json.JSONDecodeError as e:
                broken.append({"id": path.stem, "error": f"not valid JSON at line {e.lineno}"})
            except OSError as e:
                broken.append({"id": path.stem, "error": e.strerror or "can't be read"})  # no full paths in messages
            except (ValueError, RecursionError) as e:
                broken.append({"id": path.stem, "error": str(e)[:200]})
    return {"templates": list(found.values()), "broken": broken}


def create_campaign(con, template: str, name: str, anchor_date: str, times: dict | None = None,
                    now: datetime | None = None) -> tuple[dict, list[dict]]:
    """The campaign and all of its draft posts, or nothing at all."""
    t = next((t for t in listing(con.ws)["templates"] if t["id"] == template), None)
    if not t:
        raise Invalid("there is no such template")
    times = times or {}
    if set(times) - set(posts.PLATFORMS) or not all(isinstance(v, str) and CLOCK.fullmatch(v) for v in times.values()):
        raise Invalid("times are given per platform, like 09:30")
    if not re.fullmatch(r"\d{4}-\d\d-\d\d", anchor_date):
        raise Invalid("the day must be YYYY-MM-DD")
    now = now or posts.utcnow()
    tz = con.ws.tz
    planned, past = [], []
    for s in t["steps"]:
        try:
            day = (date.fromisoformat(anchor_date) + timedelta(days=s["day"])).isoformat()
            time = times.get(s["platform"], s["time"])
            when = posts.parse_iso(posts.to_utc(day, time, tz))
        except (ValueError, OverflowError) as e:
            raise Invalid(f"{s['role']}: {e}") from e
        if when < now - timedelta(minutes=1):
            past.append(f"{s['role']} ({date.fromisoformat(day):%a %-d %b} {time})")
        planned.append((day, time, s))
    if past:
        raise Invalid(f"These posts would be in the past: {', '.join(past)}. Pick a later day.")
    planned.sort(key=lambda x: (x[0], x[1]))
    with db.tx(con):
        sequence = posts.sequence_create(con, name)
        made = []
        for day, time, s in planned:
            p = posts.create(con, s["platform"], parts=s["parts"], title=s["role"], local_date=day, local_time=time, tz=tz,
                             sequence_id=sequence["id"], now=now)
            if s["brief"]:
                p = posts.update(con, p["id"], p["version"], {"note": s["brief"]}, now)
            made.append(p)
    return sequence, made


def _slug(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:60].strip("-") or "template"


def save_campaign(con, sid: int, name: str) -> dict:
    """Keep a campaign's days, times, platforms, roles and notes. None of its words."""
    name = _text(name, "name", 120)
    if not any(s["id"] == sid for s in posts.sequences(con)):
        raise KeyError(sid)
    rows = db.rows(con, "SELECT id, platform, status, title, note, option_group, local_date, local_time FROM posts "
                        "WHERE sequence_id = ? AND deleted_at IS NULL AND status != 'skipped' ORDER BY local_date, local_time, id", sid)
    rows.sort(key=lambda r: r["status"] == "idea" and bool(r["local_date"]))  # the plan of a day first, then its options
    seen, keep, left_out, planned = set(), [], 0, set()
    for r in rows:
        option = (r["option_group"], r["platform"]) if r["option_group"] else None
        if option in seen:  # several wordings of one post are one step
            continue
        if not r["local_date"] or not r["local_time"]:
            left_out += 1
            continue
        if option:
            seen.add(option)
        day = (r["local_date"], r["platform"])
        if r["status"] == "idea" and day in planned:  # other choices for one day are one step too
            continue
        planned.add(day)
        keep.append(r)
    keep.sort(key=lambda r: (r["local_date"], r["local_time"], r["id"]))
    if not keep:
        raise Invalid("give at least one post a day and time first")
    if len(keep) > MAX_STEPS:
        raise Invalid(f"a template holds up to {MAX_STEPS} posts")
    first = date.fromisoformat(keep[0]["local_date"])
    steps = []
    for i, r in enumerate(keep):
        parts = db.rows(con, "SELECT role, delay_min FROM post_parts WHERE post_id = ? ORDER BY position", r["id"])
        steps.append({"day": (date.fromisoformat(r["local_date"]) - first).days, "time": r["local_time"], "platform": r["platform"],
                      "role": r["title"].strip()[:80] or f"Post {i + 1}", "brief": r["note"].strip()[:4000],
                      "parts": [{"role": p["role"], "text": GAPS[p["role"]], "delay_min": p["delay_min"]} for p in parts]})
    body = {"name": name, "about": "Saved from one of your campaigns", "anchor": "First day", "steps": steps}
    t = _parse(body)  # also refuses a span longer than a template can say
    tid = _slug(name)
    with db.tx(con):  # one saver at a time, so two can't both find the name free
        folder = con.ws.memory / "templates"
        if not folder.resolve().is_relative_to(con.ws.memory.resolve()):
            raise Invalid("this project's templates folder points outside the project")
        if (folder / f"{tid}.json").exists() or any(x["id"] == tid or x["name"].casefold() == name.casefold() for x in listing(con.ws)["templates"]):
            raise Invalid(f"there is already a template called {name}")
        write_atomic(folder / f"{tid}.json", json.dumps(body, indent=2, ensure_ascii=False) + "\n")
    return {"id": tid, "source": "project", "left_out": left_out} | t
