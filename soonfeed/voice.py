"""The person's own voice: gold posts they give, and what they change in the engine's drafts.

Nothing here edits voice.md unless the person accepts a rule. Idea from open-stanley's "learn" skill (MIT).
"""

from __future__ import annotations

import json
import re
import statistics
import unicodedata
from datetime import datetime

from . import db, posts
from .posts import NEED, PLATFORMS, Conflict, Invalid
from .workspace import locked, write_atomic

SITE = {"linkedin": "LinkedIn", "x": "X"}
MARK = re.compile(r"\Aplatform: (linkedin|x)\b")
LINKS = re.compile(r"https?://\S+|\b[\w-]+\.(?:com|io|ai|dev|app|org|net)\b\S*", re.IGNORECASE)
STOP = {
    "about", "after", "again", "also", "and", "any", "are", "because", "been", "before", "being", "but", "can", "could", "did", "does",
    "doing", "for", "from", "had", "has", "have", "here", "how", "into", "its", "more", "most", "not", "now", "off", "once", "only",
    "other", "our", "out", "over", "own", "same", "she", "should", "some", "such", "than", "that", "the", "their", "them", "then", "there",
    "these", "they", "this", "those", "through", "too", "under", "until", "was", "were", "what", "when", "where", "which", "while", "who",
    "whom", "why", "will", "with", "would", "you", "your"}
TIMES = 3  # a change is a habit after this many posts
SUGGESTIONS = "voice-suggestions.json"
HEADING = "## From your edits"


# ---------------------------------------------------------------- gold posts

def _gold_files(ws) -> list:
    d = ws.memory / "gold"
    return [f for f in d.glob("*.md") if f.name != "README.md"] if d.is_dir() else []


def gold_posts(ws, platforms: list[str], limit: int = 5) -> list[str]:
    """For these platforms first, then those that don't say, then the rest; newest first within each."""
    def read(f):
        text = f.read_text(encoding="utf-8", errors="replace").strip()
        m = MARK.match(text)
        return (1 if not m else 0 if m[1] in platforms else 2), -f.stat().st_mtime, text[:4000]
    return [text for *_, text in sorted(map(read, _gold_files(ws)))[:limit]]


def add_gold(ws, platform: str, text: str, name: str = "") -> str:
    """Keep one past post. The same words are kept once."""
    text = str(text).replace("\r\n", "\n").strip()
    if platform not in PLATFORMS:
        raise Invalid("platform must be linkedin or x")
    if not text:
        raise Invalid("Paste the words of the post.")
    if len(text) > 6000:
        raise Invalid("That is too long for one post.")
    whole = f"platform: {platform}\n\n{text}\n"
    with locked(ws.root):
        for f in _gold_files(ws):
            if f.read_text(encoding="utf-8", errors="replace") == whole:
                return f"gold/{f.name}"
        stem = name or f"{platform}-{datetime.now():%Y%m%d}"
        file, n = f"gold/{stem}.md", 1
        while (ws.memory / file).exists():
            n += 1
            file = f"gold/{stem}-{n}.md"
        ws.write(file, whole)
    return file


def keep_post(con, post_id: int) -> str:
    post = posts.load(con, post_id)
    if post["status"] != "published":
        raise Conflict("Only a post that is out can be kept as gold.")
    return add_gold(con.ws, post["platform"], _words(post["platform"], post["parts"]), f"post-{post_id}")


# ---------------------------------------------------------------- what the person changed

def _words(platform: str, parts: list[dict]) -> str:
    skip = ("first_comment",) if platform == "x" else ("first_comment", "reply")
    return "\n\n".join(p["text"] for p in parts if p["role"] not in skip and p["text"].strip())


def edit_pairs(con) -> list[dict]:
    """The engine's last draft before approval beside what was approved, newest first, where they differ."""
    found = db.rows(con, """SELECT p.id, p.platform, p.title, p.approved_snapshot AS after,
                              (SELECT r.snapshot FROM post_revisions r WHERE r.post_id = p.id AND r.at <= p.approved_at
                                 AND (r.label LIKE 'Draft %' OR r.label LIKE 'Improved%') ORDER BY r.id DESC LIMIT 1) AS before
                            FROM posts p WHERE p.approved_snapshot IS NOT NULL AND p.deleted_at IS NULL
                            ORDER BY p.approved_at DESC, p.id DESC LIMIT 60""")
    out = []
    for r in found:
        if not r["before"]:
            continue
        before, after = json.loads(r["before"])["parts"], json.loads(r["after"])["parts"]
        if [(p["role"], p["text"]) for p in before] != [(p["role"], p["text"]) for p in after]:
            title = r["title"] or _words(r["platform"], after).strip().split("\n")[0][:80]
            out.append({"id": r["id"], "platform": r["platform"], "title": title, "before": before, "after": after})
    return out


def examples(con, platforms: list[str], limit: int = 3) -> str:
    """Up to three before and after pairs for the writer, its own platforms first."""
    pairs = [p for p in edit_pairs(con) if _words(p["platform"], p["before"]) != _words(p["platform"], p["after"])]
    pairs.sort(key=lambda p: p["platform"] not in platforms)
    shown = "\n\n".join(f"Your draft:\n{_words(p['platform'], p['before'])[:1500]}\nWhat they approved:\n{_words(p['platform'], p['after'])[:1500]}"
                        for p in pairs[:limit])
    return f"\n<edits>\nHow the person changed earlier drafts. For their way of writing only, never for facts.\n\n{shown}\n</edits>" if shown else ""


def _plain(text: str) -> str:
    return unicodedata.normalize("NFKC", LINKS.sub(" ", NEED.sub(" ", text))).replace("’", "'")


VARIANTS = re.compile("[\ufe00-\ufe0f]")  # they pick a drawing of the character before them
JOINERS = "\u200c\u200d"  # invisible, but part of the spelling of some languages


def whole_words(text: str, also: str = "") -> list[str]:
    """Whole words of any language: letters and digits with the marks that belong to them, and the characters in `also`. Nothing of an emoji."""
    def part(c: str) -> bool:
        return c in also or c in JOINERS or (unicodedata.category(c) != "Me" and unicodedata.category(c)[0] in "LMN")

    text = VARIANTS.sub("", text)
    words = ("".join(c if part(c) else " " for c in text)).split()
    return [w.strip(JOINERS) for w in words if any(unicodedata.category(c)[0] in "LN" for c in w)]


def _split(text: str) -> list[str]:
    return whole_words(text.lower(), also="'")


def _vocabulary(text: str) -> set[str]:
    words = (w.strip("'") for w in _split(re.sub(r"[#@]\S+", " ", _plain(text))))
    return {w for w in words if len(w) > 3 and w not in STOP and not any(c.isdigit() for c in w)}


def _opener(text: str) -> str:
    return " ".join(_split(_plain(text).strip().split("\n")[0])[:2])


def _always_dropped(seen: list[tuple[str, bool]]) -> list[tuple[str, list]]:
    """[(thing, the posts)] for things the draft had at least TIMES times and the person removed every time."""
    had: dict[str, list] = {}
    kept = set()
    for thing, post, stayed in seen:
        had.setdefault(thing, []).append(post)
        if stayed:
            kept.add(thing)
    return sorted(((t, ps) for t, ps in had.items() if len(ps) >= TIMES and t not in kept), key=lambda x: (-len(x[1]), x[0]))


def _habits(pairs: list[dict]):
    """(key, the rule in words, the posts that show it), strongest first."""
    texts = [(p, _words(p["platform"], p["before"]), _words(p["platform"], p["after"])) for p in pairs]
    for opener, ps in _always_dropped([(_opener(b), p, _opener(a) == _opener(b)) for p, b, a in texts if " " in _opener(b)]):
        yield f"opener:{opener}", f'Do not open a post with "{opener.capitalize()}".', ps

    linked = lambda parts, later: any(LINKS.search(x["text"]) for x in (parts[1:] if later else parts[:1]))
    for key, rule, was_later in (("link:in", "Put the link in the post itself.", True),
                                 ("link:out", "Put the link in the first comment or a reply, not in the post.", False)):
        ps = [p for p in pairs if linked(p["before"], was_later) and not linked(p["before"], not was_later)
              and linked(p["after"], not was_later) and not linked(p["after"], was_later)]
        if len(ps) >= TIMES:
            yield key, rule, ps

    seen = [(w, p, w in _vocabulary(a)) for p, b, a in texts for w in _vocabulary(b)]
    for word, ps in _always_dropped(seen):
        yield f"word:{word}", f'Do not use the word "{word}".', ps

    for platform in PLATFORMS:
        mine = [(p, len(b.split()), len(a.split())) for p, b, a in texts if p["platform"] == platform]
        cut = [(p, after) for p, before, after in mine if before >= 20 and after <= 0.8 * before]  # a word off a one-liner is not a habit
        if len(cut) >= TIMES and len(cut) * 3 >= len(mine) * 2:
            around = max(10, round(statistics.median(a for _, a in cut) / 10) * 10)
            yield f"short:{platform}", f"Keep {SITE[platform]} posts short, around {around} words.", [p for p, _ in cut]


def _decided(ws) -> dict:
    try:
        got = json.loads((ws.root / SUGGESTIONS).read_text(encoding="utf-8"))
        return {k: [x for x in got.get(k, []) if isinstance(x, str)] for k in ("accepted", "dismissed")}
    except (OSError, ValueError, AttributeError, TypeError):
        return {"accepted": [], "dismissed": []}


def suggestion(con) -> dict | None:
    """One rule to offer for voice.md, or None."""
    done = _decided(con.ws)
    answered, voice = set(done["accepted"] + done["dismissed"]), con.ws.read("voice.md")
    for key, rule, ps in _habits(edit_pairs(con)):
        if key not in answered and rule not in voice:
            return {"key": key, "rule": rule, "posts": [{"id": p["id"], "title": p["title"]} for p in ps[:TIMES]]}
    return None


def decide(con, key: str, accept: bool) -> None:
    """The person's answer. Accepting adds the one line to voice.md; either way it is not asked again."""
    with locked(con.ws.root):
        offered = suggestion(con)
        if not offered or offered["key"] != key:
            raise Conflict("That suggestion is no longer open.")
        done = _decided(con.ws)
        done["accepted" if accept else "dismissed"].append(key)
        if accept:
            voice = con.ws.read("voice.md").rstrip()
            if HEADING not in voice:
                voice += f"\n\n{HEADING}\n"
                con.ws.write("voice.md", f"{voice.strip()}\n\n- {offered['rule']}\n")
            else:
                head, _, rest = voice.partition(HEADING)
                con.ws.write("voice.md", f"{head}{HEADING}\n\n- {offered['rule']}\n{rest.lstrip(chr(10))}\n".rstrip() + "\n")
        write_atomic(con.ws.root / SUGGESTIONS, json.dumps(done, indent=2) + "\n")
