"""`soonfeed ideas <project>` and `soonfeed write <project>`: for people and agents, JSON out."""

from __future__ import annotations

from .. import db, posts, workspace
from ..pipeline import ideas
from .research import run_job


def run_ideas(a) -> None:
    from ..cli import out
    con = db.connect(workspace.get(a.project))
    if a.add:
        out(ideas.create(con, a.add, a.body))
    elif a.suggest:
        result = run_job(con, "ideas", {})
        out(result | {"ideas": [ideas.get(con, i) for i in result["added"]]})
    else:
        out(ideas.ideas(con))


def run_write(a) -> None:
    from ..cli import out
    con = db.connect(workspace.get(a.project))
    if a.post is not None:
        result = run_job(con, "improve", {"post_id": a.post, "wish": a.wish or ""})
        out(result | {"post": posts.load(con, a.post)})
        return
    result = run_job(con, "write", {"idea_id": a.idea, "brief": a.brief or "", "platforms": a.platform or ["linkedin", "x"], "count": a.count})
    out(result | {"drafts": [posts.load(con, p["id"]) for p in result["posts"]]})


def add(sub) -> None:
    s = sub.add_parser("ideas", help="list, add or suggest ideas")
    s.add_argument("project")
    s.add_argument("--add", metavar="TITLE")
    s.add_argument("--body", default="")
    s.add_argument("--suggest", action="store_true", help="ask the writing engine for up to six")
    s.set_defaults(fn=run_ideas)
    s = sub.add_parser("write", help="write options from an idea or a brief, or improve a draft (approves nothing)")
    s.add_argument("project")
    g = s.add_mutually_exclusive_group(required=True)
    g.add_argument("--idea", type=int)
    g.add_argument("--brief")
    g.add_argument("--post", type=int, help="improve this draft; needs --wish")
    s.add_argument("--wish")
    s.add_argument("--platform", action="append", choices=list(posts.PLATFORMS), help="default both")
    s.add_argument("--count", type=int, default=3, choices=(1, 2, 3))
    s.set_defaults(fn=run_write)
