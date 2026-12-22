"""`soonfeed` command line. Agents use the same commands; every one prints JSON unless it says otherwise."""

from __future__ import annotations

import argparse
import importlib
import json
import pkgutil
import signal
import sys
import threading
from contextlib import contextmanager

from . import APP_NAME, __version__, commands, engine, workspace


def out(data) -> None:
    print(json.dumps(data, indent=2, ensure_ascii=False))


def cmd_serve(a) -> None:
    import uvicorn

    from .server import create_app
    hup = getattr(signal, "SIGHUP", None)
    if hup and callable(signal.getsignal(hup)):  # the server knows how to close on SIGTERM, not on a closed window
        signal.signal(hup, lambda *_: signal.raise_signal(signal.SIGTERM))
    print(f"{APP_NAME}: http://127.0.0.1:{a.port}  (projects in {workspace.home()})", file=sys.stderr)
    uvicorn.run(create_app(), host="127.0.0.1", port=a.port, log_level="warning")


def cmd_new(a) -> None:
    ws = workspace.create(a.name, tz=a.tz, about=a.about)
    out({"project": ws.slug, "folder": str(ws.root)})


def cmd_projects(a) -> None:
    out([{"project": w.slug, "folder": str(w.root)} for w in workspace.projects()])


def parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="soonfeed", description=f"{APP_NAME}: see your feed before it happens.")
    p.add_argument("--version", action="version", version=__version__)
    sub = p.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("serve", help="open the app on this computer")
    s.add_argument("--port", type=int, default=8790)
    s.set_defaults(fn=cmd_serve)
    s = sub.add_parser("new", help="start a project")
    s.add_argument("name")
    s.add_argument("--tz", default="UTC", help="time zone you plan in, e.g. Asia/Kolkata")
    s.add_argument("--about", default="")
    s.set_defaults(fn=cmd_new)
    s = sub.add_parser("projects", help="list projects")
    s.set_defaults(fn=cmd_projects)
    for mod in sorted(m.name for m in pkgutil.iter_modules(commands.__path__)):  # each file in commands/ adds its own
        importlib.import_module(f"{commands.__name__}.{mod}").add(sub)
    return p


class Ended(SystemExit):
    """Told to end by a signal."""


@contextmanager
def _ending_in_order():
    """SIGTERM and SIGHUP (the window closed) end a command the way Ctrl-C does, step by step, so that nothing it started goes on alone."""
    asked = []

    def ended(number, _frame):
        asked.append(number)
        if len(asked) == 1:  # a second one must not cut the first one's cleaning up short
            raise Ended(128 + number)
    before = {}
    if threading.current_thread() is threading.main_thread():
        for s in (getattr(signal, n, None) for n in ("SIGTERM", "SIGHUP")):
            if s and signal.getsignal(s) == signal.SIG_DFL:  # nohup turns SIGHUP off: leave it so
                before[s] = signal.signal(s, ended)
    try:
        yield
    except Ended:
        engine.end_all()
        signal.signal(asked[0], signal.SIG_DFL)
        signal.raise_signal(asked[0])  # whoever ended us sees that it worked
    finally:
        for s, was in before.items():
            signal.signal(s, was)


def main(argv: list[str] | None = None) -> int:
    with _ending_in_order():
        return _main(argv)


def _main(argv: list[str] | None) -> int:
    from .posts import Conflict, Invalid
    a = parser().parse_args(argv)
    try:
        a.fn(a)
    except KeyError as e:
        print(f"not found: {e.args[0]}", file=sys.stderr)
        return 1
    except (Invalid, Conflict, workspace.WorkspaceError, FileNotFoundError, RuntimeError) as e:
        print(str(e), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
