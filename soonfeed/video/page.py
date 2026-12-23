"""The HTML both cards and videos are drawn from: the project's colour and name, its fonts, and pictures put inside the page."""

from __future__ import annotations

import base64
import html
import io
from functools import lru_cache
from pathlib import Path

HERE = Path(__file__).resolve().parent
TEMPLATES = HERE / "templates"

# width, height, then the safe area as top, right, bottom, left: nothing that must be read goes outside it
SIZES = {"1x1": (1080, 1080, 84, 84, 84, 84), "4x5": (1080, 1350, 92, 84, 92, 84),
         "16x9": (1920, 1080, 88, 128, 88, 128), "9x16": (1080, 1920, 150, 84, 190, 84)}
# for video, 9:16 keeps clear of the buttons and captions apps draw over the bottom and right
VIDEO_SAFE = {"9x16": (240, 120, 440, 84), "1x1": (80, 80, 80, 80), "16x9": (88, 128, 88, 128), "4x5": (92, 84, 92, 84)}
THEMES = ("light", "dark", "color")
CSP = "default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'"


def e(text: object) -> str:
    """Every word a person or an AI wrote goes through here."""
    return html.escape(str(text), quote=True)


def on(color: str) -> str:
    """Black or white, whichever reads on this colour."""
    r, g, b = (int(color[i:i + 2], 16) / 255 for i in (1, 3, 5))
    lin = [c / 12.92 if c <= .04045 else ((c + .055) / 1.055) ** 2.4 for c in (r, g, b)]
    lum = .2126 * lin[0] + .7152 * lin[1] + .0722 * lin[2]
    return "#0d1017" if (lum + .05) / .05 > 1.05 / (lum + .05) else "#ffffff"


@lru_cache(maxsize=1)
def fonts_css() -> str:
    """Bricolage and Atkinson (OFL), as shipped with the web app. Without them the system's own fonts are used."""
    repo = HERE.parent.parent
    out = []
    for family, stem, pkg in (("SF Display", "bricolage-grotesque", "@fontsource-variable/bricolage-grotesque"),
                              ("SF Body", "atkinson-hyperlegible-next", "@fontsource-variable/atkinson-hyperlegible-next")):
        for subset in ("latin-ext", "latin"):
            name = f"{stem}-{subset}-wght-normal"
            found = sorted((HERE.parent / "webapp" / "assets").glob(f"{name}-*.woff2")) or \
                sorted((repo / "web" / "node_modules" / pkg / "files").glob(f"{name}.woff2"))
            if found:
                data = base64.b64encode(found[0].read_bytes()).decode()
                extra = "unicode-range:U+0100-02BA,U+02BD-02C5,U+1E00-1EFF,U+2020,U+20A0-20C0;" if subset == "latin-ext" else ""
                out.append(f"@font-face{{font-family:'{family}';font-weight:200 800;src:url(data:font/woff2;base64,{data}) format('woff2');{extra}}}")
    return "".join(out)


def plain(im):
    """The picture with 8 bits a colour, which every step after this can hold. Deep greys are scaled, not cut off."""
    from PIL import Image
    if im.mode.startswith("I"):
        deep, clear = im.convert("I"), im.info.get("transparency")
        out = deep.point(lambda v: v * (1 / 257)).convert("L")
        if isinstance(clear, int):  # one exact shade is see-through
            out.info.pop("transparency", None)
            out.putalpha(Image.frombytes("L", im.size, bytes(0 if v == clear else 255 for v in memoryview(deep.tobytes()).cast("i"))))
        return out
    return im if im.mode in ("RGB", "RGBA", "L", "LA", "P", "PA") else im.convert("RGB")


def picture_uri(path: Path, limit: int = 2400) -> str:
    """A library picture as a `data:` address, turned upright and no bigger than it needs to be."""
    from PIL import Image, ImageOps
    with Image.open(path) as im:
        im = plain(ImageOps.exif_transpose(im))
        im.thumbnail((limit, limit))
        alpha = im.mode in ("RGBA", "LA", "PA") or "transparency" in im.info
        buf = io.BytesIO()
        if alpha:
            im.convert("RGBA").save(buf, "PNG")
        else:
            im.convert("RGB").save(buf, "JPEG", quality=93)
    return f"data:image/{'png' if alpha else 'jpeg'};base64,{base64.b64encode(buf.getvalue()).decode()}"


def brand(settings: dict) -> str:
    return f'<div class="brand"><i></i><span>{e(settings.get("name") or "")}</span></div>'


def document(body: str, *, size: str, color: str, theme: str = "light", safe: tuple[int, int, int, int] | None = None,
             extra_js: str = "", extra_css: str = "", fit_script: bool = True) -> str:
    w, h, *own = SIZES[size]
    top, right, bottom, left = safe or own
    css = (TEMPLATES / "base.css").read_text(encoding="utf-8")
    js = (TEMPLATES / "fit.js").read_text(encoding="utf-8") if fit_script else ""
    vars_ = (f"--w:{w}px;--h:{h}px;--safe-t:{top}px;--safe-r:{right}px;--safe-b:{bottom}px;--safe-l:{left}px;"
             f"--accent:{color};--on-accent:{on(color)}")
    return (f'<!doctype html><html lang="en" class="t-{theme} s-{size}" style="{vars_}"><head><meta charset="utf-8">'
            f'<meta http-equiv="Content-Security-Policy" content="{CSP}">'
            f'<style>{fonts_css()}@page{{size:{w}px {h}px;margin:0}}{css}{extra_css}</style></head>'
            f'<body>{body}<script>{js}{extra_js}</script></body></html>')
