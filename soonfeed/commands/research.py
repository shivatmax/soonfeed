"""`soonfeed research <project>`: read what's new, or add a link or feed, and print JSON."""

from __future__ import annotations

from .. import db, jobs, workspace
from ..pipeline import research


def run_job(con, kind: str, input: dict) -> dict:
    """Run one job here and wait. A failed one ends the command with its sentence."""
    jobs.load_kinds()
    done = jobs.run_now(con, jobs.create(con, kind, input))
    if done["status"] != "done":
        raise RuntimeError(done["error"] or f"The job was {done['status']}.")
    return done["result"]


def run(a) -> None:
    from ..cli import out
    con = db.connect(workspace.get(a.project))
    if a.link:
        out(research.add_link(con, a.link))
    elif a.feed:
        out(research.add_feed(con, a.feed))
    elif a.list:
        out(research.sources(con, saved=a.saved, limit=a.limit))
    else:
        result = run_job(con, "research", {"topics": a.topic, "sources": a.source})
        out(result | {"top": research.sources(con, limit=a.limit)})


def add(sub) -> None:
    s = sub.add_parser("research", help="read what's new about the project's topics")
    s.add_argument("project")
    s.add_argument("--topic", action="append", default=[], help="instead of the project's topics; can repeat")
    s.add_argument("--source", action="append", default=[], choices=list(research.SOURCES), help="only these; can repeat")
    s.add_argument("--link", help="save one public page")
    s.add_argument("--feed", help="add an RSS or Atom feed")
    s.add_argument("--list", action="store_true", help="only print what is stored")
    s.add_argument("--saved", action="store_true")
    s.add_argument("--limit", type=int, default=10)
    s.set_defaults(fn=run)
