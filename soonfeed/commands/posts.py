"""`soonfeed post ...`: list, read, draft, change and check posts in your own words. JSON out.

Nothing here approves a post, hands it over or marks it as published. Only a person does that, in the app.
"""

from __future__ import annotations

import argparse
import json
import sqlite3
import sys
from functools import wraps
from pathlib import Path
from zoneinfo import ZoneInfo

from .. import db, golive, posts, repeats, slots, workspace
from ..pipeline import ideas, write
from ..posts import Invalid

ONLY_A_PERSON = "Only a person approves a post, hands it over or marks it as published, in the app: run `soonfeed serve` and ask them to look."
FIELDS = {"title", "note", "date", "time", "campaign", "parts"}
PERSON_FIELDS = {"status", "approved", "approved_at", "handed_over_at", "published_at", "url"}
COLUMN = {"date": "local_date", "time": "local_time", "campaign": "sequence_id"}  # our word -> the post's own name for it
FILE_HELP = ('One JSON object, from a file or stdin ("--json -"): {"platform": "x", "title": "", "note": "", "date": "YYYY-MM-DD", "time": "HH:MM", '
             '"campaign": 1, "parts": [{"text": "the post", "media": [{"asset_id": 3, "alt_text": "what it shows"}]}, '
             '{"role": "reply", "text": "...", "delay_min": 5}]}. Only platform and parts are needed. The first part is the post. '
             'Later parts are "reply", or "first_comment" on LinkedIn; delay_min counts from the part above. '
             "The date and time are in the project's time zone.")


class Parser(argparse.ArgumentParser):
    """A mistake in the command is one sentence and exit code 1, like every other error."""

    def error(self, message: str):
        self.exit(1, f"{message}. See `{self.prog} --help`.\n")


def command(fn):
    """Open the project, print what `fn` returns, and turn odd values into one sentence."""
    @wraps(fn)
    def run(a) -> None:
        from ..cli import out
        try:
            out(fn(db.connect(workspace.get(a.project)), a))
        except OverflowError as e:
            raise Invalid("that number is far too large") from e
        except (ValueError, sqlite3.Error) as e:
            raise Invalid(" ".join(str(e).split())) from e
    return run


def row(con, p: dict) -> dict:
    return {"id": p["id"], "platform": p["platform"], "state": p["state"], "status": p["status"], "title": p["title"], "date": p["local_date"],
            "time": p["local_time"], "tz": p["tz"], "campaign": p["sequence_id"], "version": p["version"], "ready": checks(con, p)["ok"], "needs": p["needs"]}


def noted(con, p: dict) -> list[dict]:
    return checks(con, p)["findings"] + repeats.hints(p, posts.load_many(con))


def view(con, p: dict) -> dict:
    """The whole post in the same words a file uses, so `parts` can be changed and sent back."""
    parts = [{"role": x["role"], "text": x["text"], "delay_min": x["delay_min"],
              "media": [{k: m[k] for k in ("asset_id", "alt_text", "poster_asset_id")} for m in x["media"]]} for x in p["parts"]]
    return row(con, p) | {"note": p["note"], "label": p["label"], "url": p["url"], "published_at": p["published_at"], "parts": parts,
                          "findings": noted(con, p)}


def checks(con, p: dict) -> dict:
    return posts.checks(p, tuple(con.ws.settings["never_say"]))


# ---------------------------------------------------------------- what was given

def _is(value, kind: type, what: str, *, empty: bool = True):
    if value is None and empty:
        return value
    if type(value) is not kind:
        raise Invalid(f"{what} must be {'a whole number' if kind is int else 'a list' if kind is list else 'text in quotes'}")
    return value


def _known(given, allowed: set, what: str) -> dict:
    if not isinstance(given, dict):
        raise Invalid(f"{what} must be a JSON object")
    if extra := sorted(set(given) - allowed):
        raise Invalid(f"{what} has no field called {', '.join(extra)}; it takes {', '.join(sorted(allowed))}")
    return given


def _parts(given: list) -> list[dict]:
    """A misspelt field is refused, never dropped: it held somebody's words."""
    if not given:
        raise Invalid("parts needs at least one part, the post itself")
    for i, p in enumerate(given, 1):
        where = f"part {i}"
        _known(p, {"role", "text", "delay_min", "media"}, where)
        _is(p.get("role"), str, f"{where}: role")
        _is(p.get("text"), str, f"{where}: text")
        _is(p.get("delay_min"), int, f"{where}: delay_min")
        for m in _is(p.get("media"), list, f"{where}: media") or []:
            _known(m, {"asset_id", "alt_text", "poster_asset_id"}, f"{where}: media")
            _is(m.get("asset_id"), int, f"{where}: asset_id", empty=False)
            _is(m.get("alt_text"), str, f"{where}: alt_text")
            _is(m.get("poster_asset_id"), int, f"{where}: poster_asset_id")
    return given


def _file(name: str, allowed: set) -> dict:
    try:
        text = sys.stdin.read() if name == "-" else Path(name).read_text(encoding="utf-8")
        got = json.loads(text)
    except OSError as e:
        raise Invalid(f"can't read {name}: {e.strerror}") from e
    except UnicodeDecodeError as e:
        raise Invalid(f"{name} is not a text file") from e
    except json.JSONDecodeError as e:
        raise Invalid(f"{'stdin' if name == '-' else name} is not JSON: {e}") from e
    if not isinstance(got, dict):
        raise Invalid("give one JSON object, one post at a time")
    if set(got) & PERSON_FIELDS:
        raise Invalid(ONLY_A_PERSON)
    _known(got, allowed, "the post")
    for key in ("platform", "title", "note", "date", "time"):
        _is(got.get(key), str, key)
    _is(got.get("campaign"), int, "campaign")
    if "parts" in got:
        _parts(_is(got["parts"], list, "parts", empty=False))
    return got


def _media(given: list[str]) -> list[dict]:
    out = []
    for item in given:
        number, _, alt = item.partition("=")
        if not number.isdecimal():
            raise Invalid('--media needs a number from `soonfeed files`, like "3=What the picture shows"')
        out.append({"asset_id": int(number), "alt_text": alt})
    return out


def given(a, allowed: set) -> dict:
    """The file, if there is one, with what the flags say on top."""
    got = _file(a.json, allowed) if a.json else {}
    if "parts" in got and (a.text is not None or a.media):
        raise Invalid("give the words in the file or with --text and --media, not both")
    return got | {k: getattr(a, k) for k in ("platform", "title", "note", "date", "time", "campaign") if getattr(a, k, None) is not None}


# ---------------------------------------------------------------- commands

@command
def run_list(con, a):
    if a.campaign is not None and not any(s["id"] == a.campaign for s in posts.sequences(con)):
        raise Invalid(f"there is no campaign #{a.campaign}")
    return [row(con, p) for p in posts.load_many(con) if (a.campaign is None or p["sequence_id"] == a.campaign)
            and (a.platform is None or p["platform"] == a.platform) and (a.state is None or p["state"] == a.state)]


@command
def run_show(con, a):
    return view(con, posts.load(con, a.post))


@command
def run_draft(con, a):
    got = given(a, FIELDS | {"platform"})
    if not got.get("platform"):
        raise Invalid("say which platform: linkedin or x")
    parts = got.get("parts")
    if parts is None:
        if not (a.text or "").strip() and not a.media:
            raise Invalid("give the words with --text, or a whole post with --json")
        parts = [{"text": a.text or "", "media": _media(a.media)}]
    with db.tx(con):
        if a.idea is not None:
            ideas.update(con, a.idea, {"status": "used"})
        p = posts.create(con, got["platform"], parts=parts, title=got.get("title") or "", local_date=got.get("date"), local_time=got.get("time"),
                         sequence_id=got.get("campaign"), idea_id=a.idea, status="idea" if a.option else "draft")
        if got.get("note"):
            p = posts.update(con, p["id"], p["version"], {"note": got["note"]})
    return view(con, p)


@command
def run_edit(con, a):
    got = given(a, FIELDS)
    if a.no_time:
        got |= {"date": None, "time": None}
    if a.no_campaign:
        got["campaign"] = None
    changes = {COLUMN.get(k, k): v for k, v in got.items()} | ({"status": "idea"} if a.option else {})
    with db.tx(con):
        if got.get("date") or got.get("time"):  # typed in the project's zone, whatever zone the post was planned in
            cur = posts.load(con, a.post)
            changes["tz"] = con.ws.tz
            if cur["scheduled_at"] and cur["tz"] != con.ws.tz:  # the part that was not typed is the project's too
                at = posts.parse_iso(cur["scheduled_at"]).astimezone(ZoneInfo(con.ws.tz))
                changes = {"local_date": at.strftime("%Y-%m-%d"), "local_time": at.strftime("%H:%M")} | changes
        if a.text is not None or a.media:  # the post itself; its replies and comments stay as they are
            parts = posts.content_of(posts.load(con, a.post))["parts"]
            parts[0] |= ({"text": a.text} if a.text is not None else {}) | ({"media": _media(a.media)} if a.media else {})
            changes["parts"] = parts
        if not changes:
            raise Invalid("there is nothing to change: name a field, for example --text or --date")
        return view(con, posts.update(con, a.post, a.version, changes))


@command
def run_check(con, a):
    p = posts.load(con, a.post)
    got = checks(con, p)
    return {"id": p["id"], "version": p["version"], "ready": got["ok"], "findings": noted(con, p), "needs": p["needs"]}


@command
def run_judge(con, a):
    return write.judge_post(con, a.post)


@command
def run_kit(con, a):
    return golive.kit(posts.load(con, a.post))


@command
def run_next_slot(con, a):
    slot = slots.next_free(con, a.post)
    if a.version is None:
        return slot | {"moved": False}
    return view(con, posts.update(con, a.post, a.version, slot)) | {"moved": True}


def refuse(a) -> None:
    raise Invalid(ONLY_A_PERSON)


def _fields(s: argparse.ArgumentParser) -> None:
    s.add_argument("--json", metavar="FILE", help='the whole post from a file, or "-" for stdin')
    s.add_argument("--text", help="the words of the post itself")
    s.add_argument("--media", action="append", default=[], metavar="ID=ALT", help='a file from `soonfeed files` and what it shows, like "3=The search window"; can repeat')
    s.add_argument("--title", help="a name for you; it is never posted")
    s.add_argument("--note", help="a note for the person; it is never posted")
    s.add_argument("--date", metavar="YYYY-MM-DD", help="in the project's time zone")
    s.add_argument("--time", metavar="HH:MM", help="in the project's time zone")
    s.add_argument("--campaign", type=int, metavar="ID")


def add(sub) -> None:
    top = sub.add_parser("post", help="list, read, draft, change and check posts in your own words", description=ONLY_A_PERSON)
    inner = top.add_subparsers(dest="what", required=True, parser_class=Parser, metavar="{list,show,draft,edit,check,judge,kit,next-slot}")

    def one(name: str, text: str, fn, **more) -> argparse.ArgumentParser:
        s = inner.add_parser(name, help=text, description=f"{text[0].upper()}{text[1:]}.", **more)
        s.add_argument("project")
        s.set_defaults(fn=fn)
        return s

    s = one("list", "every post in short: id, state, day, campaign, version", run_list)
    s.add_argument("--campaign", type=int, metavar="ID")
    s.add_argument("--platform", choices=posts.PLATFORMS)
    s.add_argument("--state", choices=("idea", "draft", "needs", "approved", "planned", "handed_over", "missed", "posted", "skipped"))
    one("show", "one whole post, with what the checks found", run_show).add_argument("post", type=int)
    s = one("draft", "save a new draft from your own words", run_draft, epilog=FILE_HELP)
    s.add_argument("--platform", choices=posts.PLATFORMS)
    _fields(s)
    s.add_argument("--idea", type=int, metavar="ID", help="the idea it comes from, which is then marked as used; give the LinkedIn and the X post "
                   "the same one to show them together")
    s.add_argument("--option", action="store_true", help="save it as an option to choose from instead of a draft; with --date it is an option for that day")
    s = one("edit", "change a post; new words or media need a fresh approval", run_edit, epilog=FILE_HELP + " Fields you leave out stay as they are. A new date or time "
            "moves the post to the project's time zone.")
    s.add_argument("post", type=int)
    s.add_argument("--version", type=int, required=True, help="the version you read, so nobody's change is lost")
    _fields(s)
    s.add_argument("--no-time", action="store_true", help="take its day and time away")
    s.add_argument("--option", action="store_true", help="make it an option to choose from: it keeps its day, and loses its approval")
    s.add_argument("--no-campaign", action="store_true", help="take it out of its campaign")
    one("check", "what stops a post from being approved, and what is worth a look", run_check).add_argument("post", type=int)
    one("judge", "a fresh reader from the writing engine scores one post; changes nothing", run_judge).add_argument("post", type=int)
    one("kit", "the steps the person follows to put it out, for reading only", run_kit).add_argument("post", type=int)
    s = one("next-slot", "the next free day and usual time for a post; with --version it moves there, which never approves it", run_next_slot)
    s.add_argument("post", type=int)
    s.add_argument("--version", type=int, help="move it, giving the version you read")
    for name in ("approve", "unapprove", "hand-over", "publish", "published"):
        s = inner.add_parser(name, add_help=False, prefix_chars="\0")  # whatever follows, the answer is the same
        s.add_argument("rest", nargs="*")
        s.set_defaults(fn=refuse)
