"""The story bank: a few questions before writing, and the answers, kept in memory/stories.md.

Answers count as facts, so only the person's own words belong there. Projects without the file work as before.
"""

from __future__ import annotations

import re
from datetime import datetime
from zoneinfo import ZoneInfo

from . import db
from .posts import Invalid
from .workspace import locked

FILE = "stories.md"
HEAD = "# Stories\n\nThings that happened, in your words. Posts may use them like facts.\n"
TAIL = 8000  # what the writer and judge read: the newest entries

# (key, question, how the idea may already answer it)
QUESTIONS = (
    ("happened", "What happened?", r"(?s)^(?:\W*\w+){25,}"),
    ("detail", "Is there a number or a detail you remember?", r"\d"),
    ("hard", "What was hard, or what surprised you?", r"(?i)\b(?:hard|difficult|surpris\w*|broke|bug|fail\w*|stuck|mistake|wrong)\b"),
    ("who", "Who does this help?", r"(?i)\b(?:helps?|for (?:people|anyone|teams|developers|students|founders|\w+ who))\b"),
    ("show", "What could you show? A screen, a clip, a picture.", r"(?i)\b(?:screenshot|video|demo|clip|picture|photo|recording)\b"),
)


def about(con, idea_id: int | None = None, brief: str = "") -> tuple[str, str]:
    """(a short name for the entry, everything known about this post so far)."""
    text = (brief or "").strip()
    if idea_id is not None:
        got = db.rows(con, "SELECT title, body FROM ideas WHERE id = ?", idea_id) if 0 < idea_id < 2**63 else []
        if not got:
            raise Invalid("That idea is no longer there.")
        text = "\n".join(x for x in (got[0]["title"], got[0]["body"], text) if x)
    return text.split("\n")[0][:120], text


def questions(con, idea_id: int | None = None, brief: str = "") -> list[dict]:
    """Three to five fixed questions, leaving out what the idea already answers while enough remain."""
    text = about(con, idea_id, brief)[1]
    open_ = [k for k, _, seen in QUESTIONS if not re.search(seen, text)]
    audience = con.ws.read("audience.md")
    if audience.strip() and "[NEED" not in audience:
        open_ = [k for k in open_ if k != "who"]
    open_ += [k for k, *_ in QUESTIONS if k not in open_][:max(0, 3 - len(open_))]
    return [{"key": k, "question": q} for k, q, _ in QUESTIONS if k in open_]


def _line(text: str, limit: int) -> str:
    return " ".join(str(text).split())[:limit]


def save(con, answers: list[dict], idea_id: int | None = None, brief: str = "") -> int:
    """Add one dated entry with the answered questions. Returns how many answers were kept."""
    kept = []
    for a in answers[:8]:
        said = re.sub(r"(?m)^\s*#+\s+", "", str(a.get("answer") or "")).strip()[:2000]
        if said:
            kept.append((_line(a.get("question") or "What happened?", 200), said))
    if not kept:
        return 0
    name = about(con, idea_id, brief)[0]
    day = datetime.now(ZoneInfo(con.ws.tz)).date().isoformat()
    entry = f"## {day} {_line(name, 120)}".rstrip() + "".join(f"\n\n**{q}**\n{said}" for q, said in kept) + "\n"
    with locked(con.ws.root):
        old = con.ws.read(FILE).rstrip() or HEAD.rstrip()
        con.ws.write(FILE, f"{old}\n\n{entry}")
    return len(kept)


def facts(ws) -> str:
    """Only what the person said: headings, dates and the questions themselves ground nothing."""
    return "\n".join(x for x in ws.read(FILE).splitlines() if not re.match(r"#{1,6} |\*\*.*\*\*\s*$", x))


def tail(ws) -> str:
    text = ws.read(FILE).strip()
    if len(text) <= TAIL:
        return text
    cut = text.find("\n## ", len(text) - TAIL)
    return text[cut:].strip() if cut >= 0 else text[-TAIL:]
