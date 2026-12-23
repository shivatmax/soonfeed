"""`soonfeed numbers due|add|import|range|reply`: how published posts did, what to expect, and help answering comments."""

from __future__ import annotations

from pathlib import Path

from .. import db, numbers, posts, workspace
from ..pipeline import learn
from ..posts import Invalid
from .research import run_job


def _con(slug: str):
    return db.connect(workspace.get(slug))


def run_due(a) -> None:
    from ..cli import out
    out(numbers.due(_con(a.project)))


def run_add(a) -> None:
    from ..cli import out
    pairs = [v.partition("=") for v in a.values]
    if not all(sep for _, sep, _ in pairs):
        raise Invalid("write numbers as name=value, for example impressions=1.2K")
    out(numbers.add(_con(a.project), a.post, {k: v for k, _, v in pairs}, a.at, "typed"))


def run_import(a) -> None:
    from ..cli import out
    path = Path(a.file)
    with path.open("rb") as f:
        data = f.read(numbers.MAX_FILE + 1)
    fn = numbers.apply if a.apply else numbers.preview
    out(fn(_con(a.project), data, path.name, numbers.parse_mapping(a.mapping), a.sheet))


def run_range(a) -> None:
    from ..cli import out
    con = _con(a.project)
    post = posts.load(con, a.post)
    out({"result": learn.result(con, post)} if post["status"] == "published" else {"range": learn.range_for(con, post)})


def run_reply(a) -> None:
    from ..cli import out
    out(run_job(_con(a.project), "reply", {"post_id": a.post, "comment": a.comment}))


def add(sub) -> None:
    s = sub.add_parser("numbers", help="how published posts did")
    inner = s.add_subparsers(dest="what", required=True)
    d = inner.add_parser("due", help="posts that are missing numbers")
    d.add_argument("project")
    d.set_defaults(fn=run_due)
    n = inner.add_parser("add", help="type a reading")
    n.add_argument("project")
    n.add_argument("post", type=int)
    n.add_argument("values", nargs="+", help="impressions=1200 comments=3 ...")
    n.add_argument("--at", help="when you read them, ISO time (default: now)")
    n.set_defaults(fn=run_add)
    i = inner.add_parser("import", help="preview a CSV or XLSX; --apply stores it")
    i.add_argument("project")
    i.add_argument("file")
    i.add_argument("--apply", action="store_true")
    i.add_argument("--sheet")
    i.add_argument("--mapping", default="", help='JSON, e.g. {"link":[0],"impressions":2}')
    i.set_defaults(fn=run_import)
    r = inner.add_parser("range", help="what posts like this one got before, or what this one did")
    r.add_argument("project")
    r.add_argument("post", type=int)
    r.set_defaults(fn=run_range)
    c = inner.add_parser("reply", help="draft an answer to a comment, with the engine from Settings; you post it yourself")
    c.add_argument("project")
    c.add_argument("post", type=int)
    c.add_argument("--comment", required=True)
    c.set_defaults(fn=run_reply)
