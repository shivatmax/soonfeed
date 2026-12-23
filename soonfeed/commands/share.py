"""`soonfeed share <project> --out feed.html`: the planned feeds as one file to send to someone."""

from __future__ import annotations

from pathlib import Path

from .. import db, share, workspace


def run(a) -> None:
    from ..cli import out
    html = share.page(db.connect(workspace.get(a.project)), a.days, a.drafts)
    workspace.write_atomic(Path(a.out), html)
    out({"file": str(Path(a.out).resolve())})


def add(sub) -> None:
    s = sub.add_parser("share", help="one HTML file of the planned feeds, to send to someone")
    s.add_argument("project")
    s.add_argument("--out", required=True, help="where to write it, e.g. feed.html")
    s.add_argument("--days", type=int, default=14, help="how far ahead, 1 to 90")
    s.add_argument("--drafts", action="store_true", help="include drafts that are not approved yet")
    s.set_defaults(fn=run)
