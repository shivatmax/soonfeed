"""Cards and carousels: a few well set templates in the project's colour and name, drawn to PNG and PDF."""

from __future__ import annotations

import tempfile
from pathlib import Path

from .. import db, library
from ..posts import Invalid
from .chrome import Browser
from .page import SIZES, TEMPLATES, THEMES, brand, document, e, picture_uri, plain

QUOTE = ('<svg class="quote-mark" viewBox="0 0 44 32"><path d="M0 32V20C0 9 6 2 17 0v7c-5 1.500-8 5-8.500 9H18v16zM26 32V20c0-11 6-18 17-20v7c-5 1.500-8 5-8.500 9H44v16z"/></svg>')
CHECK = '<svg viewBox="0 0 24 24"><path d="M4.5 12.5l5 5L19.5 7"/></svg>'
NEXT = '<span class="arrow"><svg viewBox="0 0 24 24"><path d="M4 12h15M13 5.500l6.5 6.500L13 18.500"/></svg></span>'
# field: (longest allowed, required)
FIELDS: dict[str, dict[str, tuple[int, bool]]] = {
    "quote": {"quote": (320, True), "who": (60, False), "role": (80, False)},
    "number": {"number": (12, True), "label": (120, True), "source": (160, True)},
    "before_after": {"title": (110, False), "before_label": (30, False), "after_label": (30, False)},
    "checklist": {"title": (110, True)},
    "screenshot": {"title": (110, True), "caption": (160, False)},
    "carousel": {"title": (110, True), "subtitle": (160, False), "end": (110, False), "end_button": (48, False)},
}
PICTURES = {"before_after": ("before_id", "after_id"), "screenshot": ("image_id",)}
FRAMES = ("browser", "phone", "plain")
# smallest text on each size, in its own pixels: under the first a note, under the second the card is not made
TEXT_FLOORS = {"1x1": (28, 18), "4x5": (28, 18), "9x16": (28, 18), "16x9": (32, 22)}


def clean(value: object, name: str, limit: int, required: bool = False) -> str:
    if value is None:
        value = ""
    if not isinstance(value, (str, int, float)) or isinstance(value, bool):
        raise Invalid(f"{name} must be text")
    text = " ".join(str(value).split())
    if required and not text:
        raise Invalid(f"fill in {name.replace('_', ' ')}")
    if len(text) > limit:
        raise Invalid(f"{name.replace('_', ' ')} is {len(text)} characters; {limit} fit")
    return text


def picture(con, value: object, name: str) -> dict:
    """A library picture by its number. Anything else is refused: no paths, no web addresses."""
    if not isinstance(value, int) or isinstance(value, bool):
        raise Invalid(f"choose a picture for {name}")
    try:
        a = library.get(con, value)
        a["path"] = library.file_of(con, value)
    except KeyError as err:
        raise Invalid(f"no picture #{value} in the library") from err
    if a["kind"] != "image":
        raise Invalid(f"#{value} is not a picture")
    return a


def box(value: object, name: str) -> list[float] | None:
    """A part of a picture as [x, y, width, height], each a part of 1. Also written "x,y,width,height"."""
    if value in (None, "", []):
        return None
    try:
        got = [float(v) for v in (value.split(",") if isinstance(value, str) else value) if not isinstance(v, bool)]
        x, y, w, h = got
    except (TypeError, ValueError) as err:
        raise Invalid(f"{name} is four parts of 1: left, top, width, height") from err
    if not (x >= 0 and y >= 0 and w >= 0.05 and h >= 0.05 and x + w <= 1.001 and y + h <= 1.001):
        raise Invalid(f"{name} must stay inside the picture and be at least a twentieth of it")
    return [x, y, w, h]


def validate(con, given: dict) -> dict:
    """The checked form of a card request: {template, fields, sizes, theme}."""
    if not isinstance(given, dict) or set(given) - {"template", "fields", "sizes", "theme", "pdf"}:
        raise Invalid("a card takes template, fields, sizes, theme and pdf")
    template = given.get("template")
    if template not in FIELDS:
        raise Invalid(f"template is one of: {', '.join(FIELDS)}")
    sizes = given.get("sizes") or ["1x1"]
    if not isinstance(sizes, list) or not sizes or any(s not in SIZES for s in sizes):
        raise Invalid(f"sizes are: {', '.join(SIZES)}")
    theme = given.get("theme") or "light"
    if theme not in THEMES:
        raise Invalid(f"theme is one of: {', '.join(THEMES)}")
    fields = given.get("fields")
    if not isinstance(fields, dict):
        raise Invalid("fields are missing")
    extra = {"checklist": ("items",), "carousel": ("pages",), "screenshot": ("focus", "detail", "frame")}.get(template, ()) + PICTURES.get(template, ())
    unknown = set(fields) - set(FIELDS[template]) - set(extra)
    if unknown:
        raise Invalid(f"a {template.replace('_', ' ')} card has no {', '.join(sorted(map(str, unknown)))}")
    out = {k: clean(fields.get(k), k, *FIELDS[template][k]) for k in FIELDS[template]}
    for key in PICTURES.get(template, ()):
        picture(con, fields.get(key), key.removesuffix("_id"))
        out[key] = fields[key]
    if template == "screenshot":
        out["frame"] = fields.get("frame") or "browser"
        if out["frame"] not in FRAMES:
            raise Invalid(f"frame is one of: {', '.join(FRAMES)}")
        out["focus"], out["detail"] = box(fields.get("focus"), "focus"), box(fields.get("detail"), "detail")
        if out["focus"] and out["detail"]:
            (x, y, w, h), (dx, dy, dw, dh) = out["focus"], out["detail"]
            if dx < x - .001 or dy < y - .001 or dx + dw > x + w + .001 or dy + dh > y + h + .001:
                raise Invalid("the detail must be inside the part you crop to")
    if template == "checklist":
        items = fields.get("items")
        if not isinstance(items, list):
            raise Invalid("add the list items")
        out["items"] = [t for t in (clean(i, "item", 110) for i in items) if t]
        if not 1 <= len(out["items"]) <= 8:
            raise Invalid("a checklist has 1 to 8 items")
    if template == "carousel":
        pages = fields.get("pages")
        if not isinstance(pages, list) or not 1 <= len(pages) <= 18:
            raise Invalid("a carousel has 1 to 18 inner pages")
        out["pages"] = []
        for p in pages:
            if not isinstance(p, dict) or set(p) - {"heading", "body"}:
                raise Invalid("each page has a heading and a body")
            out["pages"].append({"heading": clean(p.get("heading"), "page heading", 90, True), "body": clean(p.get("body"), "page body", 320)})
    return {"template": template, "fields": out, "sizes": list(dict.fromkeys(sizes)), "theme": theme,
            "pdf": bool(given.get("pdf", template == "carousel"))}


def _page(main: str, settings: dict, foot: str = "", cls: str = "", largest: float | None = None) -> str:
    most = f' data-max="{largest}"' if largest else ""  # how far the words may grow
    return (f'<section class="page"{most}><div class="inner"><div class="main {cls}">{main}</div>'
            f'<div class="foot">{brand(settings)}{foot}</div></div></section>')


def _shot(uri: str, frame: str = "plain", mark: str = "", cls: str = "") -> str:
    dots = '<div class="bar"><i></i><i></i><i></i></div>' if frame == "browser" else ""
    img = f'<img src="{uri}" alt="">'
    if mark:
        img = f'<span class="pic">{img}<i style="{mark}"></i></span>'
    return f'<div class="shot {cls}"><div class="frame {frame}">{dots}{img}</div></div>'


def _screenshot(f: dict, uris: dict[str, str]) -> str:
    if not f["detail"]:
        return f'<div class="shots stage">{_shot(uris["image_id"], f["frame"])}</div>'
    x, y, w, h = f["focus"] or [0, 0, 1, 1]
    dx, dy, dw, dh = f["detail"]
    mark = f"left:{(dx - x) / w:.2%};top:{(dy - y) / h:.2%};width:{dw / w:.2%};height:{dh / h:.2%}"
    return (f'<div class="shots stage two {uris.get("shape", "")}"><div class="col">{_shot(uris["image_id"], f["frame"], mark)}</div>'
            f'<div class="col">{_shot(uris.get("detail", ""), cls="zoom")}</div></div>')


def _h(tag: str, text: str, cls: str = "") -> str:
    return f'<{tag} data-text class="{cls}">{e(text)}</{tag}>' if text else ""


def pages(card: dict, settings: dict, uris: dict[str, str]) -> list[str]:
    """The sections of one card (a carousel has many). `uris` maps a picture field to its data address."""
    f, t = card["fields"], card["template"]
    if t == "quote":
        role = f" <small>{e(f['role'])}</small>" if f["role"] else ""
        who = f'<p class="who" data-text><span>{e(f["who"])}{role}</span></p>' if f["who"] else ""
        return [_page(f'{QUOTE}{_h("blockquote", f["quote"])}{who}', settings)]
    if t == "number":
        return [_page(f'{_h("p", f["number"], "big")}{_h("p", f["label"], "label")}'
                      f'<p class="source" data-text>Source: {e(f["source"])}</p>', settings)]
    if t == "checklist":
        items = "".join(f"<li>{CHECK}<span data-text>{e(i)}</span></li>" for i in f["items"])
        return [_page(f'<div class="split stack"><div class="stack"><div class="rule"></div>{_h("h2", f["title"])}</div>'
                      f'<ul class="checks">{items}</ul></div>', settings)]
    if t == "screenshot":
        return [_page(f'{_h("h2", f["title"])}{_screenshot(f, uris)}{_h("p", f["caption"], "sub")}', settings, cls="pics", largest=1)]  # the picture is the subject
    if t == "before_after":
        cols = "".join(f'<div class="col"><span class="tag {c}" data-text>{e(label)}</span>{_shot(uris[k])}</div>'
                       for k, c, label in (("before_id", "", f["before_label"] or "Before"), ("after_id", "after", f["after_label"] or "After")))
        return [_page(f'{_h("h2", f["title"])}<div class="shots">{cols}</div>', settings, cls="pics")]
    total = len(f["pages"]) + 1 + bool(f["end"])
    num = lambda n: f'<span class="pageno">{n} / {total}</span>'
    out = [_page(f'<div class="rule"></div>{_h("h1", f["title"])}{_h("p", f["subtitle"], "sub")}', settings,
                 f'<span class="foot-end">{num(1)}{NEXT}</span>')]
    for i, p in enumerate(f["pages"]):
        out.append(_page(f'<div class="num">{i + 1:02d}</div>{_h("h2", p["heading"])}{_h("p", p["body"], "body")}', settings, num(i + 2)))
    if f["end"]:
        button = f'<p class="cta" data-text>{e(f["end_button"])}</p>' if f["end_button"] else ""
        out.append(_page(f'<div class="rule"></div>{_h("h1", f["end"])}{button}', settings, num(total)))
    return out


def alt_text(card: dict, page: int = 0) -> str:
    """Words for people who can't see it, taken from the card itself."""
    f, t = card["fields"], card["template"]
    if t == "quote":
        return f"Quote: {f['quote']}" + (f" Said by {f['who']}." if f["who"] else "")
    if t == "number":
        return f"{f['number']}: {f['label']}. Source: {f['source']}"
    if t == "checklist":
        return f"{f['title']}. " + "; ".join(f["items"])
    if t == "screenshot":
        return f"{f['title']}. Screenshot" + (f": {f['caption']}" if f["caption"] else "")
    if t == "before_after":
        return f"{f['title'] or 'Before and after'}. Two pictures side by side"
    if page == 0:
        return f"{f['title']}. {f['subtitle']}".strip()
    if page <= len(f["pages"]):
        p = f["pages"][page - 1]
        return f"{p['heading']}. {p['body']}".strip()
    return f["end"]


def _part_uri(path: Path, part: list[float] | None) -> str:
    """The picture, or only the asked part of it. Nothing in it is redrawn."""
    if not part:
        return picture_uri(path)
    from PIL import Image, ImageOps
    with Image.open(path) as im, tempfile.TemporaryDirectory() as tmp:
        im = plain(ImageOps.exif_transpose(im))
        x, y, w, h = part
        cut = Path(tmp) / "part.png"
        im.crop((round(x * im.width), round(y * im.height), round((x + w) * im.width), round((y + h) * im.height))).save(cut)
        return picture_uri(cut)


def html_for(con, card: dict, size: str, *, only: int | None = None) -> str:
    f = card["fields"]
    found = {k: picture(con, f[k], k) for k in PICTURES.get(card["template"], ())}
    uris = {k: _part_uri(a["path"], f.get("focus")) for k, a in found.items()}
    if f.get("detail"):
        a = found["image_id"]
        uris["detail"] = _part_uri(a["path"], f["detail"])
        _, _, w, h = f["focus"] or [0, 0, 1, 1]
        if a["width"] * w < a["height"] * h * 0.9:
            uris["shape"] = "tall"
    all_pages = pages(card, con.ws.settings, uris)
    if only is not None:
        all_pages = [all_pages[max(0, min(only, len(all_pages) - 1))]]
    return document("".join(all_pages), size=size, color=con.ws.settings["color"], theme=card["theme"],
                    extra_css=(TEMPLATES / "cards.css").read_text(encoding="utf-8"))


def review(found: list[dict], size: str, carousel: bool) -> list[str]:
    """What `window.check()` measured, in words with a fix. Text nobody could read stops the card."""
    shown, (small, unreadable) = size.replace("x", ":"), TEXT_FLOORS[size]
    notes = []
    for x in found:
        where = f"{shown}, page {x['page']}" if carousel else shown
        kind, value = x["kind"], x.get("value", 0)
        if kind == "size" and value < unreadable:
            raise Invalid(f"{where}: some text would be only {value:.0f} px, too small to read. Use fewer words, or leave this size out.")
        if kind == "contrast" and value < 1.6:
            raise Invalid(f"{where}: some words can hardly be told from what is behind them. Choose another look or project colour.")
        if kind == "size" and value < small:
            notes.append(f"{where}: small text ({value:.0f} px) may be hard to read on a phone. Use fewer words.")
        elif kind == "contrast":
            notes.append(f"{where}: weak contrast behind some words. Try another look or a stronger project colour.")
        elif kind == "overlap":
            notes.append(f"{where}: words touch each other. Shorten the longer one.")
        elif kind == "edge":
            notes.append(f"{where}: words are very close to the edge. Shorten them.")
        elif kind == "empty":
            notes.append(f"{where}: a big empty band. Add a line, a picture, or choose a shorter size.")
    return list(dict.fromkeys(notes))


def render(con, given: dict, tell=lambda text: None) -> dict:
    """Draw every page in every size, then add them to the library. Nothing is added when anything fails."""
    card = validate(con, given)
    uses_ai = any(picture(con, card["fields"][k], k)["ai_made"] for k in PICTURES.get(card["template"], ()))
    made: list[tuple[str, bytes, str, str]] = []  # filename, data, description, alt
    notes: list[str] = []
    title = card["fields"].get("title") or card["fields"].get("quote") or card["fields"].get("label") or card["template"]
    name = f"{card['template']}-{title}"[:40]
    with Browser() as browser:
        for size in card["sizes"]:
            w, h = SIZES[size][:2]
            tell(f"Drawing {size.replace('x', ':')}")
            browser.open(html_for(con, card, size), w, h)
            bad = browser.eval("window.tooLong")
            if bad:
                where = f" (page {', '.join(map(str, bad))})" if card["template"] == "carousel" else ""
                raise Invalid(f"Too much text for {size.replace('x', ':')}{where}. Shorten it, or leave that size out.")
            notes += review(browser.eval("window.check()"), size, card["template"] == "carousel")
            count = browser.eval("document.querySelectorAll('.page').length")
            if card["pdf"]:
                made.append((f"{name}-{size}.pdf", browser.pdf(w, h), f"{title} ({size.replace('x', ':')}, {count} pages, PDF)", ""))
            for i in range(count):
                tell(f"Drawing {size.replace('x', ':')}, page {i + 1} of {count}")
                browser.eval(f"document.querySelectorAll('.page').forEach((p, n) => p.style.display = n === {i} ? '' : 'none')")
                suffix = f", page {i + 1}" if count > 1 else ""
                made.append((f"{name}-{size}-{i + 1}.png", browser.shot(), f"{title} ({size.replace('x', ':')} card{suffix})", alt_text(card, i)))
    tell("Saving to the library")
    return {"assets": save(con, made, tags=["card", card["template"]], ai_made=uses_ai, source="soonfeed card"), "notes": notes}


def save(con, made: list[tuple[str, bytes, str, str]], *, tags: list[str], ai_made: bool, source: str) -> list[int]:
    """All files or none."""
    written: list[Path] = []
    try:
        ids = []
        with db.tx(con):
            for filename, data, description, alt in made:
                dest = library.free_name(con, filename)
                written.append(dest)
                dest.write_bytes(data)
                ids.append(library.add(con, dest, description=description, alt_text=alt, tags=tags, source=source, ai_made=ai_made)["id"])
        return ids
    except BaseException:
        for p in written:
            p.unlink(missing_ok=True)
        raise
