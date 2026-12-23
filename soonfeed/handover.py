"""Hand a part's files to the person: on the Mac's clipboard, so one paste adds them, or shown in Finder to drag.

Nothing here touches a platform. The files are found by post and part, never by a path someone sent.
"""

from __future__ import annotations

import shutil
import subprocess
import sys
import tempfile
import unicodedata
from pathlib import Path

from . import library, posts, voice
from .posts import Invalid

# the one pasteboard type that gives a browser several real files at once
SCRIPT = """function run(argv) {
  ObjC.import('AppKit');
  const pb = $.NSPasteboard.generalPasteboard;
  pb.declareTypesOwner($(['NSFilenamesPboardType']), null);
  return pb.setPropertyListForType($(argv), 'NSFilenamesPboardType');
}"""
INSTEAD = "Use Save file instead."


def available() -> dict:
    mac = sys.platform == "darwin"
    return {"copy": mac and bool(shutil.which("osascript")), "reveal": mac and bool(shutil.which("open"))}


def _run(command: list[str]) -> str | None:
    try:
        p = subprocess.run(command, capture_output=True, text=True, timeout=20, check=False)
    except (OSError, subprocess.TimeoutExpired):
        return None
    return p.stdout.strip() if p.returncode == 0 else None


def _osascript(paths: list[str]) -> bool:
    return _run(["osascript", "-l", "JavaScript", "-e", SCRIPT, *paths]) == "true"


def _open(paths: list[str]) -> bool:
    return _run(["open", "-R", *paths]) is not None


def names(post: dict, assets: list[tuple[int, str]]) -> list[str]:
    """A name a person knows the file by, from the post's title. `assets` is (id, extension)."""
    title = unicodedata.normalize("NFKC", post["title"])
    stem = "-".join(voice.whole_words(title))[:50].strip("-") or f"post-{post['id']}"
    return [f"{stem}-{n}.{ext}" if len(assets) > 1 else f"{stem}.{ext}" for n, (_, ext) in enumerate(assets, 1)]


def _files(con, post_id: int, part: int) -> list[str]:
    """Copies with friendly names, in a folder of their own that stays until the next time."""
    post = posts.load(con, post_id)
    if not 0 <= part < len(post["parts"]) or not post["parts"][part]["media"]:
        raise Invalid("That part has no files.")
    found = [library.file_of(con, m["asset_id"]) for m in post["parts"][part]["media"]]
    folder = Path(tempfile.gettempdir()) / "soonfeed-handover" / con.ws.slug / f"{post_id}-{part}"
    shutil.rmtree(folder, ignore_errors=True)
    folder.mkdir(parents=True, exist_ok=True)
    out = []
    for source, name in zip(found, names(post, [(0, p.suffix[1:].lower()) for p in found]), strict=True):
        shutil.copy2(source, folder / name)  # a copy, so editing it never changes the library
        out.append(str(folder / name))
    return out


def copy(con, post_id: int, part: int = 0) -> list[str]:
    if not available()["copy"]:
        raise Invalid(f"Copying files works on a Mac only. {INSTEAD}")
    paths = _files(con, post_id, part)
    if not _osascript(paths):
        raise Invalid(f"The files could not be copied. {INSTEAD}")
    return [Path(p).name for p in paths]


def reveal(con, post_id: int, part: int = 0) -> list[str]:
    if not available()["reveal"]:
        raise Invalid(f"Show in Finder works on a Mac only. {INSTEAD}")
    paths = _files(con, post_id, part)
    if not _open(paths):
        raise Invalid(f"Finder did not open. {INSTEAD}")
    return [Path(p).name for p in paths]
