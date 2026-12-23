"""The quiet sounds a video may add, made here in code: a click, a soft move between scenes, and a calm bed. No files are shipped.

The idea of synthesising them follows explainroo (MIT, see NOTICE).
"""

from __future__ import annotations

import math
import random
import wave
from array import array
from pathlib import Path

RATE = 24000


def _write(path: Path, samples: array) -> Path:
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes(samples.tobytes())
    return path


def _click() -> list[float]:
    return [0.16 * math.exp(-i / (RATE * 0.006)) * math.sin(2 * math.pi * 1500 * i / RATE) for i in range(int(RATE * 0.04))]


def _move() -> list[float]:
    """Soft filtered noise that swells and fades."""
    noise, last, out, n = random.Random(7), 0.0, [], int(RATE * 0.35)
    for i in range(n):
        last += 0.12 * (noise.uniform(-1, 1) - last)
        out.append(0.14 * last * math.sin(math.pi * i / n) ** 2)
    return out


def effects(path: Path, seconds: float, clicks: list[float], moves: list[float]) -> Path:
    """One track as long as the video with each sound at its moment."""
    track = array("h", bytes(2 * int(RATE * seconds)))
    for sound, moments in ((_click(), clicks), (_move(), moves)):
        for at in moments:
            first = max(0, int(at * RATE))
            for i, v in enumerate(sound[:max(0, len(track) - first)], first):
                track[i] = max(-32767, min(32767, track[i] + int(v * 32767)))
    return _write(path, track)


def bed(path: Path) -> Path:
    """Sixteen seconds of slow, low chords that loop without a seam."""
    chords = ((220.0, 261.63, 329.63), (174.61, 220.0, 261.63), (196.0, 261.63, 329.63), (196.0, 246.94, 293.66))
    n = RATE * 4
    out = array("h")
    for chord in chords:
        steps = [2 * math.pi * f / RATE for f in chord]
        for i in range(n):
            swell = min(1.0, i / (RATE * 0.8), (n - i) / (RATE * 0.8))
            v = sum(math.sin(s * i) + 0.2 * math.sin(2 * s * i) for s in steps) / 3
            out.append(int(0.07 * swell * v * 32767))
    return _write(path, out)
