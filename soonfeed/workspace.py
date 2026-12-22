"""Projects live outside the app, one folder each, so the app itself knows nothing about anyone.

    ~/Soonfeed/                     (or $SOONFEED_HOME)
      my-project/
        project.json                name, time zone, colour, profiles, words never to use
        memory/                     plain text you and your agent edit: facts, voice, audience, playbook, platforms/, gold/
        files/                      pictures, videos, PDFs
        data.db                     posts, campaigns, ideas, research, numbers
        backups/
"""

from __future__ import annotations

import json
import os
import re
import shutil
import tempfile
import time
import unicodedata
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

try:
    import fcntl
except ImportError:  # Windows
    fcntl = None
    import msvcrt

SLUG = re.compile(r"[a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])?")
HERE = Path(__file__).resolve().parent
STARTER = next(p for p in (HERE / "starter", HERE.parent / "starter") if p.exists())
DEFAULTS = {
    "name": "", "about": "", "tz": "UTC", "color": "#8CCBFF", "never_say": [], "topics": [],
    "profiles": {"linkedin": {"name": "", "headline": "", "avatar": "", "url": ""},
                 "x": {"name": "", "handle": "", "avatar": "", "verified": False}},
}


class WorkspaceError(ValueError):
    pass


def home() -> Path:
    return Path(os.environ.get("SOONFEED_HOME") or Path.home() / "Soonfeed").expanduser()


def write_atomic(path: Path, text: str) -> None:
    """A crash half way must leave the old file, not half a file."""
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=f".{path.name}.")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(text)
        os.replace(tmp, path)
    except BaseException:
        Path(tmp).unlink(missing_ok=True)
        raise


@contextmanager
def locked(folder: Path):
    """One at a time in this project folder, across threads and programs. A crash frees it."""
    fd = os.open(folder / ".lock", os.O_RDWR | os.O_CREAT, 0o600)
    try:
        if fcntl:
            fcntl.flock(fd, fcntl.LOCK_EX)
            yield
            return
        while True:
            try:
                msvcrt.locking(fd, msvcrt.LK_NBLCK, 1)
                break
            except OSError:  # held elsewhere
                time.sleep(0.02)
        try:
            yield
        finally:
            msvcrt.locking(fd, msvcrt.LK_UNLCK, 1)
    finally:
        os.close(fd)


def is_zone(tz) -> bool:
    try:
        return isinstance(tz, str) and bool(ZoneInfo(tz))
    except (ZoneInfoNotFoundError, ValueError, OSError):  # OSError: a folder of zones, such as "Europe"
        return False


@dataclass(frozen=True)
class Workspace:
    slug: str
    root: Path

    @property
    def memory(self) -> Path:
        return self.root / "memory"

    @property
    def files(self) -> Path:
        return self.root / "files"

    @property
    def db_path(self) -> Path:
        return self.root / "data.db"

    @property
    def settings(self) -> dict:
        try:
            raw = json.loads((self.root / "project.json").read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as e:
            raise WorkspaceError(f"{self.root / 'project.json'} can't be read: {e}") from e
        out = DEFAULTS | {k: v for k, v in raw.items() if k in DEFAULTS}
        out["profiles"] = {k: DEFAULTS["profiles"][k] | ((raw.get("profiles") or {}).get(k) or {}) for k in DEFAULTS["profiles"]}
        return out

    @property
    def tz(self) -> str:
        return self.settings["tz"]

    def save_settings(self, changes: dict) -> dict:
        if set(changes) - set(DEFAULTS):
            raise WorkspaceError(f"unknown setting: {', '.join(sorted(set(changes) - set(DEFAULTS)))}")
        given = {} if changes.get("profiles") is None else changes["profiles"]
        self._check_profiles(given)
        with locked(self.root):  # read, merge and write as one, or a save at the same moment is lost
            old = self.settings
            new = old | changes
            for k in ("name", "about", "color"):
                if not isinstance(new[k], str):
                    raise WorkspaceError(f"{k} must be text")
            if not new["name"].strip():
                raise WorkspaceError("a project needs a name")
            if not is_zone(new["tz"]):
                raise WorkspaceError(f"{new['tz']!r} is not a time zone")
            if not re.fullmatch(r"#[0-9a-fA-F]{6}", new["color"]):
                raise WorkspaceError("colour must look like #8CCBFF")
            for k in ("never_say", "topics"):
                if not isinstance(new[k], list) or not all(isinstance(x, str) for x in new[k]):
                    raise WorkspaceError(f"{k} must be a list of words")
            new["profiles"] = {k: old["profiles"][k] | (given.get(k) or {}) for k in DEFAULTS["profiles"]}
            write_atomic(self.root / "project.json", json.dumps(new, indent=2, ensure_ascii=False) + "\n")
            return self.settings

    @staticmethod
    def _check_profiles(given) -> None:
        blanks = DEFAULTS["profiles"]
        if not isinstance(given, dict) or set(given) - set(blanks):
            raise WorkspaceError(f"profiles hold {' and '.join(blanks)}, each with its own fields")
        for k, fields in given.items():
            if fields is None:
                continue
            if not isinstance(fields, dict) or set(fields) - set(blanks[k]):
                raise WorkspaceError(f"unknown {k} profile field")
            for f, v in fields.items():
                if type(v) is not type(blanks[k][f]):
                    raise WorkspaceError(f"the {k} profile's {f} must be {'yes or no' if isinstance(blanks[k][f], bool) else 'text'}")

    # ---- memory: plain markdown files, addressed by their path inside memory/

    def _memory_path(self, name: str) -> Path:
        if not re.fullmatch(r"(?:[\w-]+/)?[\w-]+\.md", name):
            raise WorkspaceError("memory files are .md, at most one folder deep")
        p = (self.memory / name).resolve()
        if self.memory.resolve() not in p.parents:
            raise WorkspaceError("outside this project's memory")
        return p

    def memory_files(self) -> list[str]:
        return sorted(str(p.relative_to(self.memory)) for p in self.memory.rglob("*.md") if len(p.relative_to(self.memory).parts) <= 2)

    def read(self, name: str) -> str:
        p = self._memory_path(name)
        return p.read_text(encoding="utf-8") if p.exists() else ""

    def write(self, name: str, text: str) -> None:
        write_atomic(self._memory_path(name), text)


def _good_slug(slug: str) -> str:
    if not SLUG.fullmatch(slug):
        raise WorkspaceError("project folder names use small letters, digits and dashes")
    return slug


def projects() -> list[Workspace]:
    h = home()
    if not h.exists():
        return []
    return [Workspace(p.name, p) for p in sorted(h.iterdir()) if SLUG.fullmatch(p.name) and (p / "project.json").is_file()]


def get(slug: str) -> Workspace:
    ws = Workspace(_good_slug(slug), home() / slug)
    if not (ws.root / "project.json").is_file():
        raise KeyError(slug)
    return ws


def _folder_name(name: str) -> tuple[str, bool]:
    """(folder name, whether it may be numbered). Letters a folder name can't hold leave a plain word that anyone may share."""
    plain = unicodedata.normalize("NFKD", name.lower())  # é becomes e and a mark
    slug = re.sub(r"[^a-z0-9]+", "-", "".join(c for c in plain if not unicodedata.combining(c))).strip("-")[:50].strip("-")
    lost = any(c.isalnum() and not c.isascii() for c in plain)
    if not slug or (lost and not re.search("[a-z]", slug)):
        return "project", True
    return slug, lost


def _new_folder(slug: str, numbered: bool) -> Path:
    """Made here and now, so it is never one that someone else is filling."""
    home().mkdir(parents=True, exist_ok=True)
    name, n = slug, 1
    while True:
        try:
            (home() / name).mkdir()
            return home() / name
        except FileExistsError:
            if not numbered:
                raise WorkspaceError(f"there is already a project folder called {name}") from None
        n += 1
        name = f"{slug[:50 - len(f'-{n}')].rstrip('-')}-{n}"


def create(name: str, *, slug: str | None = None, tz: str = "UTC", about: str = "") -> Workspace:
    name = name.strip()
    if not name:
        raise WorkspaceError("a project needs a name")
    root = _new_folder(_good_slug(slug), False) if slug else _new_folder(*_folder_name(name))
    ws = Workspace(root.name, root)
    try:
        shutil.copytree(STARTER / "memory", ws.memory)
        ws.files.mkdir()
        write_atomic(root / "project.json", json.dumps(DEFAULTS | {"name": name}, indent=2))
        ws.save_settings({"name": name, "tz": tz, "about": about.strip()})
    except BaseException:
        shutil.rmtree(root, ignore_errors=True)  # only ever the folder made just above
        raise
    return ws
