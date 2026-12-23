"""`soonfeed record PROJECT steps.json`: film a web app running on this computer, following the steps. JSON out."""

from __future__ import annotations

import json
import sys
from pathlib import Path

from .. import db, workspace
from ..posts import Invalid
from ..video import record


def run(a) -> None:
    from ..cli import out
    con = db.connect(workspace.get(a.project))
    try:
        given = json.loads(Path(a.steps).read_text(encoding="utf-8"))
    except json.JSONDecodeError as e:
        raise Invalid(f"{a.steps} is not JSON: {e}") from e
    out(record.record(con, given, lambda text: print(text, file=sys.stderr)))


def add(sub) -> None:
    s = sub.add_parser("record", help="film a web app running on this computer, following a steps file")
    s.add_argument("project")
    s.add_argument("steps", help="a JSON file: url, steps, private, allow_hosts (see the make-visuals skill)")
    s.set_defaults(fn=run)
