"""What LinkedIn and X take, checked against a post's files. A fact we could not read skips its check.

Hard: the platform's own documentation states it as a limit. Soft ("may"): its pages disagree, it depends on your plan,
or only third parties say it. Checked December 2026:
  X         https://docs.x.com/x-api/media/quickstart/best-practices
  LinkedIn  https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/videos-api
            .../shares/images-api, .../shares/multiimage-post-api, .../shares/documents-api
  third parties (LinkedIn's frame rate, shape, codec, 15 minutes)  https://www.tella.com/blog/linkedin-video-specs-size-length
"""

from __future__ import annotations

MB = 1024 * 1024  # where a page only says "MB", the larger reading, so nothing is refused on a guess
LINKEDIN_PIXELS = 36_152_320


def _clock(seconds: float) -> str:
    m, s = divmod(round(seconds), 60)
    return f"{m}:{s:02d}"


def _video(platform: str, a: dict, f: dict, add) -> None:
    secs, size, fps, codec = a.get("duration_s"), f.get("bytes"), f.get("fps"), f.get("codec")
    ratio = a["width"] / a["height"] if a.get("width") and a.get("height") else None
    if platform == "x":
        if secs and secs < 0.5:
            add("video-short", "hard", "X needs a video of at least half a second. Make it longer")
        elif secs and secs > 1200:
            add("video-long", "soft", f"X may refuse this video: it is {_clock(secs)}, and over 20:00 needs Premium. Trim it unless you have Premium")
        elif secs and secs > 140:
            add("video-long", "soft", f"X may refuse this video without Premium: it is {_clock(secs)}, and X's pages disagree between 2:20 and 20:00. Trim it to be sure")
        if size and size > 512 * MB:
            add("video-big", "soft", "X may refuse a video over 512 MB without Premium. Export it smaller")
        if fps and fps > 60.5:
            add("video-rate", "hard", f"X takes up to 60 frames a second, this has {fps:.0f}. Export it at 30 or 60")
        if ratio and not 1 / 3 - 0.001 <= ratio <= 3 + 0.001:
            add("video-shape", "hard", f"X takes shapes from 1:3 to 3:1, this is {a['width']} by {a['height']}. Crop it")
        if codec and codec != "h264":
            add("video-codec", "soft", f"X may refuse {codec.upper()} video. Export it as H.264")
        return
    if secs and secs < 3:
        add("video-short", "hard", "LinkedIn needs a video of at least 3 seconds. Make it longer")
    elif secs and secs > 1800:
        add("video-long", "hard", f"LinkedIn takes videos up to 30:00, this is {_clock(secs)}. Trim it")
    elif secs and secs > 900:
        add("video-long", "soft", f"LinkedIn may take only 15:00 from a computer, this is {_clock(secs)}. Trim it to be sure")
    if size and size < 75_000:
        add("video-small", "soft", "LinkedIn may refuse a video under 75 KB. Export it at a higher quality")
    if size and size > 500 * MB:
        add("video-big", "soft", "LinkedIn may refuse a video over 500 MB: its pages disagree. Export it smaller")
    if f.get("ext") not in (None, "mp4"):
        add("video-format", "soft", f"LinkedIn may refuse {f['ext'].upper()} files. Export it as MP4")
    if codec and codec != "h264":
        add("video-codec", "soft", f"LinkedIn may refuse {codec.upper()} video. Export it as H.264")
    if fps and not 9.5 <= fps <= 60.5:
        add("video-rate", "soft", f"LinkedIn may want 10 to 60 frames a second, this has {fps:.0f}. Export it at 30")
    if ratio and not 1 / 2.4 - 0.001 <= ratio <= 2.4 + 0.001:
        add("video-shape", "soft", f"LinkedIn may crop or refuse this shape, {a['width']} by {a['height']}. Keep it between 1:2.4 and 2.4:1")


def _image(platform: str, a: dict, f: dict, add) -> None:
    size, ext = f.get("bytes"), f.get("ext")
    if platform == "x":
        most = 15 if ext == "gif" else 5
        if size and size > most * MB:
            add("picture-big", "hard", f"X takes {'GIFs' if ext == 'gif' else 'pictures'} up to {most} MB, this is {size / MB:.1f} MB. Save it smaller")
        return
    if a.get("width") and a.get("height") and a["width"] * a["height"] >= LINKEDIN_PIXELS:
        add("picture-pixels", "hard", f"LinkedIn takes pictures under 36 million pixels, this is {a['width']} by {a['height']}. Make it smaller")
    if ext == "webp":
        add("picture-format", "soft", "LinkedIn may refuse WEBP: its developer pages list JPG, PNG and GIF. Save it as PNG")
    if (f.get("frames") or 0) > 250:
        add("gif-frames", "hard", f"LinkedIn takes GIFs up to 250 frames, this has {f['frames']}. Shorten it")


def _pdf(platform: str, f: dict, add) -> None:
    if platform == "x":
        add("pdf-on-x", "hard", "X does not take PDFs. Turn the pages into pictures")
        return
    if (f.get("bytes") or 0) > 100 * MB:
        add("pdf-big", "hard", "LinkedIn takes PDFs up to 100 MB. Export it smaller")
    if (f.get("pages") or 0) > 300:
        add("pdf-long", "soft", f"LinkedIn takes PDFs up to 300 pages, and this seems to have {f['pages']}. Split it")  # an edited PDF can count its old pages too


def check(platform: str, part: int, media: list[dict]) -> list[dict]:
    """Findings, in the shape of posts.checks, for one part's files."""
    found: list[dict] = []

    def add(rule: str, severity: str, message: str) -> None:
        found.append({"rule": rule, "severity": severity, "message": message, "quote": "", "part": part})

    kinds = {(m["asset"] or {}).get("kind") for m in media}
    if len(media) > 1 and kinds & {"video", "pdf"}:
        add("mixed-media", "hard", f"A {'video' if 'video' in kinds else 'PDF'} goes alone in a post. Take the other files out")
    for m in media:
        a = m["asset"] or {}
        f = a.get("file") or {}
        if a.get("kind") == "video":
            _video(platform, a, f, add)
        elif a.get("kind") == "image":
            _image(platform, a, f, add)
        elif a.get("kind") == "pdf":
            _pdf(platform, f, add)
    return found
