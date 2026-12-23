"""`soonfeed handover`: a post's files on the clipboard or in Finder, for the person to put in the composer. JSON out."""

from __future__ import annotations

from .. import db, handover, workspace


def run(a) -> None:
    from ..cli import out
    con = db.connect(workspace.get(a.project))
    try:
        files = (handover.reveal if a.reveal else handover.copy)(con, a.post, a.part)
    except KeyError as e:
        raise handover.Invalid("there is no such post or file") from e
    out({"files": files})


def add(sub) -> None:
    s = sub.add_parser("handover", help="put a post's files on this Mac's clipboard, for the person to paste")
    s.add_argument("project")
    s.add_argument("post", type=int)
    s.add_argument("--part", type=int, default=0, help="0 is the post itself, 1 the first reply or comment")
    s.add_argument("--reveal", action="store_true", help="show the files in Finder instead")
    s.set_defaults(fn=run)
