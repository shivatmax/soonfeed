"""Look at the finished video, not at what we meant to make. What ruins it stops it; the rest comes back as notes.

The kinds of check follow explainroo and cinetic (both MIT, see NOTICE).
"""

from __future__ import annotations

import io
import re
import subprocess
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageStat

from .page import SIZES

SMALL = 160  # the width frames are looked at
BLANK = 12  # a picture whose lightest and darkest points are closer than this shows nothing
CORNER = 32  # pixels of the frame: a clip has round corners and an edge, which are not part of what it shows
FROZEN = 3.0  # seconds
READABLE = 28  # pixels of the frame: smaller words are hard to read on a phone

# Each word's size, and its contrast with the colour behind it, for every scene. Colours are resolved by painting them.
LOOK = """(() => {
  const paint = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const rgba = (c) => { paint.clearRect(0, 0, 1, 1); paint.fillStyle = c; paint.fillRect(0, 0, 1, 1); return paint.getImageData(0, 0, 1, 1).data; };
  const lum = (c) => { const [r, g, b] = [c[0], c[1], c[2]].map((v) => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
  const behind = (el) => { for (; el; el = el.parentElement) { const c = rgba(getComputedStyle(el).backgroundColor); if (c[3] > 200) return c; } return [255, 255, 255, 255]; };
  return [...document.querySelectorAll(".page")].flatMap((page, n) => [...page.querySelectorAll("h1, h2, p, .tag, .grp")].map((el) => {
    const s = getComputedStyle(el), a = lum(rgba(s.color)), b = lum(behind(el));
    return { scene: n + 1, size: parseFloat(s.fontSize), ratio: (Math.max(a, b) + .05) / (Math.min(a, b) + .05) };
  }));
})()"""


def words(found: list[dict]) -> tuple[list[str], str]:
    """Notes about small or faint words, and why the video must stop, if it must."""
    notes, stop = [], ""
    for kind, bad in (("size", [f for f in found if f["size"] < READABLE]), ("ratio", [f for f in found if f["ratio"] < 3])):
        for n in sorted({f["scene"] for f in bad}):
            if kind == "size":
                notes.append(f"Scene {n}: some words are small on a phone. Use fewer words.")
            elif min(f["ratio"] for f in bad if f["scene"] == n) < 1.6:
                stop = f"the words in scene {n} can't be seen against what is behind them. Choose another look or project colour."
            else:
                notes.append(f"Scene {n}: some words are faint against their background. Try another look.")
    return notes, stop


def _frames(path: Path, width: int, height: int):
    p = subprocess.Popen(["ffmpeg", "-v", "error", "-protocol_whitelist", "file,pipe", "-i", str(path), "-vf", f"scale={width}:{height},format=gray",
                          "-f", "rawvideo", "pipe:1"], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    try:
        while len(data := p.stdout.read(width * height)) == width * height:
            yield Image.frombytes("L", (width, height), data)
    finally:
        p.kill()
        p.wait()


def _blank(im: Image.Image) -> bool:
    low, high = im.getextrema()
    return high - low < BLANK


def stretches(bad: list[bool], fps: int, least: float) -> list[float]:
    """The second each run of at least `least` seconds starts."""
    out, run = [], 0
    for i, b in enumerate([*bad, False]):
        if b:
            run += 1
        else:
            if run >= least * fps:
                out.append((i - run) / fps)
            run = 0
    return out


def flashes(means: list[float], fps: int) -> float | None:
    """The second where the picture jumps between light and dark more than three times in a second, if any."""
    turns, low, high, way = [], means[0] if means else 0, means[0] if means else 0, 0
    for i, m in enumerate(means):
        low, high = min(low, m), max(high, m)
        if way <= 0 and m - low > 25:
            way, high = 1, m
            turns.append(i)
        elif way >= 0 and high - m > 25:
            way, low = -1, m
            turns.append(i)
    return next((turns[i] / fps for i in range(len(turns) - 6) if turns[i + 6] - turns[i] <= fps), None)


def frozen(path: Path, box: tuple[int, int, int, int], start: float, seconds: float) -> float | None:
    """The second (of the video) a clip stops changing for more than three seconds."""
    x, y, w, h = box
    p = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-ss", f"{start:.3f}", "-t", f"{seconds:.3f}", "-protocol_whitelist", "file,pipe",
                        "-i", str(path), "-vf", f"crop={w}:{h}:{x}:{y},freezedetect=n=-60dB:d={FROZEN}", "-an", "-f", "null", "-"],
                       capture_output=True, text=True, errors="replace", timeout=600, check=False)
    got = re.search(r"freeze_start: ([\d.]+)", p.stderr)
    return start + float(got[1]) if got else None


def watch(path: Path, fmt: str, times: list[dict], clips: dict[int, tuple[int, int, int, int]], fps: int) -> tuple[list[str], str]:
    """Blank, black, frozen and flashing stretches, and whether anything moves at the start."""
    w, h = SIZES[fmt][:2]
    sw, sh = SMALL, round(h * SMALL / w / 2) * 2
    regions = {}
    for i, (x, y, bw, bh) in clips.items():
        dx, dy = min(CORNER, bw // 4), min(CORNER, bh // 4)
        regions[i] = (-(-(x + dx) * sw // w), -(-(y + dy) * sh // h), (x + bw - dx) * sw // w, (y + bh - dy) * sh // h)
    means, blank, empty, second, last = [], [], {i: [] for i in clips}, None, None
    scene = 0
    for n, frame in enumerate(_frames(path, sw, sh)):
        while scene + 1 < len(times) and n >= times[scene]["first"] + times[scene]["frames"]:
            scene += 1
        means.append(ImageStat.Stat(frame).mean[0])
        blank.append(_blank(frame))
        if scene in regions:
            empty[scene].append(_blank(frame.crop(regions[scene])))
        if n == 1:  # not frame 0: that one is the poster
            second = frame
        if n <= fps:
            last = frame
    if second is None:
        return [], "the video has no pictures"
    notes = []
    for i, t in enumerate(times):
        if blank[min(t["first"] + int(t["frames"] * 0.7), len(blank) - 1)]:
            return notes, f"scene {i + 1} came out blank"
    for i, bad in empty.items():
        shown = bad[fps // 2:] or bad  # it fades in first
        if shown and all(shown):
            return notes, f"the clip in scene {i + 1} shows only a blank picture"
        notes += [f"Scene {i + 1}: the clip is blank around second {times[i]['start'] + at:.0f}." for at in stretches(bad, fps, 1.0)[:1]]
    notes += [f"The picture is blank around second {at:.0f}." for at in stretches(blank, fps, 1.0)[:2]]
    moved = ImageChops.difference(second, last).point(lambda v: 255 if v > 24 else 0)
    if ImageStat.Stat(moved).mean[0] / 255 < 0.0005:
        return notes, "nothing moves in the first second"
    at = flashes(means, fps)
    if at is not None:
        notes.append(f"Flashes quickly around second {at:.0f}. This can harm some viewers, so cut that part.")
    for i, box in clips.items():
        at = frozen(path, box, times[i]["start"], times[i]["end"] - times[i]["start"])
        if at is not None:
            notes.append(f"Scene {i + 1}: the picture stands still for over 3 seconds from second {at:.0f}. Shorten it or play it faster.")
    return notes, ""


def sheet(path: Path, fmt: str, times: list[dict], tmp: Path) -> bytes:
    """One picture with a frame of every scene, numbered, so the whole video can be seen at once."""
    w, h = SIZES[fmt][:2]
    cw, ch = (480, round(480 * h / w)) if w >= h else (270, round(270 * h / w))
    cols = min(4, len(times))
    out = Image.new("RGB", (cols * (cw + 16) + 16, -(-len(times) // cols) * (ch + 16) + 16), (40, 44, 52))
    for i, t in enumerate(times):
        dest = tmp / f"sheet-{fmt}-{i}.png"
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-ss", f"{t['start'] + (t['end'] - t['start']) * 0.7:.3f}", "-protocol_whitelist", "file,pipe",
                        "-i", str(path), "-frames:v", "1", "-vf", f"scale={cw}:{ch}", str(dest)], capture_output=True, timeout=120, check=True)
        x, y = 16 + (i % cols) * (cw + 16), 16 + (i // cols) * (ch + 16)
        with Image.open(dest) as frame:
            out.paste(frame, (x, y))
        draw = ImageDraw.Draw(out)
        draw.rectangle((x, y, x + 34, y + 28), fill=(40, 44, 52))
        draw.text((x + 10, y + 4), str(i + 1), fill=(255, 255, 255), font_size=18)
    buf = io.BytesIO()
    out.save(buf, "PNG")
    return buf.getvalue()
