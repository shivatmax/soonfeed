"""What the Make screen needs beyond jobs and the library: card previews, the picture service, and files dropped in by hand."""

from __future__ import annotations

import re
import shutil
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Form, UploadFile

from .. import library, posts
from ..api import Body, guard, open_project
from ..pipeline import images
from ..video import cards, chrome, page, spec

router = APIRouter(prefix="/api/p/{slug}/make")
MAX_AUDIO = 60 * 1024 * 1024


class Preview(Body):
    card: dict[str, Any]
    size: str = "1x1"
    page: int = 0


class Brief(Body):
    brief: str
    shape: str = "1:1"


def _audio_names(ws) -> list[str]:
    folder = ws.files / "audio"
    return sorted(p.name for p in folder.glob("*") if p.is_file() and spec.AUDIO.fullmatch(p.name)) if folder.is_dir() else []


def _read(file: UploadFile, limit: int, what: str) -> bytes:
    data = file.file.read(limit + 1)
    if not data:
        raise posts.Invalid("that file is empty")
    if len(data) > limit:
        raise posts.Invalid(f"that {what} is over {limit // (1024 * 1024)} MB")
    return data


@router.get("/options")
@guard
def options(slug: str):
    ws = open_project(slug).ws
    return {"browser": bool(chrome.find()), "ffmpeg": bool(shutil.which("ffmpeg") and shutil.which("ffprobe")), "say": bool(shutil.which("say")),
            "audio": _audio_names(ws), "picture": images.status()}


@router.get("/moments/{asset_id}")
@guard
def moments(slug: str, asset_id: int):
    """Where a recording was clicked, or nothing for any other clip."""
    con = open_project(slug)
    library.get(con, asset_id)
    try:
        return spec.focus_steps(con, {"asset_id": asset_id, "focus": "recorded"})
    except posts.Invalid:
        return []


@router.post("/preview")
@guard
def preview(slug: str, b: Preview):
    """The same page that will be drawn, for a sandboxed frame in the browser."""
    con = open_project(slug)
    card = cards.validate(con, b.card)
    if b.size not in page.SIZES:
        raise posts.Invalid("unknown size")
    width, height = page.SIZES[b.size][:2]
    count = len(cards.pages(card, con.ws.settings, {k: "" for k in cards.PICTURES.get(card["template"], ())}))
    return {"html": cards.html_for(con, card, b.size, only=b.page), "width": width, "height": height, "pages": count}


@router.put("/picture-settings")
@guard
def picture_settings(slug: str, changes: dict[str, Any]):
    open_project(slug)
    images.save_settings(changes)
    return images.status()


@router.post("/picture-prompt")
@guard
def picture_prompt(slug: str, b: Brief):
    return {"prompt": images.build_prompt(open_project(slug).ws, b.brief, b.shape)}


@router.post("/by-hand", status_code=201)
@guard
def by_hand(slug: str, file: UploadFile, prompt: str = Form(""), description: str = Form("")):
    """The result of the person's own image app, dropped in. It is kept as AI made, with the prompt."""
    con = open_project(slug)
    return images.keep(con, _read(file, images.MAX_PICTURE, "picture"), prompt=prompt, description=description, source="made by hand in an image app")


@router.post("/audio", status_code=201)
@guard
def audio(slug: str, file: UploadFile):
    ws = open_project(slug).ws
    given = Path(file.filename or "")
    stem = re.sub(r"[^\w-]+", "-", given.stem)[:60].strip("-_") or "sound"
    name = stem + given.suffix.lower()
    if not spec.AUDIO.fullmatch(name):
        raise posts.Invalid("sounds are mp3, wav, m4a, aac, aiff, flac or ogg")
    folder = ws.files / "audio"
    folder.mkdir(parents=True, exist_ok=True)
    dest = folder / name
    n = 1
    while dest.exists():  # never write over a sound that is already there
        n += 1
        dest = folder / f"{Path(name).stem}-{n}{given.suffix.lower()}"
    dest.write_bytes(_read(file, MAX_AUDIO, "sound"))
    return {"name": dest.name, "audio": _audio_names(ws)}


