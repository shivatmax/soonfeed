"""Soft notes about a post that need more than its own words: "you already said this" and "what can you show?".

Both are hints on the checks list and never block. Repeats compare runs of three words within one platform.
"""

from __future__ import annotations

import re
import unicodedata

COUNTED = ("draft", "approved", "handed_over", "published")  # not options still being weighed, nor posts set aside
OPEN = ("idea", "draft", "approved", "handed_over")
RUNS, SHARE = 4, 0.3  # this many shared runs, and this much of the post being checked
NOT_WORDS = re.compile(r"\[(?:NEED|TODO|TBD|INSERT)[^\]]*\]|https?://\S+|\b[\w-]+\.(?:com|io|ai|dev|app|org|net)\b\S*|[#@]\w+")
VISIBLE = re.compile(r"(?i)\b(?:screen(?:shot)?s?|buttons?|dashboard|menu|redesign\w*|dark mode|layout|demo|before and after|charts?|graphs?"
                     r"|editor|sidebar|interface|animation|new look|looks like|you can see)\b")


def _said(post: dict) -> str:
    """The words that are the post: not the first comment, and not your own replies under a LinkedIn post."""
    skip = ("first_comment",) if post["platform"] == "x" else ("first_comment", "reply")
    return "\n".join(p["text"] for p in post["parts"] if p["role"] not in skip)


def _runs(post: dict) -> set[tuple[str, ...]]:
    words = re.findall(r"\w+(?:'\w+)?", NOT_WORDS.sub(" ", unicodedata.normalize("NFKC", _said(post))).lower().replace("’", "'"))
    return set(zip(words, words[1:], words[2:], strict=False))


def _apart(a: dict, b: dict) -> bool:
    if a["status"] == "idea" and a["local_date"] and a["local_date"] == b["local_date"]:  # an option would take that post's place
        return False
    return not any(a[k] is not None and a[k] == b[k] for k in ("option_group", "sequence_id"))


def repeated(post: dict, others: list[dict]) -> list[dict]:
    mine = _runs(post) if post["status"] in OPEN else set()
    if len(mine) < RUNS:
        return []
    best, most = None, 0
    for o in others:
        if o["id"] != post["id"] and o["platform"] == post["platform"] and o["status"] in COUNTED and _apart(post, o):
            n = len(mine & _runs(o))
            if n > most:
                best, most = o, n
    if not best or most < RUNS or most / len(mine) < SHARE:
        return []
    return [{"rule": "said-before", "severity": "soft", "message": f"You already said much of this in “{best['title'][:60]}”",
             "quote": "", "part": None, "post": best["id"]}]


def nothing_to_show(post: dict) -> list[dict]:
    if post["status"] not in OPEN or any(p["media"] for p in post["parts"]) or not VISIBLE.search(_said(post)):
        return []
    return [{"rule": "nothing-to-show", "severity": "soft", "message": "What can you show? A picture or a short clip would help",
             "quote": "", "part": None}]


def hints(post: dict, others: list[dict]) -> list[dict]:
    return repeated(post, others) + nothing_to_show(post)
