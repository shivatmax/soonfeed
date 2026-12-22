"""One SQLite file per project. A connection knows its project (`con.ws`), so nothing here is global."""

from __future__ import annotations

import sqlite3
import threading
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path

from .workspace import Workspace, locked

SCHEMA = [
    """CREATE TABLE sequences (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '', created TEXT NOT NULL,
      updated TEXT NOT NULL, deleted_at TEXT)""",
    """CREATE TABLE sources (
      id INTEGER PRIMARY KEY, kind TEXT NOT NULL, site TEXT NOT NULL, url TEXT NOT NULL UNIQUE, title TEXT NOT NULL,
      author TEXT NOT NULL DEFAULT '', excerpt TEXT NOT NULL DEFAULT '', published_at TEXT, score INTEGER, comments INTEGER,
      reposts INTEGER, views INTEGER, topic TEXT NOT NULL DEFAULT '', why TEXT NOT NULL DEFAULT '', saved INTEGER NOT NULL DEFAULT 0,
      seen_at TEXT NOT NULL, extra TEXT NOT NULL DEFAULT '{}')""",
    """CREATE TABLE ideas (
      id INTEGER PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', source_id INTEGER REFERENCES sources(id) ON DELETE SET NULL,
      status TEXT NOT NULL DEFAULT 'new' CHECK(status IN ('new','used','dropped')), created TEXT NOT NULL)""",
    """CREATE TABLE posts (
      id INTEGER PRIMARY KEY, platform TEXT NOT NULL CHECK(platform IN ('linkedin','x')),
      status TEXT NOT NULL DEFAULT 'draft'
        CHECK(status IN ('idea','draft','approved','handed_over','published','skipped')),
      title TEXT NOT NULL DEFAULT '', idea_id INTEGER REFERENCES ideas(id) ON DELETE SET NULL,
      option_group TEXT, label TEXT NOT NULL DEFAULT '', why TEXT NOT NULL DEFAULT '{}',
      sequence_id INTEGER REFERENCES sequences(id) ON DELETE SET NULL,
      local_date TEXT, local_time TEXT, tz TEXT NOT NULL, scheduled_at TEXT,
      approved_at TEXT, approved_snapshot TEXT, handed_over_at TEXT,
      published_at TEXT, published_at_raw TEXT NOT NULL DEFAULT '', url TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '', hooks TEXT NOT NULL DEFAULT '[]',
      version INTEGER NOT NULL DEFAULT 1, source_key TEXT UNIQUE, deleted_at TEXT,
      created TEXT NOT NULL, updated TEXT NOT NULL)""",
    "CREATE INDEX posts_when ON posts(scheduled_at)",
    "CREATE UNIQUE INDEX posts_url ON posts(url) WHERE url != '' AND source_key IS NULL AND deleted_at IS NULL",
    """CREATE TABLE assets (
      id INTEGER PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('image','video','pdf','file')), path TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL DEFAULT '', alt_text TEXT NOT NULL DEFAULT '', tags TEXT NOT NULL DEFAULT '[]', prompt TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT '', ai_made INTEGER NOT NULL DEFAULT 0, width INTEGER, height INTEGER, duration_s REAL,
      created TEXT NOT NULL, deleted_at TEXT)""",
    """CREATE TABLE post_parts (
      id INTEGER PRIMARY KEY, post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      position INTEGER NOT NULL, role TEXT NOT NULL CHECK(role IN ('body','reply','first_comment')),
      text TEXT NOT NULL DEFAULT '', delay_min INTEGER NOT NULL DEFAULT 0)""",
    "CREATE INDEX parts_post ON post_parts(post_id, position)",
    """CREATE TABLE part_media (
      part_id INTEGER NOT NULL REFERENCES post_parts(id) ON DELETE CASCADE,
      asset_id INTEGER NOT NULL REFERENCES assets(id), position INTEGER NOT NULL,
      alt_text TEXT NOT NULL DEFAULT '', poster_asset_id INTEGER REFERENCES assets(id), PRIMARY KEY(part_id, position))""",
    """CREATE TABLE post_revisions (
      id INTEGER PRIMARY KEY, post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE, at TEXT NOT NULL,
      label TEXT NOT NULL DEFAULT '', verdict TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '[]', snapshot TEXT NOT NULL)""",
    "CREATE INDEX revisions_post ON post_revisions(post_id, id)",
    """CREATE TABLE post_events (
      id INTEGER PRIMARY KEY, post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE, at TEXT NOT NULL,
      kind TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '{}')""",
    """CREATE TABLE metrics (
      id INTEGER PRIMARY KEY, post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE, captured_at TEXT NOT NULL,
      impressions INTEGER, reactions INTEGER, comments INTEGER, reposts INTEGER, clicks INTEGER, saves INTEGER,
      profile_visits INTEGER, followers_gained INTEGER, source TEXT NOT NULL DEFAULT 'typed')""",
    "CREATE INDEX metrics_post ON metrics(post_id, captured_at)",
    """CREATE TABLE jobs (
      id INTEGER PRIMARY KEY, kind TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('queued','running','done','error','cancelled')),
      input TEXT NOT NULL DEFAULT '{}', progress TEXT NOT NULL DEFAULT '', result TEXT NOT NULL DEFAULT '{}',
      error TEXT NOT NULL DEFAULT '', created TEXT NOT NULL, updated TEXT NOT NULL)""",
]
# Version 1, then each later change of tables. Projects already have these: add to the end, never edit one.
CHANGES = [SCHEMA, ["ALTER TABLE post_revisions ADD COLUMN editor TEXT NOT NULL DEFAULT ''"]]


class Connection(sqlite3.Connection):
    """Shared by the web server's threads; `lock` keeps each transaction whole."""

    ws: Workspace
    lock: threading.RLock


_open: dict[Path, Connection] = {}
_open_lock = threading.Lock()


def connect(ws: Workspace) -> Connection:
    """The project's connection, opened once per process."""
    key = ws.db_path.resolve()
    with _open_lock:
        if key in _open:
            return _open[key]
        key.parent.mkdir(parents=True, exist_ok=True)
        with locked(key.parent):  # two programs making the tables or turning on WAL at once would trip each other
            con = sqlite3.connect(key, check_same_thread=False, timeout=10, factory=Connection, isolation_level=None)
            con.ws, con.lock = ws, threading.RLock()
            con.row_factory = sqlite3.Row
            con.execute("PRAGMA journal_mode = WAL")
            con.execute("PRAGMA foreign_keys = ON")
            have = con.execute("PRAGMA user_version").fetchone()[0]
            if have > len(CHANGES):
                con.close()
                raise RuntimeError(f"{ws.slug} was last used by a newer Soonfeed. Update the app to open it.")
            if have < len(CHANGES):
                if have:
                    backup(con, "before-update")
                with tx(con):
                    for stmt in (s for change in CHANGES[have:] for s in change):
                        con.execute(stmt)
                    con.execute(f"PRAGMA user_version = {len(CHANGES)}")
        _open[key] = con
        return con


def close_all() -> None:
    with _open_lock:
        for con in _open.values():
            con.close()
        _open.clear()


@contextmanager
def tx(con: Connection):
    """All or nothing. Used inside another `tx`, it becomes a step of the outer one, which alone commits."""
    with con.lock:
        nested = con.in_transaction
        con.execute("SAVEPOINT step" if nested else "BEGIN IMMEDIATE")
        try:
            yield con
        except BaseException:
            if nested:
                con.execute("ROLLBACK TO step")
                con.execute("RELEASE step")
            else:
                con.rollback()
            raise
        con.execute("RELEASE step" if nested else "COMMIT")


@contextmanager
def snapshot(con: Connection):
    """Several reads that all see the same moment, whatever other threads and programs save meanwhile."""
    with con.lock:
        if con.in_transaction:  # already inside one
            yield con
            return
        con.execute("BEGIN")
        try:
            yield con
        finally:
            con.execute("COMMIT")


def rows(con: Connection, sql: str, *args) -> list[dict]:
    with con.lock:
        return [dict(r) for r in con.execute(sql, args).fetchall()]


def backup(con: Connection, label: str = "") -> Path:
    """A complete copy, including anything still in the write-ahead log."""
    dest = con.ws.root / "backups" / f"data-{datetime.now():%Y%m%d-%H%M%S}{'-' + label if label else ''}.db"
    dest.parent.mkdir(parents=True, exist_ok=True)
    out = sqlite3.connect(dest)
    try:
        with con.lock:
            con.backup(out)
    finally:
        out.close()
    return dest
