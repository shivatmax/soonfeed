"""Captions that follow the voice: short groups of words and when each is said.

The Mac's `say` gives no word timings when it writes to a file, so they are estimated from the length of each word and the
pauses heard in the recording. Group balancing follows explainroo (MIT, see NOTICE).
"""

from __future__ import annotations

import itertools
import re
import subprocess
from pathlib import Path

LEAST, MOST, CHARS = 2, 6, 30
STOP, COMMA = re.compile(r"[.!?…]['\"’”)\]]*$"), re.compile(r"[,;:]['\"’”)\]]*$")


def groups(words: list[str]) -> list[tuple[int, int]]:
    """(first, after last) of each group: 2 to 6 words, even in length, broken where a sentence or clause ends."""
    n = len(words)
    if n <= LEAST:
        return [(0, n)] if n else []
    best: list[tuple[float, int]] = [(0.0, -1)]
    for end in range(1, n + 1):
        options = []
        for start in range(max(0, end - MOST), end - LEAST + 1):
            if start == 1:
                continue
            chars = len(" ".join(words[start:end]))
            cost = best[start][0] + (CHARS - chars) ** 2 + max(0, chars - CHARS) * 200 + 120
            if end < n and STOP.search(words[end - 1]):
                cost -= 400
            elif end < n and COMMA.search(words[end - 1]):
                cost -= 150
            cost += sum(400 for w in words[start:end - 1] if STOP.search(w))  # not across a sentence end
            options.append((cost, start))
        best.append(min(options) if options else (float("inf"), -1))
    out, end = [], n
    while end > 0:
        start = best[end][1]
        out.append((start, end))
        end = start
    return out[::-1]


def _weight(word: str) -> float:
    letters = sum(c.isalpha() for c in word)
    return 2 + letters + 4 * sum(c.isdigit() for c in word)  # a digit takes about a word to say


def times(words: list[str], length: float, quiet: list[tuple[float, float]] = ()) -> list[float]:
    """When each word starts, inside `length` seconds. `quiet` are the silences heard in the recording."""
    lead = next((end for start, end in quiet if start <= 0.05), 0.0)
    stop = next((start for start, end in quiet if end >= length - 0.05 and start > lead), length)
    pauses = [(a, b) for a, b in quiet if a > lead and b < stop]
    after = [8 if STOP.search(w) else 4 if COMMA.search(w) else 0 for w in words]
    weights = [_weight(w) for w in words]
    total = sum(weights) + sum(after[:-1])
    if not total:
        return []
    guess, at = [], 0.0
    for w, p in zip(weights, after, strict=True):
        guess.append(lead + (stop - lead) * at / total)
        at += w + p
    # a pause heard near a full stop or comma fixes where the next word starts
    anchors = [(0, lead)]
    for i in range(1, len(words)):
        if after[i - 1]:
            near = [b for a, b in pauses if abs(b - guess[i]) < 0.7 and b > anchors[-1][1]]
            if near:
                anchors.append((i, min(near, key=lambda b: abs(b - guess[i]))))
    anchors.append((len(words), stop))
    out: list[float] = []
    for (i, t0), (j, t1) in itertools.pairwise(anchors):
        part = sum(weights[i:j]) + sum(after[i:j - 1])
        done = 0.0
        for k in range(i, j):
            out.append(round(t0 + (t1 - t0) * done / part, 3))
            done += weights[k] + after[k]
    return out


def silences(path: Path, length: float) -> list[tuple[float, float]]:
    p = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-protocol_whitelist", "file,pipe", "-i", str(path),
                        "-af", "silencedetect=n=-40dB:d=0.12", "-f", "null", "-"], capture_output=True, text=True, errors="replace",
                       timeout=120, check=False)
    starts = [float(x) for x in re.findall(r"silence_start: (-?[\d.]+)", p.stderr)]
    ends = [float(x) for x in re.findall(r"silence_end: ([\d.]+)", p.stderr)]
    ends += [length] * (len(starts) - len(ends))
    return [(max(0.0, a), b) for a, b in zip(starts, ends, strict=False)]


def follow(spoken: str, shown: int, length: float, quiet: list[tuple[float, float]], at: float) -> list[list[tuple[str, float]]]:
    """The last `shown` words of what is spoken, in groups, each word with its second in the scene (`at` is when the voice starts)."""
    words = spoken.split()
    starts = times(words, length, quiet)
    words, starts = words[-shown:], starts[-shown:]
    return [[(words[i], round(at + starts[i], 3)) for i in range(a, b)] for a, b in groups(words)]
