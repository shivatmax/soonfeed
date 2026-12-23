"""The project's pictures, videos and PDFs, each with a real description so people and agents can find and reuse them."""

from __future__ import annotations

import json
import re
import shutil
import subprocess
import uuid
from functools import lru_cache
from pathlib import Path

from . import db
from .posts import Invalid, iso, utcnow

KINDS = {".png": "image", ".jpg": "image", ".jpeg": "image", ".webp": "image", ".gif": "image",
         ".mp4": "video", ".mov": "video", ".m4v": "video", ".webm": "video", ".pdf": "pdf"}


def kind_of(path: Path) -> str:
    return KINDS.get(path.suffix.lower(), "file")


def probe(path: Path) -> dict:
    """Size in pixels and bytes; length, codec and frame rate of a video; frames of a GIF; pages of a PDF.
    Raises Invalid when the file isn't what its name says."""
    kind = kind_of(path)
    meta = {"bytes": path.stat().st_size}
    if kind == "image":
        from PIL import Image, UnidentifiedImageError
        try:
            with Image.open(path) as im:
                im.verify()
            with Image.open(path) as im:
                w, h = im.size
                if im.getexif().get(274) in (5, 6, 7, 8):  # turned sideways by the camera
                    w, h = h, w
                return meta | {"width": w, "height": h, "frames": getattr(im, "n_frames", 1)}
        except (UnidentifiedImageError, OSError, SyntaxError, Image.DecompressionBombError) as e:
            raise Invalid("that picture can't be opened") from e
    if kind == "video":
        if not shutil.which("ffprobe"):
            return meta
        p = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,codec_name,avg_frame_rate:format=duration",
                            "-of", "json", str(path)], capture_output=True, text=True, timeout=30, check=False)
        try:
            d = json.loads(p.stdout or "{}")
        except json.JSONDecodeError:
            d = {}
        if p.returncode or not d.get("streams"):
            raise Invalid("that video can't be opened")
        v = d["streams"][0]
        top, _, under = str(v.get("avg_frame_rate") or "").partition("/")
        fps = int(top) / int(under) if top.isdigit() and under.isdigit() and int(under) else 0
        return meta | {"width": v.get("width"), "height": v.get("height"), "codec": v.get("codec_name"), "fps": fps or None,
                       "duration_s": float(d.get("format", {}).get("duration") or 0) or None}
    if kind == "pdf":
        data = path.read_bytes()
        if not data[:1024].lstrip().startswith(b"%PDF"):
            raise Invalid("that PDF can't be opened")
        # pages packed out of sight are not counted: too few never blocks anyone
        return meta | {"pages": len(re.findall(rb"/Type\s*/Page(?![A-Za-z])", data)) or None}
    return meta


@lru_cache(maxsize=2000)
def _facts(path: Path, _changed: int, size: int) -> dict:
    try:
        meta = probe(path)
    except (Invalid, OSError, subprocess.TimeoutExpired):
        meta = {}
    return {"ext": path.suffix[1:].lower(), "bytes": size} | {k: meta[k] for k in ("codec", "fps", "frames", "pages") if meta.get(k)}


def facts(path: Path) -> dict:
    """What the media checks need and the database does not keep. Read once for each version of a file."""
    try:
        st = path.stat()
    except OSError:
        return {}
    return dict(_facts(path, st.st_mtime_ns, st.st_size))


def free_name(con, filename: str) -> Path:
    """Where a new file goes: readable, unique, always inside this project's files folder."""
    ext = Path(filename).suffix.lower()
    if ext not in KINDS:
        raise Invalid("pictures, videos and PDFs only")
    stem = re.sub(r"[^\w-]+", "-", Path(filename).stem)[:60].strip("-_") or "file"
    con.ws.files.mkdir(parents=True, exist_ok=True)
    return con.ws.files / f"{stem}-{uuid.uuid4().hex[:8]}{ext}"


def add(con, path: Path, *, description: str = "", alt_text: str = "", tags: list[str] | None = None, prompt: str = "", source: str = "",
        ai_made: bool = False) -> dict:
    """Register a file. One from elsewhere is copied in first, so the project folder is complete on its own."""
    path = Path(path).resolve()
    if not path.is_file():
        raise FileNotFoundError(path)
    meta = probe(path)
    if con.ws.files.resolve() not in path.parents:
        dest = free_name(con, path.name)
        shutil.copy2(path, dest)
        path = dest.resolve()
    rel = str(path.relative_to(con.ws.files.resolve()))
    with db.tx(con):
        aid = con.execute("INSERT INTO assets(kind, path, description, alt_text, tags, prompt, source, ai_made, width, height, duration_s, created) "
                          "VALUES (?,?,?,?,?,?,?,?,?,?,?,?)", (kind_of(path), rel, description[:2000], alt_text[:1000], json.dumps(tags or []), prompt, source,
                                                              int(ai_made), meta.get("width"), meta.get("height"), meta.get("duration_s"), iso(utcnow()))).lastrowid
    return get(con, aid)


def file_of(con, asset_id: int) -> Path:
    r = db.rows(con, "SELECT path FROM assets WHERE id = ?", asset_id)
    if not r:
        raise KeyError(asset_id)
    root = con.ws.files.resolve()
    p = (root / r[0]["path"]).resolve()
    if root not in p.parents or not p.is_file():
        raise KeyError(asset_id)
    return p


def shape(con, a: dict) -> dict:
    used = db.rows(con, "SELECT DISTINCT p.post_id AS id FROM part_media m JOIN post_parts p ON p.id = m.part_id JOIN posts q ON q.id = p.post_id "
                        "WHERE q.deleted_at IS NULL AND (m.asset_id = ? OR m.poster_asset_id = ?)", a["id"], a["id"])
    return {k: a[k] for k in ("id", "kind", "description", "alt_text", "prompt", "source", "width", "height", "duration_s", "created")} | {
        "url": f"files/{a['id']}", "tags": json.loads(a["tags"]), "ai_made": bool(a["ai_made"]), "used_in": [u["id"] for u in used]}


def get(con, asset_id: int) -> dict:
    r = db.rows(con, "SELECT * FROM assets WHERE id = ? AND deleted_at IS NULL", asset_id)
    if not r:
        raise KeyError(asset_id)
    return shape(con, r[0])


def update(con, asset_id: int, changes: dict) -> dict:
    get(con, asset_id)
    if set(changes) - {"description", "alt_text", "tags"}:
        raise Invalid("only the description, alt text and tags can change")
    cols = {k: json.dumps([str(t)[:40] for t in v][:20]) if k == "tags" else str(v).strip()[:2000] for k, v in changes.items()}
    if cols:
        with db.tx(con):
            con.execute(f"UPDATE assets SET {', '.join(f'{k} = ?' for k in cols)} WHERE id = ?", (*cols.values(), asset_id))
    return get(con, asset_id)


def remove(con, asset_id: int) -> None:
    """Hide it from the library. The file stays on disk, and nothing that is used in a post can go."""
    a = get(con, asset_id)
    if a["used_in"]:
        raise Invalid(f"used in {len(a['used_in'])} post{'s' if len(a['used_in']) > 1 else ''}; take it out there first")
    with db.tx(con):
        con.execute("UPDATE assets SET deleted_at = ? WHERE id = ?", (iso(utcnow()), asset_id))


def search(con, query: str = "", kind: str | None = None, limit: int = 300) -> list[dict]:
    q, args = "SELECT * FROM assets WHERE deleted_at IS NULL", []
    for word in query.split():
        like = "%" + word.replace("\\", "\\\\").replace("%", r"\%").replace("_", r"\_") + "%"
        q += r" AND (description LIKE ? ESCAPE '\' OR tags LIKE ? ESCAPE '\' OR prompt LIKE ? ESCAPE '\' OR path LIKE ? ESCAPE '\')"
        args += [like] * 4
    if kind:
        q += " AND kind = ?"
        args.append(kind)
    return [shape(con, a) for a in db.rows(con, q + " ORDER BY id DESC LIMIT ?", *args, limit)]
