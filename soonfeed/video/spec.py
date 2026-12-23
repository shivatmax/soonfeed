"""The description of a short video, checked strictly: what is not understood is refused, not ignored."""

from __future__ import annotations

import json
import math
import re
from pathlib import Path

from .. import library
from ..posts import Invalid
from .page import THEMES

FPS = 30
MAX_SCENES, MAX_SECONDS = 20, 180
FORMATS = ("16x9", "1x1", "9x16")
AUDIO = re.compile(r"[\w][\w .-]{0,120}\.(mp3|wav|m4a|aac|aiff|aif|flac|ogg)", re.IGNORECASE)
# kind: (fields that must be there, fields that may be)
KINDS = {
    "title": (("text",), ("sub",)),
    "text": (("text",), ("sub",)),
    "image": (("asset_id",), ("text", "zoom", "caption")),
    "clip": (("asset_id",), ("text", "caption", "focus", "from", "speed")),
    "before_after": (("asset_id", "after_asset_id"), ("text", "zoom", "caption")),
    "captioned_clip": (("asset_id", "caption"), ("text", "focus", "from", "speed")),
    "end": (("text",), ("sub",)),
}
ALWAYS = ("kind", "seconds", "say")
LIMITS = {"text": 120, "sub": 140, "caption": 140, "say": 500}


def audio_file(ws, name: object) -> Path:
    """A sound the person put in this project's files/audio folder. A name only: never a path."""
    if not isinstance(name, str) or not AUDIO.fullmatch(name):
        raise Invalid("a sound is the name of a file in this project's files/audio folder (mp3, wav, m4a, aac, aiff, flac, ogg)")
    root = (ws.files / "audio").resolve()
    p = (root / name).resolve()
    if p.parent != root or not p.is_file():
        raise Invalid(f"there is no sound called {name} in files/audio")
    return p


def _number(v: object) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def _steps(value: object, where: str, recorded: bool = False) -> list[dict]:
    """Moments to zoom to. A recorder's boxes may stick out of the picture a little, so those are trimmed to it."""
    if not isinstance(value, list) or len(value) > 200:
        raise Invalid(f'{where} is a list of up to 200 moments, or "recorded"')
    out = []
    for step in value:
        box = step.get("box") if isinstance(step, dict) else None
        if not (isinstance(box, list) and len(box) == 4 and all(map(_number, box)) and _number(step.get("at")) and step["at"] >= 0
                and isinstance(step.get("click", False), bool) and (recorded or not set(step) - {"at", "box", "click"})):
            raise Invalid(f'{where}: each moment is {{"at": seconds, "box": [x, y, width, height] as parts of 1, "click": true or false}}')
        x, y, w, h = box
        if recorded:
            x, y, w, h = max(0, x), max(0, y), min(1, x + w) - max(0, x), min(1, y + h) - max(0, y)
            if w <= 0 or h <= 0:
                continue
        elif not (x >= 0 and y >= 0 and w > 0 and h > 0 and x + w <= 1.001 and y + h <= 1.001):
            raise Invalid(f"{where}: a box stays inside the picture, in parts of 1")
        out.append({"at": float(step["at"]), "box": [round(float(v), 5) for v in (x, y, w, h)], "click": step.get("click", False)})
    return out


def focus_steps(con, scene: dict) -> list[dict]:
    """The zoom moments of a checked clip scene; "recorded" reads what `soonfeed record` saved beside the clip."""
    focus = scene.get("focus") or []
    if focus != "recorded":
        return focus
    path = library.file_of(con, scene["asset_id"]).with_suffix(".focus.json")
    try:
        got = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as e:
        raise Invalid(f"clip #{scene['asset_id']} has no recorded steps; give the zoom moments as a list") from e
    return _steps(got, "the recorded steps", recorded=True)


def auto_caption(say: str) -> str:
    """Words that are only spoken are also shown, so it works on mute."""
    return say if len(say) <= 140 else say[:139].rsplit(" ", 1)[0] + "…"


def words(scene: dict) -> int:
    return sum(len(scene.get(k, "").split()) for k in ("text", "sub", "caption"))


def seconds_for(kind: str, n: int, clip: float = 0) -> float:
    """Long enough to read on mute: about three words a second, and a moment to look."""
    least = {"title": 2.2, "text": 2.5, "image": 3.0, "clip": 2.0, "captioned_clip": 2.0, "before_after": 4.0, "end": 2.5}[kind]
    if kind in ("clip", "captioned_clip") and clip:
        least = min(clip, 15.0)
    return round(max(least, 0.9 + 0.32 * n), 2)


def _asset(con, value: object, want: str) -> dict:
    if not isinstance(value, int) or isinstance(value, bool):
        raise Invalid(f"a scene needs the number of a library {want}")
    try:
        a = library.get(con, value)
        a["path"] = library.file_of(con, value)
    except KeyError as e:
        raise Invalid(f"no file #{value} in the library") from e
    if a["kind"] != want:
        raise Invalid(f"#{value} is not a {'picture' if want == 'image' else want}")
    return a


def validate(con, spec: object) -> dict:
    if not isinstance(spec, dict):
        raise Invalid("a video is described by a JSON object")
    unknown = set(spec) - {"format", "fps", "theme", "scenes", "music_asset", "music", "voice", "sounds"}
    if unknown:
        raise Invalid(f"a video has no {', '.join(sorted(map(str, unknown)))}")
    formats = spec.get("format") or ["16x9"]
    formats = [formats] if isinstance(formats, str) else formats
    if not isinstance(formats, list) or any(f not in FORMATS for f in formats):
        raise Invalid(f"format is any of: {', '.join(FORMATS)}")
    if spec.get("fps", FPS) != FPS:
        raise Invalid("videos are 30 frames a second")
    theme = spec.get("theme") or "light"
    if theme not in THEMES:
        raise Invalid(f"theme is one of: {', '.join(THEMES)}")
    given = spec.get("scenes")
    if not isinstance(given, list) or not 1 <= len(given) <= MAX_SCENES:
        raise Invalid(f"a video has 1 to {MAX_SCENES} scenes")
    scenes = []
    for n, s in enumerate(given, 1):
        if not isinstance(s, dict) or s.get("kind") not in KINDS:
            raise Invalid(f"scene {n}: kind is one of {', '.join(KINDS)}")
        kind = s["kind"]
        need, may = KINDS[kind]
        unknown = set(s) - set(need) - set(may) - set(ALWAYS)
        if unknown:
            raise Invalid(f"scene {n}: a {kind} scene has no {', '.join(sorted(map(str, unknown)))}")
        out: dict = {"kind": kind}
        for key, limit in LIMITS.items():
            v = s.get(key)
            if v is None:
                v = ""
            if not isinstance(v, str):
                raise Invalid(f"scene {n}: {key} must be text")
            v = " ".join(v.split())
            if len(v) > limit:
                raise Invalid(f"scene {n}: {key} is {len(v)} characters; {limit} fit")
            if v:
                out[key] = v
        for key in need:
            if key in LIMITS and key not in out:
                raise Invalid(f"scene {n}: add the {key}")
        clip = 0.0
        if "asset_id" in need:
            a = _asset(con, s.get("asset_id"), "video" if "clip" in kind else "image")
            out["asset_id"] = a["id"]
            clip = a.get("duration_s") or 0.0
        start, speed = s.get("from", 0), s.get("speed", 1)
        if "from" in s:
            if not _number(start) or start < 0 or (clip and start >= clip):
                raise Invalid(f"scene {n}: from is a second inside the clip")
            out["from"] = float(start)
        if "speed" in s:
            if not _number(speed) or not 0.5 <= speed <= 4:
                raise Invalid(f"scene {n}: speed is between 0.5 and 4")
            out["speed"] = float(speed)
        if clip:
            clip = max(0.5, (clip - start) / speed)
        if s.get("focus") not in (None, []):
            out["focus"] = "recorded" if s["focus"] == "recorded" else _steps(s["focus"], f"scene {n}: focus")
            focus_steps(con, out)  # a recording that can't be read is said now
        if "after_asset_id" in need:
            out["after_asset_id"] = _asset(con, s.get("after_asset_id"), "image")["id"]
        if "zoom" in may:
            if not isinstance(s.get("zoom", True), bool):
                raise Invalid(f"scene {n}: zoom is true or false")
            out["zoom"] = s.get("zoom", True)
        if out.get("say") and out["say"] not in (out.get("text"), out.get("caption")) and "caption" not in out:
            out["caption"] = auto_caption(out["say"])
        need_s = round(0.5 + 0.2 * words(out), 2)
        secs = s.get("seconds")
        if secs is None:
            secs = seconds_for(kind, words(out), clip)
            if "focus" in out and clip:  # a recording with steps plays to its end
                secs = round(max(secs, min(clip, 60.0)), 2)
        elif not isinstance(secs, (int, float)) or isinstance(secs, bool) or not 0.5 <= secs <= 60:
            raise Invalid(f"scene {n}: seconds is between 0.5 and 60")
        elif secs < need_s:
            raise Invalid(f"scene {n}: {secs} s is too short to read {words(out)} words; give it {need_s} s or cut words")
        out["seconds"] = round(float(secs), 2)
        scenes.append(out)
    total = sum(s["seconds"] for s in scenes)
    if total > MAX_SECONDS:
        raise Invalid(f"{round(total)} s is too long; keep it under {MAX_SECONDS} s")
    result: dict = {"format": list(dict.fromkeys(formats)), "fps": FPS, "theme": theme, "scenes": scenes}
    if spec.get("music_asset") is not None and spec.get("music"):
        raise Invalid("choose one music: a library video's sound, or a file")
    if not isinstance(spec.get("sounds", False), bool):
        raise Invalid("sounds is true or false")
    if spec.get("sounds"):
        result["sounds"] = True
    if spec.get("music_asset") is not None:
        result["music_asset"] = _asset(con, spec["music_asset"], "video")["id"]
    if spec.get("music") == "soft":  # made in code, not a file
        result["music"] = "soft"
    elif spec.get("music"):
        audio_file(con.ws, spec["music"])
        result["music"] = spec["music"]
    voice = spec.get("voice")
    if voice:
        if not isinstance(voice, dict) or len(voice) != 1 or set(voice) - {"say", "file"}:
            raise Invalid('voice is {"say": "default" or a voice name} or {"file": "name in files/audio"}')
        if "say" in voice and not (isinstance(voice["say"], str) and re.fullmatch(r"[\w ()-]{1,60}", voice["say"])):
            raise Invalid("that is not a voice name")
        if "file" in voice:
            audio_file(con.ws, voice["file"])
        result["voice"] = voice
    return result


