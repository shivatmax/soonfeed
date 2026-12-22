"""X's own way of counting characters (twitter-text v3): 280 weighted; any link is 23; an emoji is 2.

The browser uses X's `twitter-text` package. This is the same rule for the server, checked against that package's
answers in tests/x_count_cases.json. One known difference: that package is from 2020 and counts emoji added since as 4;
X's rules page says every emoji is 2, so we use 2 (web/src/lib/xcount.ts does the same). The TLD lists in tlds.json come from twitter-text (Apache-2.0).
"""

from __future__ import annotations

import json
import unicodedata
from pathlib import Path

import regex

LIMIT = 280
URL_WEIGHT = 23
_RANGES = ((0, 4351), (8192, 8205), (8208, 8223), (8242, 8247))  # these count 1, everything else 2

_T = json.loads((Path(__file__).parent / "tlds.json").read_text())
_TLD = "|".join(sorted((regex.escape(t) for t in _T["gtld"] + _T["cctld"]), key=len, reverse=True))
_LABEL = r"[\p{L}\p{N}](?:[\p{L}\p{N}_-]*[\p{L}\p{N}])?"
_PATH = r"(?:/(?:(?:[^\s()<>]|\([^\s()<>]*\))*(?:[^\s()<>.,:;!?'\"\]]|\([^\s()<>]*\)))?)?"
_URL = regex.compile(
    rf"(?<![\p{{L}}\p{{N}}@$#/_.-])(?:https?://)?(?:{_LABEL}\.)+(?:{_TLD})(?![\p{{L}}\p{{N}}@_-])(?:\:\d+)?{_PATH}"
    r"(?:\?[^\s<>]*[^\s<>.,:;!?'\")])?", regex.I)
_EMOJI = regex.compile(
    r"\p{Regional_Indicator}{2}|[0-9#*]\uFE0F?\u20E3"
    r"|(?:\p{Emoji_Presentation}|\p{Emoji}\uFE0F|\p{Extended_Pictographic}(?=\p{Emoji_Modifier}|\u200D))"
    r"\p{Emoji_Modifier}?(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*")


def _weight(ch: str) -> int:
    c = ord(ch)
    return 1 if any(a <= c <= b for a, b in _RANGES) else 2


def x_count(text: str) -> int:
    text = unicodedata.normalize("NFC", text or "")
    total = 0
    pos = 0
    for m in _URL.finditer(text):
        total += _plain(text[pos:m.start()]) + URL_WEIGHT
        pos = m.end()
    return total + _plain(text[pos:])


def _plain(text: str) -> int:
    total = 0
    pos = 0
    for m in _EMOJI.finditer(text):
        total += sum(map(_weight, text[pos:m.start()])) + 2
        pos = m.end()
    return total + sum(map(_weight, text[pos:]))
