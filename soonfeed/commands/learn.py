"""`soonfeed learn <project>`: rewrite the playbook from the project's own numbers."""

from __future__ import annotations

from .. import db, workspace
from ..pipeline import learn
from .research import run_job


def run(a) -> None:
    from ..cli import out
    con = db.connect(workspace.get(a.project))
    out(learn.table(learn.own_posts(con)) if a.table else run_job(con, "learn", {}))


def add(sub) -> None:
    s = sub.add_parser("learn", help="rewrite the playbook from your numbers")
    s.add_argument("project")
    s.add_argument("--table", action="store_true", help="only print the computed numbers; needs no engine")
    s.set_defaults(fn=run)
