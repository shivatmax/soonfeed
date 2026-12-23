"""One HTML file of the planned feeds, to send to someone. It is self contained and runs nothing.

Only what would be posted goes in: words, pictures, descriptions of pictures and your profile. No titles, notes, reasons,
file names or folders, and drafts only when asked for.
"""

from __future__ import annotations

import base64
import io
import subprocess
import tempfile
from datetime import datetime, timedelta
from html import escape
from pathlib import Path
from zoneinfo import ZoneInfo

from PIL import Image, ImageOps

from . import library, posts, profile_photo

MAX_DAYS = 90
SIDE = 1200
MAX_VIDEO = 8 * 1024 * 1024
MAX_INSIDE = 60 * 1024 * 1024  # all videos together, so the file can still be sent
VIDEO_TYPES = {".mp4": "video/mp4", ".m4v": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm"}
SITE = {"linkedin": "LinkedIn", "x": "X"}
STYLE = """
:root{color-scheme:light dark;--quiet:#5c5c5c}
@media(prefers-color-scheme:dark){:root{--quiet:#a8a8a8}}
body{margin:0;padding:24px 16px;font:16px/1.45 system-ui,sans-serif;background:Canvas;color:CanvasText}
header,main{max-width:1120px;margin:0 auto}
main{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,340px),1fr));gap:24px;align-items:start}
section{min-width:0}
article{border:1px solid var(--quiet);border-radius:12px;padding:16px;margin:0 0 16px;overflow-wrap:anywhere}
.when{color:var(--quiet);font-size:14px;margin:0 0 8px}
.who{display:flex;gap:10px;align-items:center;margin:0 0 8px}
.who img{width:44px;height:44px;border-radius:50%}
.who small{display:block;color:var(--quiet)}
.words{white-space:pre-wrap;margin:0 0 8px}
.later{border-top:1px solid var(--quiet);margin-top:12px;padding-top:8px}
article img.media,article video{display:block;width:100%;height:auto;border-radius:8px;margin:8px 0}
.box{border:1px dashed var(--quiet);border-radius:8px;padding:16px;text-align:center;color:var(--quiet)}
"""


def _data(kind: str, data: bytes) -> str:
    return f"data:{kind};base64,{base64.b64encode(data).decode('ascii')}"


def _picture(con, asset_id: int) -> str | None:
    """Drawn again from its pixels, so no camera data or place comes along."""
    try:
        with Image.open(library.file_of(con, asset_id)) as im:
            turned = ImageOps.exif_transpose(im)
            alpha = "A" in turned.mode or "transparency" in turned.info
            turned = turned.convert("RGBA" if alpha else "RGB")
        turned.thumbnail((SIDE, SIDE))
    except (KeyError, OSError, SyntaxError, ValueError, Image.DecompressionBombError):
        return None
    fresh = Image.new(turned.mode, turned.size)
    fresh.paste(turned)
    out = io.BytesIO()
    fresh.save(out, "PNG" if alpha else "JPEG", **({} if alpha else {"quality": 85}))
    return _data("image/png" if alpha else "image/jpeg", out.getvalue())


def _clean_video(path: Path) -> bytes | None:
    """The same video without what a phone writes into it, such as the place. None when that can't be done."""
    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp) / f"clean{path.suffix.lower()}"
        try:
            subprocess.run(["ffmpeg", "-v", "error", "-protocol_whitelist", "file,pipe", "-i", str(path), "-map", "0:v:0", "-map", "0:a:0?", "-c", "copy",
                            "-map_metadata", "-1", "-map_chapters", "-1", str(out)], check=True, capture_output=True, timeout=60)
            return out.read_bytes()
        except (OSError, subprocess.SubprocessError):
            return None


class _Page:
    def __init__(self, con):
        self.con, self.inside = con, 0

    def media(self, m: dict) -> str:
        a = m.get("asset")
        if not a:
            return ""
        if a["kind"] == "image":
            src = _picture(self.con, m["asset_id"])
            return f'<img class="media" alt="{escape(posts.NEED.sub("[to be filled in]", m["alt_text"]))}" src="{src}">' if src else '<p class="box">Picture</p>'
        if a["kind"] != "video":
            return '<p class="box">PDF document</p>' if a["kind"] == "pdf" else '<p class="box">File</p>'
        cover = _picture(self.con, m["poster_asset_id"]) if m["poster_asset_id"] else None
        try:
            path = library.file_of(self.con, m["asset_id"])
            size = path.stat().st_size
        except (KeyError, OSError):
            return '<p class="box">Video</p>'
        kind = VIDEO_TYPES.get(path.suffix.lower())
        clean = _clean_video(path) if kind and size <= MAX_VIDEO and self.inside + size <= MAX_INSIDE else None
        if clean:
            self.inside += len(clean)
            poster = f' poster="{cover}"' if cover else ""
            return f'<video controls preload="metadata"{poster} src="{_data(kind, clean)}"></video>'
        if cover:
            return f'<img class="media" alt="Cover of the video" src="{cover}"><p class="when">Video, shown as its cover</p>'
        return '<p class="box">Video</p>'

    def who(self, platform: str) -> str:
        settings = self.con.ws.settings
        profile = settings["profiles"][platform]
        name = profile.get("name") or settings["name"]
        under = profile.get("headline", "") if platform == "linkedin" else ("@" + profile["handle"].lstrip("@") if profile.get("handle") else "")
        photo = ""
        if profile.get("avatar"):
            try:
                path = profile_photo.find(self.con.ws, platform)
                photo = f'<img alt="" src="{_data("image/png" if path.suffix == ".png" else "image/jpeg", path.read_bytes())}">'
            except (KeyError, OSError):
                pass
        return f'<div class="who">{photo}<div><b>{escape(name)}</b><small>{escape(under)}</small></div></div>'

    def part(self, part: dict) -> str:
        text = posts.NEED.sub("[to be filled in]", part["text"])
        return f'<p class="words">{escape(text)}</p>' + "".join(self.media(m) for m in part["media"])

    def post(self, p: dict, zone: ZoneInfo) -> str:
        at = posts.parse_iso(p["scheduled_at"]).astimezone(zone)
        mark = "Draft. " if p["status"] in ("draft",) else ""
        out = [f'<article><p class="when">{mark}Planned for {at:%a} {at.day} {at:%b %Y}, {at:%H:%M}</p>', self.who(p["platform"])]
        for i, part in enumerate(p["parts"]):
            if not i:
                out.append(self.part(part))
                continue
            noun = "First comment" if part["role"] == "first_comment" else "Reply"
            wait = f", {part['delay_min']} min later" if part["delay_min"] else ""
            out.append(f'<div class="later"><p class="when">{noun}{wait}</p>{self.part(part)}</div>')
        return "".join(out) + "</article>"


def page(con, days: int = 14, drafts: bool = False, now: datetime | None = None) -> str:
    """Both feeds as they will be over the next `days` days, newest first like a feed."""
    if not 1 <= days <= MAX_DAYS:
        raise posts.Invalid(f"choose from 1 to {MAX_DAYS} days")
    now = now or posts.utcnow()
    zone = ZoneInfo(con.ws.tz)
    last = now.astimezone(zone).date() + timedelta(days=days)
    wanted = ("approved", "handed_over", "draft") if drafts else ("approved", "handed_over")
    coming = [p for p in posts.load_many(con, now=now) if p["status"] in wanted and p["state"] != "missed" and p["scheduled_at"]
              and posts.parse_iso(p["scheduled_at"]) >= now and posts.parse_iso(p["scheduled_at"]).astimezone(zone).date() <= last]
    draw = _Page(con)
    columns = []
    for platform in posts.PLATFORMS:
        mine = [draw.post(p, zone) for p in reversed(coming) if p["platform"] == platform]
        columns.append(f"<section><h2>{SITE[platform]}</h2>{''.join(mine) or '<p>Nothing planned.</p>'}</section>")
    city = con.ws.tz.split("/")[-1].replace("_", " ")
    return ('<!doctype html><html lang="en"><head><meta charset="utf-8">'
            '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; media-src data:; style-src \'unsafe-inline\'">'
            '<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="referrer" content="no-referrer">'
            f"<title>Planned posts</title><style>{STYLE}</style></head><body><header><h1>Planned posts</h1>"
            f"<p>These are planned posts for the next {days} days. Nothing here is posted yet, and it may still change. Times are {escape(city)} time.</p>"
            f"</header><main>{''.join(columns)}</main></body></html>")
