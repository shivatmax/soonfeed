"""Learn from your own numbers. Code computes the statistics; the engine only puts them into words."""

from __future__ import annotations

import json
import re
from statistics import median
from zoneinfo import ZoneInfo

from .. import db, engine, posts, workspace
from ..jobs import JobError, Tell, job
from ..posts import Invalid, parse_iso, utcnow
from .write import _numbers

WEEKDAYS = ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")
MEASURES = ("impressions", "reactions", "comments")
SHORT, MEDIUM = 280, 900  # characters


def opening(text: str) -> str:
    first = next((ln.strip() for ln in text.splitlines() if ln.strip()), "")
    if first.split(".")[0].endswith("?") or first.endswith("?"):
        return "question"
    if re.match(r"\W*\d", first):
        return "number"
    word = re.match(r"\W*([A-Za-z']+)", first)
    word = word.group(1).lower().split("'")[0] if word else ""
    return "first person" if word in ("i", "we", "my", "our") else "about the reader" if word in ("you", "your") else "statement"


def own_posts(con) -> list[dict]:
    """Published posts that have numbers, each with its latest ones."""
    rows = db.rows(con, """SELECT p.id, p.platform, p.published_at, m.impressions, m.reactions, m.comments FROM posts p
                           JOIN metrics m ON m.id = (SELECT id FROM metrics WHERE post_id = p.id ORDER BY captured_at DESC, id DESC LIMIT 1)
                           WHERE p.status = 'published' AND p.deleted_at IS NULL ORDER BY p.id""")
    rows = [r for r in rows if any(r[k] is not None for k in MEASURES)]
    if not rows:
        return []
    marks = ",".join("?" * len(rows))
    loaded = {p["id"]: p for p in posts.load_many(con, f"id IN ({marks})", tuple(r["id"] for r in rows))}
    zone = ZoneInfo(con.ws.tz)
    for r in rows:
        parts = loaded[r["id"]]["parts"]
        text = parts[0]["text"] if parts else ""
        kinds = [(m["asset"] or {}).get("kind") for p in parts for m in p["media"]]
        thread = r["platform"] == "x" and sum(p["role"] == "reply" and len(p["text"]) > 0 for p in parts) > 1
        when = parse_iso(r["published_at"]).astimezone(zone) if r["published_at"] else None
        r |= {"format": "thread" if thread else kinds[0] if kinds else "text only", "opening": opening(text), "media": "with media" if kinds else "no media",
              "length": f"under {SHORT}" if len(text) < SHORT else f"{SHORT} to {MEDIUM}" if len(text) < MEDIUM else f"over {MEDIUM}",
              "weekday": WEEKDAYS[when.weekday()] if when else None, "hour": f"{when.hour:02d}:00" if when else None}
    return rows


def table(rows: list[dict]) -> list[dict]:
    """One line per platform and value, with how many posts it rests on. Missing numbers are left out, not counted as zero."""
    out = []
    for platform in ("linkedin", "x"):
        mine = [r for r in rows if r["platform"] == platform]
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
                out.append(line)
    return out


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
            "n below 5 means write the word tentative. Write no number, percentage, ratio or date that is not in the table: "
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
        raise Invalid("No numbers yet. Add the numbers of a post that is out, then try again.")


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
