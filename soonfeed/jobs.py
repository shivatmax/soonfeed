"""Long work in the background: one at a time per kind and project, with progress, results and cancel.

    @job("research")
    def run(con, input: dict, tell: Tell) -> dict:
        tell("Reading Hacker News")      # shown to people; raises Cancelled when they pressed Cancel
        return {"found": 12}             # JSON, kept as the job's result
"""

from __future__ import annotations

import importlib
import json
import logging
import os
import pkgutil
import threading
import time
import traceback
from collections.abc import Callable
from pathlib import Path
from typing import IO

from . import db
from .posts import Invalid, iso, utcnow

Runner = Callable[[db.Connection, dict, "Tell"], dict]
_kinds: dict[str, tuple[Runner, Callable[[db.Connection, dict], None] | None]] = {}
_locks: dict[tuple[str, str], threading.Lock] = {}
_held: dict[Path, IO] = {}
_threads: set[threading.Thread] = set()
_closing = threading.Event()
log = logging.getLogger("soonfeed.jobs")


class Cancelled(Exception):
    pass


class Closing(SystemExit):
    """Soonfeed is closing: jobs end step by step, so nothing half made is left behind."""


class JobError(RuntimeError):
    """A failure with a sentence fit for people."""


class Tell:
    def __init__(self, con: db.Connection, job_id: int):
        self.con, self.id = con, job_id

    def __call__(self, text: str) -> None:
        self.check()
        _set(self.con, self.id, progress=text[:300])

    def check(self) -> None:
        if _closing.is_set():
            raise Closing
        if _stop_file(self.con, self.id).exists():
            raise Cancelled


def job(kind: str, check: Callable[[db.Connection, dict], None] | None = None):
    """Register a kind. `check` raises Invalid for bad input before anything is queued."""
    def wrap(fn: Runner) -> Runner:
        _kinds[kind] = (fn, check)
        return fn
    return wrap


def load_kinds() -> None:
    """Import soonfeed/pipeline/*, where each module registers its jobs."""
    from . import pipeline
    for m in pkgutil.iter_modules(pipeline.__path__):
        importlib.import_module(f"{pipeline.__name__}.{m.name}")


# ---- a job holds a lock file from its first moment to its last. The system lets go of it when the program ends, however it
# ends, so any other Soonfeed on this project can tell a job that is running from one that was cut off. Cancel is a file beside
# it: whoever runs the job reads it there, also when another Soonfeed asked, and says itself when it has stopped.

def _lock_file(con, job_id: int) -> Path:
    return con.ws.root / ".jobs" / f"{job_id}.lock"


def _stop_file(con, job_id: int) -> Path:
    return con.ws.root / ".jobs" / f"{job_id}.cancel"


def _hold(con, job_id: int, *, sure: bool = False) -> bool:
    """False when someone else has it. `sure`: also when this disk can't tell."""
    path = _lock_file(con, job_id)
    path.parent.mkdir(exist_ok=True)
    f = path.open("a")
    try:
        if os.name == "nt":
            import msvcrt
            msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except (BlockingIOError, PermissionError):  # someone else has it: that job is alive
        f.close()
        return False
    except OSError:  # this disk has no locks: go on as if nobody has it
        if sure:
            f.close()
            return False
    _held[path] = f
    return True


def _let_go(con, job_id: int) -> None:
    path = _lock_file(con, job_id)
    if f := _held.pop(path, None):
        f.close()
        path.unlink(missing_ok=True)
        _stop_file(con, job_id).unlink(missing_ok=True)


def _set(con, job_id: int, **cols) -> None:
    cols["updated"] = iso(utcnow())
    with db.tx(con):
        con.execute(f"UPDATE jobs SET {', '.join(f'{k} = ?' for k in cols)} WHERE id = ?", (*cols.values(), job_id))


def _kept(text: str) -> dict:
    """What a row holds, without anything an answer to the app can't carry: one bad row must not hide the others."""
    try:
        got = json.loads(text, parse_constant=lambda _: None)
        got = json.loads(json.dumps(got, ensure_ascii=False).encode("utf-8", "replace"))
    except ValueError:
        return {}
    return got if isinstance(got, dict) else {}


def _shape(r: dict) -> dict:
    return r | {"input": _kept(r["input"]), "result": _kept(r["result"])}


def get(con, job_id: int) -> dict:
    tidy(con, job_id)
    r = db.rows(con, "SELECT * FROM jobs WHERE id = ?", job_id)
    if not r:
        raise KeyError(job_id)
    return _shape(r[0])


def recent(con, limit: int = 40) -> list[dict]:
    tidy(con)
    return [_shape(r) for r in db.rows(con, "SELECT * FROM jobs ORDER BY id DESC LIMIT ?", limit)]


def create(con, kind: str, input: dict) -> int:
    if kind not in _kinds:
        raise Invalid(f"no such job: {kind}")
    try:
        json.dumps(input, ensure_ascii=False, allow_nan=False).encode()
    except ValueError as e:
        raise Invalid("The job's input has a number or a letter that can't be kept, such as NaN.") from e
    if _kinds[kind][1]:
        _kinds[kind][1](con, input)
    t = iso(utcnow())
    with db.tx(con):
        job_id = con.execute("INSERT INTO jobs(kind, status, input, progress, created, updated) VALUES (?,?,?,?,?,?)",
                             (kind, "queued", json.dumps(input), "Waiting to start", t, t)).lastrowid
        _hold(con, job_id)
        _stop_file(con, job_id).unlink(missing_ok=True)
    return job_id


def _work(con, job_id: int) -> None:
    j = get(con, job_id)
    with _locks.setdefault((con.ws.slug, j["kind"]), threading.Lock()):
        try:
            tell = Tell(con, job_id)
            tell.check()
            _set(con, job_id, status="running", progress="Starting")
            # what comes back is saved, and maybe paid for: a Cancel or an end that came too late doesn't change that
            result = _kinds[j["kind"]][0](con, j["input"], tell)
            _set(con, job_id, status="done", progress="", error="", result=json.dumps(result or {}))
        except Cancelled:
            _set(con, job_id, status="cancelled", progress="")
        except (JobError, Invalid) as e:
            _set(con, job_id, status="error", progress="", error=str(e)[:1000])
        except Exception as e:  # a bug: keep the details in the log, a short line for people
            log.error("job %s %s failed\n%s", job_id, j["kind"], traceback.format_exc())
            _set(con, job_id, status="error", progress="", error=f"Something went wrong ({type(e).__name__}). The details are in the terminal.")
        except BaseException:  # Ctrl-C, or the program was told to end
            _cut_off(con, job_id)
            raise
        finally:
            _let_go(con, job_id)


def run_now(con, job_id: int) -> dict:
    """Run one job here and wait for it (the command line uses this)."""
    _work(con, job_id)
    return get(con, job_id)


def start(con, kind: str, input: dict) -> dict:
    job_id = create(con, kind, input)
    t = threading.Thread(target=_in_background, args=(con, job_id), name=f"job-{job_id}", daemon=True)
    _threads.add(t)
    t.start()
    return get(con, job_id)


def _in_background(con, job_id: int) -> None:
    try:
        _work(con, job_id)
    except Closing:
        pass
    finally:
        _threads.discard(threading.current_thread())


def end_all(seconds: float = 3) -> None:
    """Soonfeed is closing: every job started here stops at its next step. One that doesn't in time is closed when next looked at."""
    _closing.set()
    until = time.monotonic() + seconds
    for t in list(_threads):
        t.join(max(0, until - time.monotonic()))
    _closing.clear()


def cancel(con, job_id: int) -> dict:
    if get(con, job_id)["status"] in ("queued", "running"):
        ask = _stop_file(con, job_id)
        ask.touch()
        with db.tx(con):
            waiting = con.execute("UPDATE jobs SET progress = 'Stopping', updated = ? WHERE id = ? AND status IN ('queued','running')",
                                  (iso(utcnow()), job_id)).rowcount
        if not waiting:  # it ended meanwhile
            ask.unlink(missing_ok=True)
    return get(con, job_id)


def _cut_off(con, job_id: int) -> None:
    status, error = ("cancelled", "") if _stop_file(con, job_id).exists() else ("error", "Soonfeed closed before this finished. Start it again.")
    with db.tx(con):
        con.execute("UPDATE jobs SET status = ?, progress = '', error = ?, updated = ? WHERE id = ? AND status IN ('queued','running')",
                    (status, error, iso(utcnow()), job_id))


def tidy(con, job_id: int | None = None) -> None:
    """Say which jobs were cut off: all of them, or one. A job that still runs, here or in another Soonfeed, holds its lock and is left alone."""
    for r in db.rows(con, "SELECT id FROM jobs WHERE status IN ('queued','running') AND id = coalesce(?, id)", job_id):
        if _lock_file(con, r["id"]) not in _held and _hold(con, r["id"], sure=True):
            _cut_off(con, r["id"])
            _let_go(con, r["id"])
