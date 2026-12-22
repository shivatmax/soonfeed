"""Cards and carousels: a few well set templates in the project's colour and name, drawn to PNG and PDF."""

from __future__ import annotations

from pathlib import Path

from .. import db, library
from ..posts import Invalid
from .chrome import Browser
from .page import SIZES, THEMES, brand, document, e, picture_uri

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
    extra = {"checklist": ("items",), "carousel": ("pages",)}.get(template, ()) + PICTURES.get(template, ())
    unknown = set(fields) - set(FIELDS[template]) - set(extra)
    if unknown:
        raise Invalid(f"a {template.replace('_', ' ')} card has no {', '.join(sorted(map(str, unknown)))}")
    out = {k: clean(fields.get(k), k, *FIELDS[template][k]) for k in FIELDS[template]}
    for key in PICTURES.get(template, ()):
        picture(con, fields.get(key), key.removesuffix("_id"))
        out[key] = fields[key]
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


def _page(main: str, settings: dict, foot: str = "", cls: str = "") -> str:
    return (f'<section class="page"><div class="inner"><div class="main {cls}">{main}</div>'
            f'<div class="foot">{brand(settings)}{foot}</div></div></section>')


def _shot(uri: str, bar: bool = False) -> str:
    dots = '<div class="bar"><i></i><i></i><i></i></div>' if bar else ""
    return f'<div class="shot"><div class="frame">{dots}<img src="{uri}" alt=""></div></div>'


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
        return [_page(f'{_h("h2", f["title"])}<div class="shots">{_shot(uris["image_id"], True)}</div>{_h("p", f["caption"], "sub")}',
                      settings, cls="pics")]
    if t == "before_after":
        cols = "".join(f'<div class="col"><span class="tag {c}" data-text>{e(label)}</span>{_shot(uris[k])}</div>'
                       for k, c, label in (("before_id", "", f["before_label"] or "Before"), ("after_id", "after", f["after_label"] or "After")))
        return [_page(f'{_h("h2", f["title"])}<div class="shots">{cols}</div>', settings, cls="pics")]
    total = len(f["pages"]) + 1 + bool(f["end"])
    num = lambda n: f'<span class="pageno">{n} / {total}</span>'
    out = [_page(f'<div class="rule"></div>{_h("h1", f["title"])}{_h("p", f["subtitle"], "sub")}', settings, NEXT)]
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


def html_for(con, card: dict, size: str, *, only: int | None = None) -> str:
    uris = {k: picture_uri(picture(con, card["fields"][k], k)["path"]) for k in PICTURES.get(card["template"], ())}
    all_pages = pages(card, con.ws.settings, uris)
    if only is not None:
        all_pages = [all_pages[max(0, min(only, len(all_pages) - 1))]]
    return document("".join(all_pages), size=size, color=con.ws.settings["color"], theme=card["theme"])


def render(con, given: dict, tell=lambda text: None) -> dict:
    """Draw every page in every size, then add them to the library. Nothing is added when anything fails."""
    card = validate(con, given)
    uses_ai = any(picture(con, card["fields"][k], k)["ai_made"] for k in PICTURES.get(card["template"], ()))
    made: list[tuple[str, bytes, str, str]] = []  # filename, data, description, alt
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
            count = browser.eval("document.querySelectorAll('.page').length")
            if card["pdf"]:
                made.append((f"{name}-{size}.pdf", browser.pdf(w, h), f"{title} ({size.replace('x', ':')}, {count} pages, PDF)", ""))
            for i in range(count):
                tell(f"Drawing {size.replace('x', ':')}, page {i + 1} of {count}")
                browser.eval(f"document.querySelectorAll('.page').forEach((p, n) => p.style.display = n === {i} ? '' : 'none')")
                suffix = f", page {i + 1}" if count > 1 else ""
                made.append((f"{name}-{size}-{i + 1}.png", browser.shot(), f"{title} ({size.replace('x', ':')} card{suffix})", alt_text(card, i)))
    tell("Saving to the library")
    return {"assets": save(con, made, tags=["card", card["template"]], ai_made=uses_ai, source="soonfeed card")}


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
