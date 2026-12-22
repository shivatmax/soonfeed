"""How published posts did. Numbers are typed or imported by you; the app never reads them from LinkedIn or X.

Import takes CSV or XLSX (LinkedIn's own analytics export, or any table). A row counts only when it matches one post by its
link, or by the exact start of its words. Anything else is listed, never guessed. XLSX is read with the standard library,
with size limits and no DOCTYPE, because the file comes from outside.
"""

from __future__ import annotations

import csv
import io
import json
import re
import statistics
import zipfile
import zlib
from datetime import datetime, timedelta
from xml.etree import ElementTree

from . import db, posts
from .posts import Invalid

FIELDS = ("impressions", "reactions", "comments", "reposts", "clicks", "saves", "profile_visits", "followers_gained")
# checkpoint, age, how early a reading may be and still count
CHECKPOINTS = (("24h", timedelta(hours=24), timedelta(hours=2)), ("3d", timedelta(days=3), timedelta(hours=12)),
               ("7d", timedelta(days=7), timedelta(hours=24)))
STOP_ASKING = timedelta(days=14)

MAX_FILE = 5 * 1024 * 1024
MAX_UNZIPPED = 30 * 1024 * 1024
MAX_ENTRIES = 500
MAX_ROWS = 5000
MAX_COLS = 200
MAX_VALUE = 10**12
MIN_TEXT = 20

HEADERS = {
    "link": ("post url", "url", "link", "post link", "permalink", "tweet permalink", "post permalink"),
    "text": ("post title", "post text", "text", "post", "tweet text", "content", "update title"),
    "impressions": ("impressions", "views"),
    "reactions": ("reactions", "likes"),
    "comments": ("comments", "replies"),
    "reposts": ("reposts", "retweets", "shares"),
    "clicks": ("clicks", "link clicks", "url clicks"),
    "saves": ("saves", "bookmarks"),
    "profile_visits": ("profile visits", "profile views", "profile viewers from this post"),
    "followers_gained": ("followers gained", "new follows", "follows", "followers gained from this post"),
}


# ---------------------------------------------------------------- readings

def parse_number(raw) -> int | None:
    """"1,234", "1.2K" and "3M" are numbers; an empty cell is nothing; anything unclear is refused."""
    if raw is None:
        return None
    s = str(raw).strip().replace("\u00a0", "").replace("\u202f", "")
    if s in ("", "-", "\u2013", "\u2014"):
        return None
    m = re.fullmatch(r"(\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3}|\d{1,3}(?: \d{3})+)(?:\.0)?", s)
    if m:
        value = int(re.sub(r"[, ]", "", m[1]))
    else:
        m = re.fullmatch(r"(\d{1,4}(?:\.\d{1,3})?) ?([KkMm])", s)
        if not m:
            raise Invalid(f"{s[:30]!r} is not a clear number")
        value = round(float(m[1]) * (1000 if m[2] in "Kk" else 1_000_000))
    if value > MAX_VALUE:
        raise Invalid(f"{s[:30]!r} is too large")
    return value


def _clean_values(values: dict) -> dict:
    if not isinstance(values, dict) or set(values) - set(FIELDS):
        raise Invalid(f"numbers can be: {', '.join(FIELDS)}")
    out = {k: parse_number(v) for k, v in values.items()}
    out = {k: v for k, v in out.items() if v is not None}
    if not out:
        raise Invalid("give at least one number")
    return out


def add(con, post_id: int, values: dict, captured_at: str | None = None, source: str = "typed", now: datetime | None = None) -> dict:
    """Store one reading. The same numbers for the same day are kept once."""
    now = now or posts.utcnow()
    values = _clean_values(values)
    try:
        when = posts.parse_iso(captured_at) if captured_at else now
    except ValueError as e:
        raise Invalid("that is not a date and time") from e
    if when > now + timedelta(minutes=5):
        raise Invalid("a reading can't be from the future")
    with db.tx(con):
        post = posts.load(con, post_id, now)
        if post["status"] != "published":
            raise Invalid("numbers are for posts that are out")
        if post["published_at"] and when < posts.parse_iso(post["published_at"]) - timedelta(minutes=5):
            raise Invalid("that reading is from before the post went out")
        stamp = posts.iso(when)
        full = {f: values.get(f) for f in FIELDS}
        for old in history(con, post_id):
            if old["captured_at"][:10] == stamp[:10] and all(old[f] == full[f] for f in FIELDS):
                return {"added": False, "reading": old}
        rid = con.execute(f"INSERT INTO metrics(post_id, captured_at, source, {', '.join(FIELDS)}) VALUES (?,?,?{',?' * len(FIELDS)})",
                          (post_id, stamp, str(source)[:40], *full.values())).lastrowid
    return {"added": True, "reading": db.rows(con, "SELECT * FROM metrics WHERE id = ?", rid)[0]}


def history(con, post_id: int) -> list[dict]:
    return db.rows(con, "SELECT * FROM metrics WHERE post_id = ? ORDER BY captured_at, id", post_id)


def latest(con) -> dict[int, dict]:
    """post id -> its newest reading."""
    rows = db.rows(con, """SELECT m.* FROM metrics m JOIN posts p ON p.id = m.post_id WHERE p.deleted_at IS NULL
                           ORDER BY m.captured_at, m.id""")
    return {r["post_id"]: r for r in rows}


def due(con, now: datetime | None = None) -> list[dict]:
    """Posts out for 24 hours, 3 days or 7 days with no reading from then on. Only the latest missed checkpoint is asked."""
    now = now or posts.utcnow()
    out = []
    for p in db.rows(con, "SELECT id, published_at FROM posts WHERE status = 'published' AND deleted_at IS NULL AND published_at IS NOT NULL ORDER BY published_at DESC"):
        try:
            start = posts.parse_iso(p["published_at"])
        except ValueError:
            continue
        passed = [c for c in CHECKPOINTS if start + c[1] <= now]
        if not passed or now - start > STOP_ASKING:
            continue
        name, age, early = passed[-1]
        if not any(posts.parse_iso(r["captured_at"]) >= start + age - early for r in history(con, p["id"])):
            out.append({"post_id": p["id"], "checkpoint": name, "due_at": posts.iso(start + age)})
    return out


def medians(con) -> dict:
    """The middle of each post's newest impressions, per platform, with how many posts it rests on."""
    seen: dict[int, tuple[str, int]] = {}
    for r in db.rows(con, """SELECT m.post_id, m.impressions, p.platform FROM metrics m JOIN posts p ON p.id = m.post_id
                             WHERE p.deleted_at IS NULL AND p.status = 'published' AND m.impressions IS NOT NULL ORDER BY m.captured_at, m.id"""):
        seen[r["post_id"]] = (r["platform"], r["impressions"])
    out = {}
    for platform in posts.PLATFORMS:
        values = [v for pl, v in seen.values() if pl == platform]
        out[platform] = {"impressions": round(statistics.median(values)) if values else None, "n": len(values)}
    return out


# ---------------------------------------------------------------- reading files

def _csv(data: bytes) -> list[list[str]]:
    try:
        text = data.decode("utf-16" if data[:2] in (b"\xff\xfe", b"\xfe\xff") else "utf-8-sig")
    except UnicodeDecodeError as e:
        raise Invalid("Save the file as CSV UTF-8 and try again") from e
    if "\x00" in text:
        raise Invalid("that is not a CSV file")
    head = text[:4000].split("\n")[:10]
    delimiter = max(",;\t", key=lambda d: sum(line.count(d) for line in head))
    out = []
    try:
        for row in csv.reader(io.StringIO(text, newline=""), delimiter=delimiter):
            out.append([c.strip() for c in row[:MAX_COLS]])
            if len(out) > MAX_ROWS:
                raise Invalid(f"that file is too large: over {MAX_ROWS} rows")
    except csv.Error as e:
        raise Invalid("that CSV file can't be read") from e
    return out


def _xml(z: zipfile.ZipFile, name: str) -> ElementTree.Element:
    with z.open(name) as f:
        data = f.read(MAX_UNZIPPED + 1)
    if len(data) > MAX_UNZIPPED:
        raise Invalid("that spreadsheet is too large")
    if b"\x00" in data:
        raise Invalid("that spreadsheet uses a text encoding this app does not read")
    if b"<!DOCTYPE" in data or b"<!ENTITY" in data:
        raise Invalid("that spreadsheet has a DOCTYPE, which a real export never has")
    return ElementTree.fromstring(data)


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _text(el: ElementTree.Element) -> str:
    return "".join(t.text or "" for t in el.iter() if _local(t.tag) == "t")


def _column(ref: str) -> int:
    n = 0
    for ch in ref:
        if not "A" <= ch <= "Z":
            break
        n = n * 26 + ord(ch) - 64
    return n - 1


def _xlsx(data: bytes) -> dict[str, list[list[str]]]:
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            infos = z.infolist()
            if len(infos) > MAX_ENTRIES or sum(i.file_size for i in infos) > MAX_UNZIPPED:
                raise Invalid("that spreadsheet is too large once unpacked")
            names = {i.filename for i in infos}
            shared = []
            if "xl/sharedStrings.xml" in names:
                shared = [_text(si) for si in _xml(z, "xl/sharedStrings.xml") if _local(si.tag) == "si"]
            targets = {r.get("Id"): r.get("Target", "") for r in _xml(z, "xl/_rels/workbook.xml.rels")}
            out: dict[str, list[list[str]]] = {}
            total = 0
            for sheet in (e for e in _xml(z, "xl/workbook.xml").iter() if _local(e.tag) == "sheet"):
                rid = next((v for k, v in sheet.attrib.items() if _local(k) == "id" and k != "sheetId"), None)
                target = targets.get(rid, "")
                path = target.lstrip("/") if target.startswith("/") else f"xl/{target}"
                if path not in names:
                    continue
                rows: list[list[str]] = []
                for row in (e for e in _xml(z, path).iter() if _local(e.tag) == "row"):
                    number = int(row.get("r") or len(rows) + 1)
                    total += 1
                    if number > MAX_ROWS or total > MAX_ROWS * 2:
                        raise Invalid(f"that spreadsheet is too large: over {MAX_ROWS} rows")
                    while len(rows) < number - 1:
                        rows.append([])
                    cells: list[str] = []
                    for c in (e for e in row if _local(e.tag) == "c"):
                        col = _column(c.get("r") or "") if c.get("r") else len(cells)
                        if not 0 <= col < MAX_COLS:
                            continue
                        kind = c.get("t", "n")
                        value = next((e.text or "" for e in c if _local(e.tag) == "v"), "")
                        if kind == "s":
                            value = shared[int(value)]
                        elif kind == "inlineStr":
                            value = _text(c)
                        elif kind == "n" and re.fullmatch(r"\d+(\.\d+)?[eE]\+?\d{1,2}|\d+\.\d+", value):
                            number_value = float(value)
                            if number_value.is_integer():
                                value = str(int(number_value))
                        cells += [""] * (col - len(cells) + 1)
                        cells[col] = value.strip()
                    rows.append(cells)
                out[str(sheet.get("name"))] = rows
            return out
    except Invalid:
        raise
    except (zipfile.BadZipFile, zlib.error, ElementTree.ParseError, KeyError, IndexError, ValueError, NotImplementedError, RuntimeError, EOFError) as e:
        raise Invalid("that spreadsheet can't be read. Save it as CSV and try again") from e


def read_tables(data: bytes, filename: str) -> dict[str, list[list[str]]]:
    if len(data) > MAX_FILE:
        raise Invalid("that file is too large (over 5 MB)")
    name = filename.lower()
    if name.endswith(".xlsx"):
        return _xlsx(data)
    if name.endswith((".csv", ".tsv", ".txt")):
        return {"": _csv(data)}
    raise Invalid("choose a CSV or XLSX file")


# ---------------------------------------------------------------- columns and matching

def _auto(header: list[str]) -> dict:
    cells = [" ".join(c.lower().split()) for c in header]
    mapping: dict = {}
    for field, names in HEADERS.items():
        found = [i for i, c in enumerate(cells) if c in names]
        if found:
            mapping[field] = found if field in ("link", "text") else found[0]
    return mapping


def _score(mapping: dict) -> int:
    return len(mapping) if ("link" in mapping or "text" in mapping) and set(mapping) & set(FIELDS) else 0


def _find_header(rows: list[list[str]]) -> tuple[int, dict]:
    best = (0, {}, 0)
    for i, row in enumerate(rows[:20]):
        m = _auto(row)
        if _score(m) > best[2]:
            best = (i, m, _score(m))
    if not best[2]:  # nothing recognised: the first row with two or more cells is offered for mapping by hand
        return next((i for i, r in enumerate(rows[:20]) if sum(bool(c) for c in r) > 1), 0), {}
    return best[0], best[1]


def _clean_mapping(mapping: dict, width: int) -> dict:
    if not isinstance(mapping, dict) or set(mapping) - set(HEADERS):
        raise Invalid("unknown column name in the mapping")
    out: dict = {}
    for field, cols in mapping.items():
        many = field in ("link", "text")
        cols = cols if isinstance(cols, list) else [cols]
        if not all(type(c) is int and 0 <= c < width for c in cols) or (not many and len(cols) > 1):
            raise Invalid(f"the {field.replace('_', ' ')} column is not in this file")
        if cols:
            out[field] = sorted(cols) if many else cols[0]
    if not ("link" in out or "text" in out):
        raise Invalid("choose the column with the post's link or its words")
    if not set(out) & set(FIELDS):
        raise Invalid("choose at least one column of numbers")
    return out


def _words(text: str) -> str:
    return " ".join(text.split())


def _match(link: str, text: str, published: list[dict]) -> tuple[dict | None, str, str]:
    key = posts.link_key(link) if link else None
    if key:
        same = [p for p in published if p["key"] == key]
        if len(same) == 1:
            return same[0], "link", ""
        if same:
            return None, "", f"That link is on {len(same)} posts"
    start = _words(re.sub(r"(\u2026|\.\.\.)\s*$", "", text))
    if len(start) < MIN_TEXT:
        return None, "", "No post has this link" if link else "No link, and the words are too short to be sure"
    found = [p for p in published if p["words"].startswith(start)]
    if key:  # a link of the same kind that differs is a different post, whatever its words
        found = [p for p in found if p["platform"] == key[0] and not (p["key"] and p["key"][:2] == key[:2] and key[1] != "path")]
    if len(found) == 1:
        return found[0], "text", ""
    return None, "", f"These words start {len(found)} posts" if found else "No published post matches"


def preview(con, data: bytes, filename: str, mapping: dict | None = None, sheet: str | None = None) -> dict:
    """What an import would do. Writes nothing."""
    tables = read_tables(data, filename)
    if not tables:
        raise Invalid("that file has no sheets")
    if sheet is None:
        sheet = max(tables, key=lambda n: _score(_find_header(tables[n])[1]))
    if sheet not in tables:
        raise Invalid("that sheet is not in the file")
    rows = tables[sheet]
    head, auto = _find_header(rows)
    header = rows[head] if rows else []
    width = max((len(r) for r in rows), default=0)
    out = {"sheets": [n for n in tables if n], "sheet": sheet, "columns": header + [""] * (width - len(header)), "mapping": auto,
           "rows": [], "unmatched": [], "problems": []}
    if mapping is None and not _score(auto):
        out["problems"].append("No column was recognised. Choose which column is which.")
        if not width or width < 2:
            raise Invalid("no column of numbers was found in that file")
        return out
    chosen = _clean_mapping(mapping if mapping is not None else auto, width)
    out["mapping"] = chosen
    published = []
    for p in posts.load_many(con, "status = 'published' AND deleted_at IS NULL"):
        published.append({"id": p["id"], "title": p["title"], "platform": p["platform"], "key": posts.link_key(p["url"]) if p["url"] else None,
                          "words": _words(p["parts"][0]["text"] if p["parts"] else "")})
    got: dict[int, dict] = {}
    clashed: set[int] = set()

    def nearest(cols: list[int], col: int) -> int | None:
        return max((c for c in cols if c <= col), default=min(cols, default=None))

    links, texts = chosen.get("link", []), chosen.get("text", [])
    for n, row in enumerate(rows[head + 1:], head + 2):

        def cell(i: int | None, row: list[str] = row) -> str:
            return row[i] if i is not None and i < len(row) else ""

        blocks: dict[tuple, dict] = {}
        for field in FIELDS:
            col = chosen.get(field)
            if col is None or not cell(col):
                continue
            try:
                value = parse_number(cell(col))
            except Invalid as e:
                out["problems"].append(f"Row {n}, {field.replace('_', ' ')}: {e}")
                continue
            if value is not None:
                blocks.setdefault((nearest(links, col), nearest(texts, col)), {})[field] = value
        if not blocks:
            link, text = next((cell(i) for i in links if cell(i)), ""), next((cell(i) for i in texts if cell(i)), "")
            if link or text:
                out["unmatched"].append({"row": n, "reason": "No numbers in this row", "link": link, "text": text[:120]})
            continue
        for (li, ti), values in blocks.items():
            link, text = cell(li), cell(ti)
            post, how, reason = _match(link, text, published)
            if not post:
                out["unmatched"].append({"row": n, "reason": reason, "link": link, "text": text[:120]})
                continue
            item = got.setdefault(post["id"], {"row": n, "post_id": post["id"], "title": post["title"], "how": how, "values": {}})
            if any(item["values"].get(k, v) != v for k, v in values.items()):
                clashed.add(post["id"])
                out["unmatched"].append({"row": n, "reason": "Two different numbers for the same post", "link": link, "text": text[:120]})
            item["values"] |= values
    out["rows"] = [r for pid, r in got.items() if pid not in clashed]
    out["problems"] = out["problems"][:50]
    out["unmatched"] = out["unmatched"][:200]
    return out


def apply(con, data: bytes, filename: str, mapping: dict | None = None, sheet: str | None = None, captured_at: str | None = None,
          now: datetime | None = None) -> dict:
    """Do what the preview showed, all of it or none."""
    now = now or posts.utcnow()
    out = preview(con, data, filename, mapping, sheet)
    added = already = 0
    with db.tx(con):
        for row in out["rows"]:
            done = add(con, row["post_id"], row["values"], captured_at, "import", now)
            added += done["added"]
            already += not done["added"]
    return out | {"added": added, "already": already}


def parse_mapping(raw: str) -> dict | None:
    if not raw:
        return None
    try:
        got = json.loads(raw)
    except json.JSONDecodeError as e:
        raise Invalid("the column mapping can't be read") from e
    if not isinstance(got, dict):
        raise Invalid("the column mapping can't be read")
    return got
