"""Posts: the one record of what will be, or has been, published on LinkedIn or X.

A post has parts: the body, then X thread posts or replies, or a LinkedIn first comment and replies. Its time is what
you chose (local date, local time, zone); `scheduled_at` is the same moment in UTC. Nothing here publishes anything.

Stored status: idea -> draft -> approved -> handed_over -> published (or skipped).
Shown state (`state_of`): adds planned (approved + timed), needs (you have to act) and missed (time passed, not out).

An idea is an option. With a day it waits beside that day's plan (the draft, approved and handed over posts), without one it is a spare.
It asks for nothing and is never missed. `choose` puts options in the plan and can turn what was planned into options.
"""

from __future__ import annotations

import json
import re
from datetime import UTC, date, datetime, timedelta
from zoneinfo import ZoneInfo

from . import db, media_rules
from .lint import lint
from .workspace import is_zone

PLATFORMS = ("linkedin", "x")
STATUSES = ("idea", "draft", "approved", "handed_over", "published", "skipped")
PLANNED = ("draft", "approved", "handed_over")  # what a day holds; ideas only wait beside it
ROLES = ("body", "reply", "first_comment")
SITE = {"linkedin": "LinkedIn", "x": "X"}
HELD = "{0} has this post in its scheduler. Take it back here first, and remove it there."
CHANGED = "This post changed somewhere else. Reload it to see the latest."
OUT = "This post is already out, so it can't change here."
GRACE = timedelta(minutes=30)
SPLIT = "\n---\n"
NEED = re.compile(r"\[(?:NEED|TODO|TBD|INSERT)[^\]]*\]")
REVISION_GAP = timedelta(minutes=10)
BOLD = re.compile("[\U0001d5d4-\U0001d607\U0001d7ec-\U0001d7f5]")  # the look-alike letters and digits Write makes bold with


class Conflict(Exception):
    """The post changed since the caller read it, or the move is not allowed now."""


class Invalid(ValueError):
    pass


# ---------------------------------------------------------------- time

def utcnow() -> datetime:
    return datetime.now(UTC)


def iso(d: datetime) -> str:
    return d.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def parse_iso(s: str) -> datetime:
    d = datetime.fromisoformat(s)
    return d if d.tzinfo else d.replace(tzinfo=UTC)


def _check_zone(tz) -> None:
    if not is_zone(tz):
        raise Invalid(f"{tz!r} is not a time zone")


def to_utc(local_date: str, local_time: str, tz: str) -> str:
    """The chosen wall-clock moment in UTC. A time the clocks skip (US spring change) is refused, not shifted."""
    _check_zone(tz)
    try:
        zone = ZoneInfo(tz)
        if not re.fullmatch(r"\d{4}-\d\d-\d\d", local_date) or not re.fullmatch(r"\d\d:\d\d", local_time):
            raise ValueError
        wall = datetime.fromisoformat(f"{local_date}T{local_time}:00")
    except ValueError as e:
        raise Invalid("date must be YYYY-MM-DD and time HH:MM") from e
    aware = wall.replace(tzinfo=zone)
    if aware.astimezone(UTC).astimezone(zone).replace(tzinfo=None) != wall:
        raise Invalid(f"{local_time} does not exist on {local_date} in {tz}: the clocks change")
    return iso(aware)


# ---------------------------------------------------------------- reading

def _asset(row: dict | None, folder) -> dict | None:
    if not row:
        return None
    from .library import facts  # library imports this module
    return {"file": facts(folder / row["path"]),
            "id": row["id"], "kind": row["kind"], "url": f"files/{row['id']}", "width": row["width"],
            "height": row["height"], "duration_s": row["duration_s"], "description": row["description"] or row["prompt"], "ai_made": bool(row["ai_made"])}


def load_many(con, where: str = "deleted_at IS NULL", args: tuple = (), now: datetime | None = None) -> list[dict]:
    with db.snapshot(con):  # a save half way through must not give new words with old pictures
        posts = db.rows(con, f"""SELECT *, sequence_id IN (SELECT id FROM sequences WHERE deleted_at IS NULL) AS in_campaign
                                 FROM posts WHERE {where} ORDER BY scheduled_at IS NULL, scheduled_at, id""", *args)
        if not posts:
            return []
        marks = ",".join("?" * len(posts))
        ids = tuple(p["id"] for p in posts)
        parts = db.rows(con, f"SELECT * FROM post_parts WHERE post_id IN ({marks}) ORDER BY post_id, position", *ids)
        media = db.rows(con, f"""SELECT m.*, p.post_id FROM part_media m JOIN post_parts p ON p.id = m.part_id
                                 WHERE p.post_id IN ({marks}) ORDER BY m.part_id, m.position""", *ids)
        used = {m["asset_id"] for m in media} | {m["poster_asset_id"] for m in media if m["poster_asset_id"]}
        assets = {a["id"]: a for a in db.rows(con, f"SELECT * FROM assets WHERE id IN ({','.join('?' * len(used))})", *used)} if used else {}
    by_part: dict[int, list] = {}
    for m in media:
        by_part.setdefault(m["part_id"], []).append({
            "asset_id": m["asset_id"], "alt_text": m["alt_text"], "poster_asset_id": m["poster_asset_id"],
            "asset": _asset(assets.get(m["asset_id"]), con.ws.files), "poster": _asset(assets.get(m["poster_asset_id"]), con.ws.files)})
    by_post: dict[int, list] = {}
    for p in parts:
        by_post.setdefault(p["post_id"], []).append({
            "id": p["id"], "role": p["role"], "text": p["text"], "delay_min": p["delay_min"], "media": by_part.get(p["id"], [])})
    now = now or utcnow()
    return [_shape(p, by_post.get(p["id"], []), now) for p in posts]


def load(con, post_id: int, now: datetime | None = None) -> dict:
    got = load_many(con, "id = ? AND deleted_at IS NULL", (post_id,), now)
    if not got:
        raise KeyError(post_id)
    return got[0]


def content_of(post: dict) -> dict:
    """Only what gets published: used for approval, revisions and the 'what changed' view."""
    return {"parts": [{"role": p["role"], "text": p["text"], "delay_min": p["delay_min"],
                       "media": [{"asset_id": m["asset_id"], "alt_text": m["alt_text"],
                                  "poster_asset_id": m["poster_asset_id"]} for m in p["media"]]}
                      for p in post["parts"]]}


def _shape(p: dict, parts: list, now: datetime) -> dict:
    out = {k: p[k] for k in ("id", "platform", "status", "idea_id", "option_group", "label", "sequence_id", "local_date", "local_time", "tz", "scheduled_at", "approved_at",
                             "handed_over_at", "published_at", "published_at_raw", "url", "note", "version", "created", "updated")}
    if not p["in_campaign"]:  # its campaign was deleted: the row remembers it, so the campaign can come back
        out["sequence_id"] = None
    out["parts"] = parts
    out["hooks"] = json.loads(p["hooks"])
    out["why"] = json.loads(p["why"])
    first = next((ln.strip() for ln in (parts[0]["text"] if parts else "").splitlines() if ln.strip()), "")
    out["title"] = p["title"] or first[:140] or "Untitled post"
    out["approved_content"] = json.loads(p["approved_snapshot"]) if p["approved_snapshot"] else None
    out["changed_since_approved"] = bool(out["approved_content"]) and out["approved_content"] != content_of(out)
    out["state"], out["needs"] = state_of(out, now)
    return out


def _past(p: dict, now: datetime) -> bool:
    return bool(p["scheduled_at"]) and parse_iso(p["scheduled_at"]) + GRACE < now


def state_of(p: dict, now: datetime) -> tuple[str, list[str]]:
    """(state, what you still have to do). The words shown for each state live in the web app."""
    site = SITE[p["platform"]]
    if p["status"] == "published":
        return "posted", []
    if p["status"] == "skipped":
        return "skipped", []
    past = _past(p, now)
    if p["status"] == "handed_over":
        return ("needs", [f"Check it went live on {site}, then paste the link"]) if past else ("handed_over", [])
    needs = []
    if any(NEED.search(x["text"]) for x in p["parts"]):
        needs.append("Fill in the [NEED] gap")
    if p["status"] == "idea":
        if p["handed_over_at"]:
            needs.append(f"You handed an earlier version to {site}: take it out of its scheduler")
        return "idea", needs
    if p["handed_over_at"]:
        needs.append(f"Changed after you handed it over: update it in {site}'s scheduler too")
    if past:
        return "missed", needs + ["Its time passed. Pick a new time or skip it"]
    if p["status"] == "approved":
        if needs:
            return "needs", needs
        return ("planned" if p["scheduled_at"] else "approved"), []
    if p["scheduled_at"]:
        needs.append("Approve it before its time")
    return ("needs" if needs else "draft"), needs


def checks(post: dict, never_say: tuple[str, ...] = ()) -> dict:
    """Everything that blocks (hard) or is worth a look (soft) before approval, with the part it belongs to."""
    found: list[dict] = []
    body = [p for p in post["parts"] if p["role"] == "body"]
    chain = [p for p in post["parts"] if p["role"] != "first_comment"] if post["platform"] == "x" else body
    text = SPLIT.join(p["text"] for p in chain)
    kind = post["platform"] if len(chain) < 2 else "thread"
    if not text.strip() and not any(p["media"] for p in body):
        found.append({"rule": "empty", "severity": "hard", "message": "Nothing to post yet", "quote": "", "part": 0})
    for f in lint(text, kind, banned_names=never_say).findings:
        found.append({"rule": f.rule, "severity": f.severity, "message": f.message, "quote": f.quote, "part": None})
    for i, p in enumerate(post["parts"]):
        if post["platform"] == "linkedin" and p["role"] != "body":
            if len(p["text"]) > 1250:
                found.append({"rule": "too-long", "severity": "hard", "message": f"Comment is {len(p['text'])} of 1,250 characters", "quote": "", "part": i})
            for f in lint(p["text"], "linkedin", banned_names=never_say).findings:
                if f.rule in ("banned-name", "placeholder", "ai-word", "dash"):
                    found.append({"rule": f.rule, "severity": f.severity, "message": f.message, "quote": f.quote, "part": i})
        n = len(p["media"])
        for m in p["media"]:
            if (m["asset"] or {}).get("kind") == "image" and not m["alt_text"].strip():
                found.append({"rule": "alt-text", "severity": "hard", "message": "Describe the picture for people who can't see it", "quote": "", "part": i})
        if n > (4 if post["platform"] == "x" else 20):
            found.append({"rule": "too-many-media", "severity": "hard", "message": f"{n} files; {'X takes 4' if post['platform'] == 'x' else 'LinkedIn takes 20'}", "quote": "", "part": i})
        found += media_rules.check(post["platform"], i, p["media"])
    bold = sum(1 for p in post["parts"] for word in p["text"].split() if BOLD.search(word))
    if bold > 5:
        found.append({"rule": "bold", "severity": "soft", "message": f"{bold} words are bold. Screen readers may skip them and search may miss them. Keep bold to a few words", "quote": "", "part": None})
    return {"ok": not any(f["severity"] == "hard" for f in found), "findings": found}


# ---------------------------------------------------------------- writing

def _event(con, post_id: int, kind: str, **detail) -> None:
    con.execute("INSERT INTO post_events(post_id, at, kind, detail) VALUES (?,?,?,?)",
                (post_id, iso(utcnow()), kind, json.dumps(detail)))


def _clean_parts(platform: str, parts: list[dict]) -> list[dict]:
    out = []
    for i, p in enumerate(parts):
        role = p.get("role") or ("body" if i == 0 else "reply")
        if role not in ROLES or (i == 0) != (role == "body"):
            raise Invalid("a post has one body, first; replies and comments follow it")
        if role == "first_comment" and platform == "x":
            raise Invalid("X has replies, not first comments")
        text = p.get("text") or ""
        if len(text) > 30000:
            raise Invalid("that text is far too long")
        delay = int(p.get("delay_min") or 0) if i else 0  # the body goes out at the post's own time
        if not 0 <= delay <= 60 * 24 * 30:
            raise Invalid("a reply can follow up to 30 days later")
        out.append({"role": role, "text": text.replace("\r\n", "\n"), "delay_min": delay,
                    "media": [{"asset_id": int(m["asset_id"]), "alt_text": (m.get("alt_text") or "")[:1000],
                               "poster_asset_id": m.get("poster_asset_id")} for m in p.get("media") or []]})
    if sum(p["role"] == "first_comment" for p in out) > 1:
        raise Invalid("only one first comment")
    return out


def _write_parts(con, post_id: int, parts: list[dict]) -> None:
    con.execute("DELETE FROM post_parts WHERE post_id = ?", (post_id,))
    for i, p in enumerate(parts):
        pid = con.execute("INSERT INTO post_parts(post_id, position, role, text, delay_min) VALUES (?,?,?,?,?)",
                          (post_id, i, p["role"], p["text"], p["delay_min"])).lastrowid
        for j, m in enumerate(p["media"]):
            for key in ("asset_id", "poster_asset_id"):
                if m[key] and not con.execute("SELECT 1 FROM assets WHERE id = ?", (m[key],)).fetchone():
                    raise Invalid(f"no file #{m[key]} in the library")
            con.execute("INSERT INTO part_media(part_id, asset_id, position, alt_text, poster_asset_id) VALUES (?,?,?,?,?)",
                        (pid, m["asset_id"], j, m["alt_text"], m["poster_asset_id"]))


def _revision(con, post: dict, label: str, editor: str = "") -> None:
    """Keep the content as it was. Autosaves from one open tab (`editor`) within ten minutes share one entry so the list stays readable."""
    last = con.execute("SELECT id, at, label, snapshot, editor FROM post_revisions WHERE post_id = ? ORDER BY id DESC LIMIT 1", (post["id"],)).fetchone()
    snap = json.dumps(content_of(post))
    if last and last["snapshot"] == snap:  # already kept, but what follows is this editor's, so nobody else may share it
        con.execute("UPDATE post_revisions SET editor = ? WHERE id = ?", (editor, last["id"]))
        return
    if editor and last and (last["editor"], last["label"]) == (editor, label) and utcnow() - parse_iso(last["at"]) < REVISION_GAP:
        return
    con.execute("INSERT INTO post_revisions(post_id, at, label, snapshot, editor) VALUES (?,?,?,?,?)", (post["id"], iso(utcnow()), label, snap, editor))


def create(con, platform: str, *, parts: list[dict] | None = None, title: str = "", local_date: str | None = None,
           local_time: str | None = None, tz: str | None = None, sequence_id: int | None = None, status: str = "draft",
           idea_id: int | None = None, now: datetime | None = None) -> dict:
    if platform not in PLATFORMS:
        raise Invalid("platform must be linkedin or x")
    if status not in ("idea", "draft"):
        raise Invalid("a new post starts as an idea or a draft")
    parts = _clean_parts(platform, parts or [{"role": "body", "text": ""}])
    tz = tz or con.ws.tz
    _check_zone(tz)
    when = _check_time(local_date, local_time, tz, now)
    t = iso(utcnow())
    with db.tx(con):
        if sequence_id is not None and not con.execute("SELECT 1 FROM sequences WHERE id = ? AND deleted_at IS NULL", (sequence_id,)).fetchone():
            raise Invalid("no such campaign")
        if idea_id is not None and not con.execute("SELECT 1 FROM ideas WHERE id = ?", (idea_id,)).fetchone():
            raise Invalid("no such idea")
        pid = con.execute("INSERT INTO posts(platform, status, title, idea_id, sequence_id, local_date, local_time, tz, scheduled_at, created, updated) "
                          "VALUES (?,?,?,?,?,?,?,?,?,?,?)", (platform, status, title.strip()[:200], idea_id, sequence_id, local_date, local_time, tz, when, t, t)).lastrowid
        _write_parts(con, pid, parts)
        _event(con, pid, "created")
    return load(con, pid, now)


def _check_time(d: str | None, t: str | None, tz: str, now: datetime | None) -> str | None:
    if bool(d) != bool(t):
        raise Invalid("give both a day and a time, or neither")
    if not d:
        return None
    when = to_utc(d, t, tz)
    if parse_iso(when) < (now or utcnow()) - timedelta(minutes=1):
        raise Invalid("that time has already passed")
    return when


def update(con, post_id: int, version: int, changes: dict, now: datetime | None = None, *, editor: str = "") -> dict:
    """Change text, media, time, title, note, openings or campaign. `version` is the one the caller read, `editor` the open tab that autosaves."""
    if len(editor) > 64:
        raise Invalid("the editor id is at most 64 characters")
    allowed = {"parts", "local_date", "local_time", "tz", "title", "note", "hooks", "sequence_id", "idea_id", "status"}
    if set(changes) - allowed:
        raise Invalid(f"cannot change: {', '.join(sorted(set(changes) - allowed))}")
    with db.tx(con):
        cur = load(con, post_id, now)
        if cur["version"] != version:
            raise Conflict(CHANGED)
        if cur["status"] == "published" and set(changes) - {"note", "title", "sequence_id", "idea_id"}:
            raise Conflict(OUT)
        sets: dict = {}
        if "title" in changes:
            sets["title"] = str(changes["title"] or "").strip()[:200]
        if "note" in changes:
            sets["note"] = str(changes["note"] or "")[:5000]
        if "hooks" in changes:
            hooks = [str(h)[:600] for h in changes["hooks"] or [] if str(h).strip()][:12]
            sets["hooks"] = json.dumps(hooks)
        if "sequence_id" in changes:
            sid = changes["sequence_id"]
            if sid is not None and not con.execute("SELECT 1 FROM sequences WHERE id = ? AND deleted_at IS NULL", (sid,)).fetchone():
                raise Invalid("no such campaign")
            if sid != cur["sequence_id"]:  # "none" where none is shown keeps the memory of a deleted campaign
                sets["sequence_id"] = sid
        if "idea_id" in changes:
            idea = changes["idea_id"]
            if idea is not None and (type(idea) is not int or not 0 < idea < 2**63 or not con.execute("SELECT 1 FROM ideas WHERE id = ?", (idea,)).fetchone()):
                raise Invalid("no such idea")
            sets["idea_id"] = idea
        if {"local_date", "local_time", "tz"} & set(changes):
            d, t = changes.get("local_date", cur["local_date"]), changes.get("local_time", cur["local_time"])
            tz = changes.get("tz") or cur["tz"]
            if "tz" in changes:
                _check_zone(tz)
            when = _check_time(d or None, t or None, tz, now)
            sets |= {"local_date": d or None, "local_time": t or None, "tz": tz, "scheduled_at": when}
            if cur["status"] == "handed_over" and when != cur["scheduled_at"]:
                sets["status"] = "approved"  # still approved, but the platform's scheduler has the old time
        if "status" in changes:
            if changes["status"] not in ("idea", "draft", "skipped"):
                raise Invalid("approve, hand over and log a post with their own actions")
            if changes["status"] == "idea" and cur["status"] == "handed_over":
                raise Conflict(HELD.format(SITE[cur["platform"]]))
            sets["status"] = changes["status"]
        if "parts" in changes:
            parts = _clean_parts(cur["platform"], changes["parts"] or [])
            if not parts:
                raise Invalid("a post needs a body")
            if {"parts": parts} != content_of(cur):
                _revision(con, cur, "Before edit", editor)
                _write_parts(con, post_id, parts)
                option = cur["status"] == "idea" and cur["local_date"]  # better words for that day are still an option
                if "status" not in changes and not option and cur["status"] in ("approved", "handed_over", "idea"):
                    sets["status"] = "draft"  # every edit needs a fresh yes
        sets["updated"] = iso(utcnow())
        cols = ", ".join(f"{k} = ?" for k in sets)
        con.execute(f"UPDATE posts SET {cols}, version = version + 1 WHERE id = ?", (*sets.values(), post_id))
        _event(con, post_id, "edited", fields=sorted(changes))
        if cur["scheduled_at"] and sets.get("scheduled_at", cur["scheduled_at"]) != cur["scheduled_at"]:
            _event(con, post_id, "moved", was=cur["scheduled_at"])  # an alarm may already carry this time
        return load(con, post_id, now)


def update_all(con, items: list[dict], now: datetime | None = None) -> list[dict]:
    """Several posts at once, all or none, in this order. Each is {"id", "version", "changes"}."""
    if not items:
        raise Invalid("name at least one post")
    if len({r["id"] for r in items}) != len(items):
        raise Invalid("each post can be named only once")
    with db.tx(con):
        return [update(con, r["id"], r["version"], r["changes"], now) for r in items]


def _set(con, post_id: int, version: int | None, kind: str, now: datetime | None, allowed: tuple, detail: dict | None = None, **sets) -> dict:
    cur = load(con, post_id, now)
    if version is not None and cur["version"] != version:
        raise Conflict(CHANGED)
    if cur["status"] not in allowed:
        raise Conflict(f"Not possible while this post is {cur['status'].replace('_', ' ')}.")
    sets["updated"] = iso(utcnow())
    con.execute(f"UPDATE posts SET {', '.join(f'{k} = ?' for k in sets)}, version = version + 1 WHERE id = ?", (*sets.values(), post_id))
    _event(con, post_id, kind, **(detail or {}))
    return load(con, post_id, now)


def _check_day_free(con, post: dict, now: datetime | None) -> None:
    """An option with a day is not put beside another post there by accident. The day is the project's, whatever zone each was planned in."""
    if post["status"] != "idea" or not post["scheduled_at"]:
        return

    def day(p: dict) -> date:
        return parse_iso(p["scheduled_at"]).astimezone(ZoneInfo(con.ws.tz)).date()
    if day(post) < (now or utcnow()).astimezone(ZoneInfo(con.ws.tz)).date():
        return  # its day is over: it is a spare again
    marks = ",".join("?" * len(PLANNED))
    there = load_many(con, f"deleted_at IS NULL AND scheduled_at IS NOT NULL AND platform = ? AND status IN ({marks})", (post["platform"], *PLANNED), now)
    if any(day(p) == day(post) for p in there):
        raise Conflict("Another post is planned for that day. Choose this one in Drafts first.")
    sent = db.rows(con, "SELECT published_at FROM posts WHERE deleted_at IS NULL AND platform = ? AND status = 'published' AND published_at IS NOT NULL", post["platform"])
    if any(parse_iso(r["published_at"]).astimezone(ZoneInfo(con.ws.tz)).date() == day(post) for r in sent):
        raise Conflict("Another post already went out that day. Choose another day for this one.")


def approve(con, post_id: int, version: int, now: datetime | None = None) -> dict:
    with db.tx(con):
        cur = load(con, post_id, now)
        _check_day_free(con, cur, now)
        result = checks(cur, tuple(con.ws.settings["never_say"]))
        if not result["ok"]:
            raise Invalid("Fix this first: " + "; ".join(f["message"] for f in result["findings"] if f["severity"] == "hard"))
        if cur["state"] == "missed" or cur["status"] == "idea" and _past(cur, now or utcnow()):
            raise Conflict("Its time has passed. Pick a new time first.")
        out = _set(con, post_id, version, "approved", now, ("idea", "draft"), status="approved",
                   approved_at=iso(utcnow()), approved_snapshot=json.dumps(content_of(cur)))
        _revision(con, out, "Approved")
        return out


def unapprove(con, post_id: int, version: int, now: datetime | None = None) -> dict:
    with db.tx(con):
        return _set(con, post_id, version, "unapproved", now, ("approved", "handed_over"), status="draft")


def hand_over(con, post_id: int, version: int, now: datetime | None = None) -> dict:
    """You put it into the platform's own scheduler, by hand. Only then may we say it will go out by itself."""
    with db.tx(con):
        cur = load(con, post_id, now)
        if not cur["scheduled_at"]:
            raise Conflict("Give it a day and time first.")
        if cur["state"] == "missed":
            raise Conflict("Its time has passed. Pick a new time first.")
        return _set(con, post_id, version, "handed_over", now, ("approved",), status="handed_over", handed_over_at=iso(utcnow()))


URL_OK = {"linkedin": re.compile(r"https://(?:[a-z]{2,3}\.)?linkedin\.com/\S+", re.IGNORECASE), "x": re.compile(r"https://(?:www\.|mobile\.)?(?:x|twitter)\.com/\S+/status/\d+\S*", re.IGNORECASE)}


def link_key(url: str) -> tuple[str, str, str] | None:
    """(platform, kind of id, id) for an X status or a LinkedIn post, else the plain address."""
    m = re.match(r"(?:https?://)?(?:[\w-]+\.)*?(linkedin\.com|x\.com|twitter\.com)(/[^?#\s]*)", url.strip(), re.IGNORECASE)
    if not m:
        return None
    path = m[2].rstrip("/")
    if m[1].lower() == "linkedin.com":
        found = re.findall(r"(activity|ugcPost|share)[-:](\d{1,25})", path, re.IGNORECASE)  # the last one: words before it can say "share-5-tips"
        return ("linkedin", found[-1][0].lower(), found[-1][1]) if found else ("linkedin", "path", path.lower())
    found = re.search(r"/status/(\d+)", path)
    return ("x", "status", found[1]) if found else ("x", "path", path.lower())


def _check_link_free(con, post_id: int, url: str, message: str) -> None:
    """One post, one link, in whatever form it was copied. An address without an id is only itself."""
    key = link_key(url)
    for r in db.rows(con, "SELECT id, url FROM posts WHERE url != '' AND id != ? AND deleted_at IS NULL ORDER BY id", post_id):
        if r["url"] == url or key and key[1] != "path" and link_key(r["url"]) == key:
            raise Conflict(message.format(f"#{r['id']}"))


def mark_published(con, post_id: int, version: int, url: str, published_at: str | None = None, now: datetime | None = None) -> dict:
    """You posted it and pasted the link. From here its numbers can be followed. Done again, it corrects the date or the link."""
    url = url.strip()
    now = now or utcnow()
    with db.tx(con):
        cur = load(con, post_id, now)
        out = cur["status"] == "published"
        if out:
            url = url or cur["url"]
        if not URL_OK[cur["platform"]].fullmatch(url) and not (out and url == cur["url"]):
            raise Invalid("Paste the full link of the post itself" + (" (x.com/…/status/…)" if cur["platform"] == "x" else " (linkedin.com/…)"))
        if published_at:
            try:
                when = iso(parse_iso(published_at))
            except (ValueError, OverflowError) as e:
                raise Invalid("that is not a date and time") from e
            if parse_iso(when) > now + timedelta(minutes=1):
                raise Invalid("a post can't have gone out in the future")
        elif out:
            when = cur["published_at"]
        elif cur["status"] == "handed_over" and parse_iso(cur["scheduled_at"]) <= now:
            when = cur["scheduled_at"]  # the platform sent it then
        else:
            when = iso(now)
        if url != cur["url"]:
            _check_link_free(con, post_id, url, "That link is already logged on another post ({}).")
        was = {"was": {"url": cur["url"], "published_at": cur["published_at"]}} if out else None
        return _set(con, post_id, version, "corrected" if out else "published", now, ("draft", "approved", "handed_over", "published"), was,
                    status="published", published_at=when, url=url)


def import_published(con, platform: str, text: str, url: str, *, published_at: str | None = None, published_at_raw: str = "", key: str) -> int:
    """Bring in a post that is already out. An unclear date ("5mo") is kept as written, never turned into a guess."""
    if platform not in PLATFORMS:
        raise Invalid("platform must be linkedin or x")
    t = iso(utcnow())
    with db.tx(con):
        old = con.execute("SELECT id FROM posts WHERE source_key = ?", (key,)).fetchone()
        if old:
            return old["id"]
        pid = con.execute("INSERT INTO posts(platform, status, tz, published_at, published_at_raw, url, source_key, created, updated) VALUES (?,?,?,?,?,?,?,?,?)",
                          (platform, "published", con.ws.tz, published_at, published_at_raw, url, key, t, t)).lastrowid
        _write_parts(con, pid, _clean_parts(platform, [{"role": "body", "text": text}]))
        return pid


def _others_aside(con, picked: dict, keep: set[int]) -> list[int]:
    """The other wordings of a picked post are set aside, never deleted. Those with a day stay options for that day."""
    ids = [r["id"] for r in db.rows(con, "SELECT id FROM posts WHERE option_group = ? AND platform = ? AND status = 'idea' AND local_date IS NULL "
                                         "AND deleted_at IS NULL ORDER BY id", picked["option_group"], picked["platform"]) if r["id"] not in keep]
    for i in ids:
        con.execute("UPDATE posts SET status = 'skipped', version = version + 1, updated = ? WHERE id = ?", (iso(utcnow()), i))
    return ids


def pick(con, post_id: int, version: int, now: datetime | None = None) -> dict:
    """Choose one of several options: it becomes the draft, its siblings step aside (never deleted)."""
    with db.tx(con):
        cur = load(con, post_id, now)
        _check_day_free(con, cur, now)
        out = _set(con, post_id, version, "picked", now, ("idea", "skipped"), status="draft")
        _others_aside(con, cur, {post_id})
        return out


def choose(con, chosen: list[dict], local_date: str, local_time: str, replace: list[dict] | None = None, now: datetime | None = None) -> list[dict]:
    """Put `chosen` on a day of the project, and turn `replace` into options that keep their own day. Each is {"id", "version"}.

    A chosen one may carry its own "local_time". All or nothing. An option or a post set aside becomes a draft; a draft or an approved post only moves.
    What takes the place of a campaign's post joins that campaign. Gives back every post that changed."""
    replace = replace or []
    ids = [r["id"] for r in (*chosen, *replace)]
    if not chosen:
        raise Invalid("choose at least one post")
    if len(set(ids)) != len(ids):
        raise Invalid("each post can be named only once")
    if not local_date or not local_time:
        raise Invalid("give a day and a time")
    with db.tx(con):
        before = {}
        for r in (*chosen, *replace):
            cur = before[r["id"]] = load(con, r["id"], now)
            if cur["version"] != r["version"]:
                raise Conflict(CHANGED)
            if cur["status"] == "handed_over":
                raise Conflict(HELD.format(SITE[cur["platform"]]))
            if cur["status"] == "published":
                raise Conflict(OUT)
        picked, leaving = [], [before[r["id"]] for r in replace]
        for r in chosen:
            cur = before[r["id"]]
            changes = {"local_date": local_date, "local_time": r.get("local_time") or local_time, "tz": con.ws.tz}
            # (a deleted campaign reads as none, but its posts come back with it)
            if con.execute("SELECT sequence_id FROM posts WHERE id = ?", (cur["id"],)).fetchone()[0] is None:
                step = next((p["sequence_id"] for p in sorted(leaving, key=lambda p: p["platform"] != cur["platform"]) if p["sequence_id"] is not None), None)
                if step is not None:
                    changes["sequence_id"] = step
            if cur["status"] in ("idea", "skipped"):
                changes["status"] = "draft"
                picked.append(cur)
            update(con, cur["id"], cur["version"], changes, now)
        for r in replace:
            cur = before[r["id"]]
            if cur["status"] == "approved":
                _set(con, cur["id"], cur["version"], "unapproved", now, ("approved",), status="idea")
            else:
                update(con, cur["id"], cur["version"], {"status": "idea"}, now)
        for cur in picked:
            _event(con, cur["id"], "picked")
            ids += _others_aside(con, cur, set(ids))
        return [load(con, i, now) for i in ids]


def duplicate(con, post_id: int, now: datetime | None = None) -> dict:
    p = load(con, post_id, now)
    return create(con, p["platform"], parts=content_of(p)["parts"], title=f"{p['title'][:190]} (copy)", tz=p["tz"], sequence_id=p["sequence_id"], now=now)


def delete(con, post_id: int) -> None:
    with db.tx(con):
        load(con, post_id)
        con.execute("UPDATE posts SET deleted_at = ?, version = version + 1 WHERE id = ?", (iso(utcnow()), post_id))
        _event(con, post_id, "deleted")


def restore(con, post_id: int) -> dict:
    with db.tx(con):
        r = con.execute("SELECT url FROM posts WHERE id = ?", (post_id,)).fetchone()
        if not r:
            raise KeyError(post_id)
        _check_link_free(con, post_id, r["url"], "Another post ({}) now has this post's link. Correct the link there first, then bring this one back.")
        con.execute("UPDATE posts SET deleted_at = NULL, version = version + 1 WHERE id = ?", (post_id,))
        _event(con, post_id, "restored")
        return load(con, post_id)


def revisions(con, post_id: int) -> list[dict]:
    """Oldest first, with files resolved so a preview can draw any of them."""
    load(con, post_id)
    out = db.rows(con, "SELECT * FROM post_revisions WHERE post_id = ? ORDER BY id", post_id)
    assets = {a["id"]: _asset(a) for a in db.rows(con, "SELECT * FROM assets")}
    for r in out:
        del r["editor"]
        r["notes"] = json.loads(r["notes"])
        r["content"] = json.loads(r.pop("snapshot"))
        for p in r["content"]["parts"]:
            for m in p["media"]:
                m["asset"], m["poster"] = assets.get(m["asset_id"]), assets.get(m["poster_asset_id"])
    return out


def restore_revision(con, post_id: int, revision_id: int, version: int, now: datetime | None = None) -> dict:
    r = db.rows(con, "SELECT snapshot FROM post_revisions WHERE id = ? AND post_id = ?", revision_id, post_id)
    if not r:
        raise KeyError(revision_id)
    with db.tx(con):  # a stale version is refused by update(), which also undoes the entry below
        _revision(con, load(con, post_id, now), "Before going back")  # these words are about to be replaced
        return update(con, post_id, version, {"parts": json.loads(r[0]["snapshot"])["parts"]}, now)


# ---------------------------------------------------------------- campaigns

def sequences(con) -> list[dict]:
    return db.rows(con, "SELECT id, name, notes, created, updated FROM sequences WHERE deleted_at IS NULL ORDER BY id DESC")


def _sequence(con, sid: int) -> dict:
    found = next((s for s in sequences(con) if s["id"] == sid), None)
    if not found:
        raise KeyError(sid)
    return found


def sequence_create(con, name: str, notes: str = "") -> dict:
    if not name.strip():
        raise Invalid("a campaign needs a name")
    t = iso(utcnow())
    with db.tx(con):
        sid = con.execute("INSERT INTO sequences(name, notes, created, updated) VALUES (?,?,?,?)", (name.strip()[:120], notes[:5000], t, t)).lastrowid
    return _sequence(con, sid)


def sequence_update(con, sid: int, *, name: str | None = None, notes: str | None = None) -> dict:
    if name is not None and not name.strip():
        raise Invalid("a campaign needs a name")
    with db.tx(con):
        cur = _sequence(con, sid)
        con.execute("UPDATE sequences SET name = ?, notes = ?, updated = ? WHERE id = ?",
                    ((name or cur["name"]).strip()[:120], cur["notes"] if notes is None else notes[:5000], iso(utcnow()), sid))
    return _sequence(con, sid)


def sequence_delete(con, sid: int) -> None:
    """The campaign is hidden, its posts stay. They remember it, so it can come back with them."""
    with db.tx(con):
        if not con.execute("UPDATE sequences SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL", (iso(utcnow()), sid)).rowcount:
            raise KeyError(sid)
        con.execute("UPDATE posts SET version = version + 1 WHERE sequence_id = ?", (sid,))


def sequence_restore(con, sid: int) -> dict:
    with db.tx(con):
        if con.execute("UPDATE sequences SET deleted_at = NULL, updated = ? WHERE id = ? AND deleted_at IS NOT NULL", (iso(utcnow()), sid)).rowcount:
            con.execute("UPDATE posts SET version = version + 1 WHERE sequence_id = ?", (sid,))
        return _sequence(con, sid)


def shift(con, sid: int, days: int, from_post_id: int | None = None, now: datetime | None = None, only: list[int] | None = None) -> list[dict]:
    """Move this post and every later one in the campaign by whole days: all of them or none.

    Options go with the plan of their day and platform. One that has passed, or would land in the past or at a time that does not exist, stays where it is, and stops nothing.
    `only` names the posts that may move, for undoing a move: just those it moved."""
    if not -365 <= days <= 365 or not days:
        raise Invalid("move by 1 to 365 days")
    with db.tx(con):
        _sequence(con, sid)
        ps = [p for p in load_many(con, "sequence_id = ? AND deleted_at IS NULL", (sid,), now) if p["scheduled_at"] and p["status"] not in ("published", "skipped")]
        if only is not None:
            ps = [p for p in ps if p["id"] in set(only)]
        elif from_post_id is not None:
            start = next((p["scheduled_at"] for p in ps if p["id"] == from_post_id), None)
            if start is None:
                raise Invalid("that post has no planned time in this campaign")
            goes = {p["id"] for p in ps if p["scheduled_at"] >= start}
            for p in ps:
                beside = [q["id"] in goes for q in ps if q["status"] != "idea" and (q["platform"], q["local_date"]) == (p["platform"], p["local_date"])]
                if p["status"] == "idea" and p["id"] != from_post_id and beside:
                    (goes.add if any(beside) else goes.discard)(p["id"])
            ps = [p for p in ps if p["id"] in goes]
        out = []
        for p in ps:
            d = (date.fromisoformat(p["local_date"]) + timedelta(days=days)).isoformat()
            if p["status"] == "idea":
                try:
                    lands = parse_iso(to_utc(d, p["local_time"], p["tz"]))
                except Invalid:  # the clocks skip that time
                    continue
                if min(parse_iso(p["scheduled_at"]), lands) < (now or utcnow()):
                    continue
            out.append(update(con, p["id"], p["version"], {"local_date": d}, now))
        return out
