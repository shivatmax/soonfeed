"""`soonfeed questions`, `story`, `gold` and `voice`: the story bank and the person's own voice, JSON out."""

from __future__ import annotations

from pathlib import Path

from .. import db, stories, voice, workspace
from ..posts import PLATFORMS, Invalid


def _open(a):
    return db.connect(workspace.get(a.project))


def run_questions(a) -> None:
    from ..cli import out
    out(stories.questions(_open(a), a.idea, a.brief or ""))


def run_story(a) -> None:
    from ..cli import out
    con = _open(a)
    if not a.answer:
        out({"stories": con.ws.read(stories.FILE)})
        return
    answers = [dict(zip(("question", "answer"), x.split("=", 1), strict=True)) if "=" in x else {"question": "", "answer": x} for x in a.answer]
    out({"saved": stories.save(con, answers, a.idea, a.brief or "")})


def run_gold(a) -> None:
    from ..cli import out
    con = _open(a)
    if a.post is not None:
        out({"file": voice.keep_post(con, a.post)})
        return
    if not a.platform or not (a.text or a.file):
        raise Invalid("give --post, or --platform with --text or --file")
    out({"file": voice.add_gold(con.ws, a.platform, a.text or Path(a.file).read_text(encoding="utf-8"))})


def run_voice(a) -> None:
    from ..cli import out
    con = _open(a)
    out({"suggestion": voice.suggestion(con), "edited_posts": [{"id": p["id"], "title": p["title"]} for p in voice.edit_pairs(con)[:10]]})


def add(sub) -> None:
    def one(name: str, text: str, fn):
        s = sub.add_parser(name, help=text, description=f"{text[0].upper()}{text[1:]}.")
        s.add_argument("project")
        s.set_defaults(fn=fn)
        return s

    for s in (one("questions", "a few questions to ask the person before writing", run_questions),
              st := one("story", "read the story bank, or add what the person told you (it counts as fact)", run_story)):
        s.add_argument("--idea", type=int, metavar="ID")
        s.add_argument("--brief")
    st.add_argument("--answer", action="append", default=[], metavar="QUESTION=ANSWER", help="the person's own words; can repeat")
    s = one("gold", "keep a past post as an example of the person's voice", run_gold)
    s.add_argument("--platform", choices=list(PLATFORMS))
    s.add_argument("--text")
    s.add_argument("--file")
    s.add_argument("--post", type=int, metavar="ID", help="a published post")
    one("voice", "a rule learned from the person's edits; only they accept it, in the app", run_voice)
