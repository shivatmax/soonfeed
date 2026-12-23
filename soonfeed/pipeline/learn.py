"""Learn from your own numbers. Code computes the statistics; the engine only puts them into words."""

from __future__ import annotations

import json
import re
from datetime import timedelta
from math import sqrt
from statistics import NormalDist, median
from zoneinfo import ZoneInfo

from .. import db, engine, posts, stories, workspace
from ..jobs import JobError, Tell, job
from ..posts import Invalid, parse_iso, utcnow
from .research import SAFETY, fence
from .write import _numbers, grounding_of, mark_gaps

WEEKDAYS = ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")
MEASURES = ("impressions", "reactions", "comments", "reposts", "saves", "followers_gained")
SHORT, MEDIUM = 280, 900  # characters
# readings are compared only at a like age: (name, youngest, oldest, the age it stands for). Best first.
AGES = (("day 7", timedelta(days=5), timedelta(days=10), timedelta(days=7)),
        ("day 3", timedelta(days=2, hours=12), timedelta(days=5), timedelta(days=3)),
        ("day 12", timedelta(days=10), timedelta(days=14), timedelta(days=12)),
        ("two weeks or more", timedelta(days=14), timedelta.max, timedelta.max))
ENOUGH = 5  # posts on each side before anything is said
SURE = 2.58  # how far the ranks must differ (about 1 in 100 by chance, stricter the more is compared), and by how much the middle
APART = 1.25
ALIKE = 4  # posts a range rests on


def opening(text: str) -> str:
    first = next((ln.strip() for ln in text.splitlines() if ln.strip()), "")
    if first.split(".")[0].endswith("?") or first.endswith("?"):
        return "question"
    if re.match(r"\W*\d", first):
        return "number"
    word = re.match(r"\W*([A-Za-z']+)", first)
    word = word.group(1).lower().split("'")[0] if word else ""
    return "first person" if word in ("i", "we", "my", "our") else "about the reader" if word in ("you", "your") else "statement"


def _at_age(readings: list[dict], start) -> dict[str, dict]:
    """age name -> this post's numbers, each from the reading closest to that age that has it."""
    out = {}
    for name, youngest, oldest, stands in AGES:
        near = [(parse_iso(r["captured_at"]) - start, r) for r in readings]
        near = [(a, r) for a, r in near if youngest <= a <= oldest]
        near = near[::-1] if stands == timedelta.max else sorted(near, key=lambda x: abs(x[0] - stands))
        numbers = {k: next((r[k] for _, r in near if r[k] is not None), None) for k in MEASURES}
        if any(v is not None for v in numbers.values()):
            out[name] = numbers
    return out


def features(platform: str, parts: list[dict]) -> dict:
    text = parts[0]["text"] if parts else ""
    kinds = [(m["asset"] or {}).get("kind") for p in parts for m in p["media"]]
    thread = platform == "x" and sum(p["role"] == "reply" and len(p["text"]) > 0 for p in parts) > 1
    return {"format": "thread" if thread else kinds[0] if kinds else "text only", "opening": opening(text), "media": "with media" if kinds else "no media",
            "length": f"under {SHORT}" if len(text) < SHORT else f"{SHORT} to {MEDIUM}" if len(text) < MEDIUM else f"over {MEDIUM}"}


def _aged(con) -> list[dict]:
    """Every published post with a known date and a reading at some like age."""
    readings: dict[int, list] = {}
    for r in db.rows(con, """SELECT m.* FROM metrics m JOIN posts p ON p.id = m.post_id
                             WHERE p.status = 'published' AND p.deleted_at IS NULL ORDER BY m.captured_at, m.id"""):
        readings.setdefault(r["post_id"], []).append(r)
    if not readings:
        return []
    marks = ",".join("?" * len(readings))
    zone, out = ZoneInfo(con.ws.tz), []
    for p in posts.load_many(con, f"id IN ({marks})", tuple(readings)):
        if not p["published_at"]:
            continue
        when = parse_iso(p["published_at"])
        ages = _at_age(readings[p["id"]], when)
        if ages:
            local = when.astimezone(zone)
            out.append({"id": p["id"], "platform": p["platform"], "published_at": p["published_at"], "ages": ages,
                        "weekday": WEEKDAYS[local.weekday()], "hour": f"{local.hour:02d}:00"} | features(p["platform"], p["parts"]))
    return sorted(out, key=lambda r: r["id"])


def _rows(aged: list[dict], platform: str, age: str) -> list[dict]:
    return [{k: v for k, v in r.items() if k != "ages"} | {"age": age} | {k: r["ages"][age][k] for k in MEASURES}
            for r in aged if r["platform"] == platform and age in r["ages"]]


def own_posts(con) -> list[dict]:
    """Published posts with numbers, all read at the same age on each platform: the age most of them have."""
    aged = _aged(con)
    out = []
    for platform in posts.PLATFORMS:
        out += max((_rows(aged, platform, name) for name, *_ in AGES), key=len)  # a tie goes to the first
    return sorted(out, key=lambda r: r["id"])


def compared(group: list[int], rest: list[int], sure: float = SURE) -> str:
    """Whether a group of views stands apart from the others (rank sum). Few posts, or a small gap, say nothing."""
    n, m = len(group), len(rest)
    if n < ENOUGH or m < ENOUGH:
        return "can't tell yet"
    wins = sum((a > b) + (a == b) / 2 for a in group for b in rest)
    z = (wins - n * m / 2) / sqrt(n * m * (n + m + 1) / 12)
    if sqrt(3 * n * m / (n + m + 1)) < sure:  # even the widest gap would not be enough with so few posts
        return "can't tell yet"
    ratio = (median(group) + 1) / (median(rest) + 1)
    if z >= sure and ratio >= APART:
        return "higher"
    if z <= -sure and ratio <= 1 / APART:
        return "lower"
    return "no clear difference"


def table(rows: list[dict]) -> list[dict]:
    """One line per platform and value, with how many posts it rests on. Missing numbers are left out, not counted as zero."""
    out = []
    for platform in ("linkedin", "x"):
        mine = [r for r in rows if r["platform"] == platform]
        waiting = []
        for dim in ("all", "format", "opening", "length", "media", "weekday", "hour"):
            groups: dict[str, list[dict]] = {}
            for r in mine:
                value = "all posts" if dim == "all" else r[dim]
                if value is not None:
                    groups.setdefault(value, []).append(r)
            for value, g in sorted(groups.items()):
                line = {"platform": platform, "by": dim, "value": value, "n": len(g)}
                for k in MEASURES:
                    have = [r[k] for r in g if r[k] is not None]
                    if have:
                        m = round(median(have), 1)
                        line[f"median_{k}"] = int(m) if m == int(m) else m
                if dim == "all":
                    line["age"] = g[0]["age"]
                else:
                    counted = [(r["id"], r["impressions"], r[dim] == value) for r in mine if r["impressions"] is not None]
                    waiting.append((line, [v for _, v, inside in counted if inside], [v for _, v, inside in counted if not inside],
                                    frozenset(frozenset(i for i, _, x in counted if x is side) for side in (True, False))))
                out.append(line)
        # two values of one thing, or two things that always go together, are one comparison
        tries = len({split for _, a, b, split in waiting if len(a) >= ENOUGH and len(b) >= ENOUGH})
        sure = max(SURE, NormalDist().inv_cdf(1 - 0.025 / max(1, tries)))  # many comparisons find something by luck alone
        for line, a, b, _ in waiting:
            line["compared"] = compared(a, b, sure)
    return out


def result(con, post: dict) -> dict | None:
    """What a post that is out did, next to the other posts read at the same age. None before there are like-age numbers."""
    aged = _aged(con)
    mine = next((r for r in aged if r["id"] == post["id"]), None)
    if not mine:
        return None
    age = next(name for name, *_ in AGES if name in mine["ages"])
    others = [r["impressions"] for r in _rows(aged, post["platform"], age) if r["id"] != post["id"] and r["impressions"] is not None]
    return {"tests": post["why"].get("tests", ""), "age": age, "numbers": {k: mine["ages"][age][k] for k in MEASURES if mine["ages"][age][k] is not None},
            "others": len(others), "usual": round(median(others)) if len(others) >= ENOUGH else None}


def range_for(con, post: dict) -> dict | None:
    """The views that posts like this planned one got. Past results only, and only from four or more."""
    mine = features(post["platform"], post["parts"])
    rows = [r for r in own_posts(con) if r["platform"] == post["platform"] and r["id"] != post["id"] and r["impressions"] is not None]
    for keys in (("format", "length", "opening"), ("format", "length"), ("format",)):
        views = [r["impressions"] for r in rows if all(r[k] == mine[k] for k in keys)]
        if len(views) >= ALIKE:
            return {"low": min(views), "high": max(views), "n": len(views), "age": rows[0]["age"]}
    return None


def invented(text: str, lines: list[dict], total: int) -> list[str]:
    """Numbers in the text that the computed table doesn't have."""
    allowed = {v for _, v in _numbers(json.dumps(lines).replace('"', " ").replace(":00", ":00 "))} | {"5", str(total), "00"}
    body = re.sub(r"(?m)^\s*(?:#+\s*)?\d{1,2}[.)]\s", "", text)
    body = re.sub(r"\b(\d{1,2}):(\d\d)\b", r"\1 \2", body)
    return list(dict.fromkeys(raw for raw, v in _numbers(body) if v not in allowed))


def prompt(current: str, lines: list[dict], total: int) -> str:
    shown = "\n".join(" | ".join(f"{k}={v}" for k, v in line.items()) for line in lines)
    return (f"<current_playbook>\n{current}\n</current_playbook>\n\n<computed_table total_posts=\"{total}\">\n{shown}\n</computed_table>\n\n"
            "Rewrite the playbook in Markdown. Start with '# Playbook'. Sections: '## What works for us', '## Starting points', "
            "'## Next experiments'. Every rule about what works names its evidence with a median and n copied from the table; "
            "n below 5 means write the word tentative. Say something does better or worse only where the table says compared=higher or "
            "compared=lower; where it says can't tell yet or no clear difference, say that, and never name it as working. A difference is not proof of a cause. Write no number, percentage, ratio or date that is not in the table: "
            "say other quantities in words, and do not work out new numbers. Keep general advice that is still useful. Short, plain, no dashes. "
            "Answer with the Markdown only.")


def _clean(answer: str) -> str:
    m = re.fullmatch(r"\s*```(?:markdown|md)?\n(.*?)\n```\s*", answer, re.DOTALL)
    return (m.group(1) if m else answer).strip() + "\n"


def _problem(text: str, lines: list[dict], total: int) -> str:
    if not text.startswith("# ") or "playbook" not in text.splitlines()[0].lower() or "\n## " not in text or len(text) > 20_000:
        return "That is not a playbook: start with '# Playbook' and use '## ' sections."
    bad = invented(text, lines, total)
    return f"These numbers are not in the table: {', '.join(bad[:8])}. Remove them." if bad else ""


def keep_old(ws: workspace.Workspace, old: str) -> str:
    name, n = f"playbook-{utcnow():%Y%m%d-%H%M%S}.md", 1
    while (ws.root / "backups" / name).exists():
        n += 1
        name = f"playbook-{utcnow():%Y%m%d-%H%M%S}-{n}.md"
    workspace.write_atomic(ws.root / "backups" / name, old)
    return name


def _check(con, input: dict) -> None:
    if input:
        raise Invalid("learn takes no input")
    ok, why = engine.ready()
    if not ok:
        raise Invalid(why)
    if not own_posts(con):
        raise Invalid("No numbers to compare yet. Add numbers about 3 or 7 days after a post is out, then try again.")


@job("learn", _check)
def run(con, input: dict, tell: Tell) -> dict:
    rows = own_posts(con)
    lines = table(rows)
    old = con.ws.read("playbook.md")
    ask = prompt(old, lines, len(rows))
    tell(f"Putting {len(rows)} posts into words")
    try:
        text = _clean(engine.ask(ask, stop=tell.check))
        why = _problem(text, lines, len(rows))
        if why:
            tell("Asking once more")
            text = _clean(engine.ask(f"{ask}\n\nYour last answer was refused. {why}", stop=tell.check))
            why = _problem(text, lines, len(rows))
    except engine.EngineError as e:
        raise JobError(str(e)) from e
    if why:
        raise JobError(f"The playbook was left as it was. {why}")
    tell.check()
    if con.ws.read("playbook.md") != old:
        raise JobError("The playbook changed while this was running, so it was left alone. Try again.")
    kept = keep_old(con.ws, old)
    con.ws.write("playbook.md", text)
    return {"posts": len(rows), "table": lines, "old": kept}


# ---------------------------------------------------------------- a reply to a comment

MAX_COMMENT = 2000
REPLIER = ("You draft one short reply to a comment under a post, for its author to read, change and post by hand. Every claim comes from <facts>, <stories> "
           "or the post. When the comment asks for something they do not say, do not guess: say you will check, or write [NEED: what]. "
           "No dashes as punctuation. " + SAFETY)


def _check_reply(con, input: dict) -> None:
    if set(input) != {"post_id", "comment"} or not isinstance(input["post_id"], int) or not isinstance(input["comment"], str):
        raise Invalid("a reply needs post_id and comment")
    if not input["comment"].strip() or len(input["comment"]) > MAX_COMMENT:
        raise Invalid(f"paste the comment, up to {MAX_COMMENT} characters")
    try:
        out = posts.load(con, input["post_id"])["status"] == "published"
    except (KeyError, OverflowError) as e:
        raise Invalid("there is no such post") from e
    if not out:
        raise Invalid("replies are for posts that are out")
    ok, why = engine.ready()
    if not ok:
        raise Invalid(why)


@job("reply", _check_reply)
def run_reply(con, input: dict, tell: Tell) -> dict:
    post = posts.load(con, input["post_id"])
    said = "\n\n".join(p["text"] for p in post["parts"])
    facts, voice = con.ws.read("facts.md"), con.ws.read("voice.md")
    ask = (f"<facts>\n{facts}\n</facts>\n<stories>\n{stories.tail(con.ws)}\n</stories>\n<voice>\n{voice}\n</voice>\n<post platform=\"{post['platform']}\">\n{said}\n</post>\n\n"
           f"{fence('comment', input['comment'].strip())}\n\nWrite the reply to that comment, at most 280 characters. Answer with the reply only.")
    tell("Writing a reply")
    try:
        text = engine.ask(ask, system=REPLIER, stop=tell.check).strip()[:1500]
    except engine.EngineError as e:
        raise JobError(str(e)) from e
    if any(name.strip() and name.strip().casefold() in text.casefold() for name in con.ws.settings["never_say"]):
        raise JobError("The reply used a word you never want said, so it was thrown away. Try again.")
    return {"reply": mark_gaps(text, grounding_of(facts, stories.facts(con.ws), said))}
