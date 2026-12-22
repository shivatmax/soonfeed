"""Profile photos for the previews: the person picks a file, the project keeps a small clean copy. Nothing is fetched from anywhere.

    <project>/profile/linkedin.jpg|png, x.jpg|png      what the previews show
    <project>/profile/old-<platform>.jpg|png            the one before (replaced or removed)
"""

from __future__ import annotations

import hashlib
import io
import os
import tempfile
import warnings

from PIL import Image, ImageOps

from .posts import Invalid
from .workspace import Workspace

PLATFORMS = ("linkedin", "x")
SIDE = 400
MAX_BYTES = 10 * 1024 * 1024
MAX_PIXELS = 40_000_000
EXTS = ("jpg", "png")


def _folder(ws: Workspace, platform: str):
    if platform not in PLATFORMS:
        raise KeyError(platform)
    return ws.root / "profile"


def clean(data: bytes) -> tuple[bytes, str]:
    """A 400 px square made from the pixels alone, so no camera data, place or comment comes along."""
    if not data:
        raise Invalid("that file is empty")
    if len(data) > MAX_BYTES:
        raise Invalid(f"that picture is over {MAX_BYTES // (1024 * 1024)} MB")
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(data), formats=("JPEG", "PNG", "WEBP", "GIF")) as im:
                if im.width * im.height > MAX_PIXELS:  # read from the header, before anything is unpacked
                    raise Invalid("that picture has too many pixels; use one under 40 megapixels")
                turned = ImageOps.exif_transpose(im)
                alpha = "A" in turned.mode or "transparency" in turned.info
                square = ImageOps.fit(turned.convert("RGBA" if alpha else "RGB"), (SIDE, SIDE), Image.Resampling.LANCZOS)
    except Invalid:
        raise
    except (OSError, SyntaxError, ValueError, Image.DecompressionBombError, Image.DecompressionBombWarning) as e:
        raise Invalid("that picture can't be opened; use a JPEG, PNG or WebP") from e
    fresh = Image.new(square.mode, square.size)  # a new image carries none of the old one's notes
    fresh.paste(square)
    out = io.BytesIO()
    if alpha:
        fresh.save(out, "PNG", optimize=True)
        return out.getvalue(), "png"
    fresh.save(out, "JPEG", quality=90)
    return out.getvalue(), "jpg"


def find(ws: Workspace, platform: str):
    folder = _folder(ws, platform)
    for ext in EXTS:
        p = folder / f"{platform}.{ext}"
        if p.is_file():
            return p
    raise KeyError(platform)


def _set_aside(ws: Workspace, platform: str, keep: str = "") -> None:
    folder = _folder(ws, platform)
    for ext in EXTS:
        p = folder / f"{platform}.{ext}"
        if ext != keep and p.is_file():
            os.replace(p, folder / f"old-{platform}.{ext}")


def save(ws: Workspace, platform: str, data: bytes) -> str:
    """Store it and point the profile at it. Returns the local address the previews use."""
    folder = _folder(ws, platform)
    body, ext = clean(data)
    folder.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=folder, prefix=".photo.")
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(body)
        current = folder / f"{platform}.{ext}"
        if current.is_file():
            os.replace(current, folder / f"old-{platform}.{ext}")
        os.replace(tmp, current)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)
    _set_aside(ws, platform, keep=ext)
    address = f"/api/p/{ws.slug}/profile/{platform}/photo?v={hashlib.sha256(body).hexdigest()[:12]}"
    ws.save_settings({"profiles": {platform: {"avatar": address}}})
    return address


def remove(ws: Workspace, platform: str) -> None:
    _folder(ws, platform)
    ws.save_settings({"profiles": {platform: {"avatar": ""}}})
    _set_aside(ws, platform)
