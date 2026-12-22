"""`soonfeed alarms <project>`: a calendar file of every coming moment that needs you."""

from __future__ import annotations

import sys
from pathlib import Path

from .. import db, golive, posts, workspace


def run(a) -> None:
    con = db.connect(workspace.get(a.project))
    try:
        data = golive.ics(golive.alarm_posts(con), con.ws.slug).encode("utf-8")
    except KeyError as e:
        raise posts.Invalid("Nothing needs an alarm right now.") from e
    if a.out:
        Path(a.out).write_bytes(data)
        print(f"Written to {a.out}. Open it in your calendar.", file=sys.stderr)
    else:
        sys.stdout.write(data.decode("utf-8"))


def add(sub) -> None:
    s = sub.add_parser("alarms", help="calendar file (.ics) with what you have to do and when")
    s.add_argument("project")
    s.add_argument("--out", help="write to this file instead of the screen")
    s.set_defaults(fn=run)
