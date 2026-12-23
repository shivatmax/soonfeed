"""Draw a checked video description frame by frame, put sound under it, check the file, and keep it in the library."""

from __future__ import annotations

import base64
import json
import shutil
import subprocess
import tempfile
from pathlib import Path

from .. import library
from ..posts import Invalid
from . import camera, captions, check, sounds
from .cards import save
from .chrome import Browser
from .page import SIZES, TEMPLATES, VIDEO_SAFE, brand, document, e, picture_uri
from .spec import FPS, audio_file, auto_caption, focus_steps, validate

LUFS = -14
SAFE_INPUT = ["-protocol_whitelist", "file,pipe"]  # a sound or clip can never make ffmpeg fetch from the network
NO_FFMPEG = "ffmpeg was not found on this computer. Install it (on a Mac: brew install ffmpeg), then try again."


class RenderError(RuntimeError):
    pass


def run(args: list[str], timeout: int = 900) -> subprocess.CompletedProcess:
    p = subprocess.run(args, capture_output=True, text=True, errors="replace", timeout=timeout, check=False)
    if p.returncode:
        raise RenderError(f"{Path(args[0]).name} could not finish: {p.stderr.strip()[-300:]}")
    return p


def media_info(path: Path) -> dict:
    p = run(["ffprobe", "-v", "error", *SAFE_INPUT, "-show_entries", "stream=codec_type,codec_name,width,height,pix_fmt:format=duration", "-of", "json", str(path)])
    d = json.loads(p.stdout)
    streams = {s["codec_type"]: s for s in d.get("streams", [])}
    return {"duration": float(d.get("format", {}).get("duration") or 0), "video": streams.get("video"), "audio": streams.get("audio")}


# ---------------------------------------------------------------- the page

def _words(text: str, start: float, step: float = 0.07) -> str:
    return " ".join(f'<span class="w a" data-d="{start + min(i, 14) * step:.2f}">{e(w)}</span>' for i, w in enumerate(text.split()))


def _clip_placeholder(a: dict) -> str:
    """An empty picture of the clip's shape, so the layout is right before the first frame arrives."""
    svg = f'<svg xmlns="http://www.w3.org/2000/svg" width="{a.get("width") or 1600}" height="{a.get("height") or 900}"/>'
    return "data:image/svg+xml;base64," + base64.b64encode(svg.encode()).decode()


def _follow_html(groups: list) -> str:
    """Every group sits in the same place, so the space is that of the longest one and nothing jumps."""
    lines = "".join('<span class="grp">' + " ".join(f'<span class="cw" data-t="{t}">{e(w)}</span>' for w, t in g) + "</span>" for g in groups)
    return f'<div class="cap follow a" data-text data-d="0.1" data-y="24">{lines}</div>'


def scene_html(scene: dict, settings: dict, uris: dict[int, str], theme: str, follow: list | None = None) -> str:
    kind = scene["kind"]
    t0 = 0.05
    heading = lambda tag: f'<{tag} data-text>{_words(scene["text"], t0 + (0.1 if tag == "h1" else 0))}</{tag}>' if scene.get("text") else ""
    sub = f'<p class="sub a" data-text data-d="{t0 + 0.55}">{e(scene["sub"])}</p>' if scene.get("sub") else ""
    cap = f'<p class="cap a" data-text data-d="{t0 + 0.3}" data-y="24">{e(scene["caption"])}</p>' if scene.get("caption") else ""

    def shot(uri: str, extra: str = "") -> str:
        return f'<div class="shot a" data-d="{t0 + 0.1}" data-y="60" data-len="0.8"><div class="frame"><img {extra} src="{uri}" alt=""></div></div>'

    if follow:
        cap = _follow_html(follow)
    cls, page = "", ""
    if kind == "title":
        main = f'<div class="rule a" data-d="{t0}" data-len="0.9"></div>{heading("h1")}{sub}'
    elif kind == "text":
        main = f'{heading("h2")}{sub}'
    elif kind == "end":
        cls, page = "center end", " t-color" if theme != "color" else " t-dark"
        main = f'{heading("h1")}{sub}<div class="a" data-d="0.5">{brand(settings)}</div>'
    elif kind == "before_after":
        later = max(0.9, scene["seconds"] * 0.34)
        cols = "".join(f'<div class="col a" data-d="{delay:.2f}" data-y="50"><span class="tag {c}" data-text>{label}</span>{shot(uris[scene[k]])}</div>'
                       for k, c, label, delay in (("asset_id", "", "Before", t0), ("after_asset_id", "after", "After", later)))
        cls, main = "pics center", f'{heading("h2")}<div class="shots">{cols}</div>'
    else:
        inner = shot(uris[scene["asset_id"]], "data-clip" if "clip" in kind else "")
        cls, main = "pics center", f'{heading("h2")}<div class="shots">{inner}</div>'
    foot = "" if kind == "end" else f'<div class="foot">{brand(settings)}</div>'
    return f'<section class="page{page}"><div class="inner"><div class="main {cls}">{main}</div>{cap}{foot}</div></section>'


def html_for(con, spec: dict, fmt: str, follow: dict[int, list] | None = None) -> str:
    uris: dict[int, str] = {}
    for s in spec["scenes"]:
        for key in ("asset_id", "after_asset_id"):
            if key in s:
                a = library.get(con, s[key])
                uris[s[key]] = _clip_placeholder(a) if a["kind"] == "video" else picture_uri(library.file_of(con, s[key]))
    body = "".join(scene_html(s, con.ws.settings, uris, spec["theme"], (follow or {}).get(i)) for i, s in enumerate(spec["scenes"]))
    page = document(body, size=fmt, color=con.ws.settings["color"], theme=spec["theme"], safe=VIDEO_SAFE[fmt],
                    extra_js=(TEMPLATES / "video.js").read_text(encoding="utf-8"))
    return page.replace(f'class="t-{spec["theme"]} s-{fmt}"', f'class="t-{spec["theme"]} s-{fmt} video"', 1)


def timeline(scenes: list[dict]) -> list[dict]:
    out, at = [], 0.0
    for s in scenes:
        frames = max(1, round(s["seconds"] * FPS))
        out.append({"start": at / FPS, "end": (at + frames) / FPS, "first": int(at), "frames": frames, "zoom": bool(s.get("zoom"))})
        at += frames
    return out


# ---------------------------------------------------------------- sound

def speak(text: str, voice: str, dest: Path) -> None:
    say = shutil.which("say")
    if not say:
        raise Invalid("A spoken voice needs a Mac. Add a sound file of your own instead.")
    note = dest.with_suffix(".txt")
    note.write_text(text, encoding="utf-8")  # through a file, so words are never read as options
    run([say, "-o", str(dest), *(["-v", voice] if voice != "default" else []), "-f", str(note)], 120)


def mix_args(tracks: list[dict], seconds: float, out: Path) -> list[str]:
    """One sound track from [{path, at, from?, speed?, length?, role: voice|clip|music|bed|effect}]; music dips under voices and fades out."""
    args, chains, talk, music, effects = ["ffmpeg", "-y", "-v", "error"], [], [], [], []
    for i, t in enumerate(tracks):
        looped = t["role"] in ("music", "bed")
        args += [*SAFE_INPUT, *(["-stream_loop", "-1"] if looped else []), "-i", str(t["path"])]
        steps = ["aresample=48000", "aformat=channel_layouts=stereo"]
        if t.get("from"):
            steps += [f"atrim=start={t['from']:.3f}", "asetpts=PTS-STARTPTS"]
        if t.get("speed", 1) != 1:
            steps.append(f"atempo={t['speed']}")
        if t.get("length"):
            steps.append(f"atrim=0:{t['length']:.3f}")
        if looped:
            steps += [f"atrim=0:{seconds:.3f}", f"afade=t=out:st={max(0, seconds - 1.5):.3f}:d=1.5"]
        if t["at"]:
            steps.append(f"adelay={round(t['at'] * 1000)}:all=1")
        chains.append(f"[{i}:a]{','.join(steps)}[a{i}]")
        (music if looped else effects if t["role"] == "effect" else talk).append(f"[a{i}]")
    if talk:
        chains.append(f"{''.join(talk)}amix=inputs={len(talk)}:normalize=0,apad,atrim=0:{seconds:.3f}[talk]")
    if talk and music:
        level = 0.6 if any(t["role"] == "bed" for t in tracks) else 0.35  # a made bed is already low
        chains += ["[talk]asplit=2[voice][key]", f"{music[0]}volume={level}[bed]",
                   "[bed][key]sidechaincompress=threshold=0.03:ratio=8:attack=40:release=350[low]", "[voice][low]amix=inputs=2:normalize=0[mixed]"]
    mixed = "[mixed]" if talk and music else "[talk]" if talk else music[0] if music else ""
    if effects:
        under = [mixed] if mixed else []
        chains.append(f"{''.join(under + effects)}amix=inputs={len(under) + len(effects)}:normalize=0:duration=longest[all]")
        mixed = "[all]"
    chains.append(f"{mixed}apad,atrim=0:{seconds:.3f}[out]")
    return [*args, "-filter_complex", ";".join(chains), "-map", "[out]", "-ar", "48000", "-ac", "2", str(out)]


def loudness(raw: Path, out: Path, seconds: float) -> None:
    """Two passes to the level LinkedIn, X and phones expect, without pumping."""
    target = f"loudnorm=I={LUFS}:TP=-1.5:LRA=11"
    p = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", *SAFE_INPUT, "-i", str(raw), "-af", target + ":print_format=json", "-f", "null", "-"],
                       capture_output=True, text=True, errors="replace", timeout=600, check=False)
    try:
        m = json.loads(p.stderr[p.stderr.rindex("{"):p.stderr.rindex("}") + 1])
        if float(m["input_i"]) < -70:  # silence: leave it as it is
            raise ValueError
        second = (f"{target}:measured_I={m['input_i']}:measured_TP={m['input_tp']}:measured_LRA={m['input_lra']}:"
                  f"measured_thresh={m['input_thresh']}:offset={m['target_offset']}:linear=true")
    except (ValueError, KeyError):
        second = "anull"
    run(["ffmpeg", "-y", "-v", "error", *SAFE_INPUT, "-i", str(raw), "-af", f"{second},aresample=48000,apad,atrim=0:{seconds:.3f}", str(out)])


def sound(con, spec: dict, times: list[dict], voices: dict[int, Path], tmp: Path, cameras: dict[int, dict] | None = None) -> Path | None:
    seconds = times[-1]["end"]
    tracks = [{"path": p, "at": times[i]["start"] + 0.15, "role": "voice"} for i, p in voices.items()]
    if "file" in spec.get("voice", {}):
        tracks.append({"path": audio_file(con.ws, spec["voice"]["file"]), "at": 0, "role": "voice"})
    for i, s in enumerate(spec["scenes"]):
        if "clip" in s["kind"]:
            path = library.file_of(con, s["asset_id"])
            if media_info(path)["audio"]:
                tracks.append({"path": path, "at": times[i]["start"], "from": s.get("from", 0), "speed": s.get("speed", 1),
                               "length": times[i]["end"] - times[i]["start"], "role": "clip"})
    if spec.get("music") == "soft":
        tracks.append({"path": sounds.bed(tmp / "bed.wav"), "at": 0, "role": "bed"})
    elif "music" in spec:
        tracks.append({"path": audio_file(con.ws, spec["music"]), "at": 0, "role": "music"})
    if "music_asset" in spec:
        path = library.file_of(con, spec["music_asset"])
        if not media_info(path)["audio"]:
            raise Invalid("the video chosen for music has no sound")
        tracks.append({"path": path, "at": 0, "role": "music"})
    if spec.get("sounds"):
        clicks = [times[i]["start"] + at for i, c in (cameras or {}).items() for at, _, _ in c["clicks"]]
        track = sounds.effects(tmp / "effects.wav", seconds, clicks, [t["start"] - 0.15 for t in times[1:]])
        tracks.append({"path": track, "at": 0, "role": "effect"})
    if not tracks:
        return None
    raw, out = tmp / "mix.wav", tmp / "sound.wav"
    run(mix_args(tracks, seconds, raw))
    if not any(t["role"] in ("voice", "clip", "music") for t in tracks):
        return raw  # only the quiet made sounds: raising them to speech level would make them loud
    loudness(raw, out, seconds)
    return out


# ---------------------------------------------------------------- frames

def encode_args(seconds: float, audio: Path | None, out: Path) -> list[str]:
    """JPEG frames on stdin to H.264 that every site and phone plays."""
    source = [*SAFE_INPUT, "-i", str(audio)] if audio else ["-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo"]
    return ["ffmpeg", "-y", "-v", "error", "-f", "image2pipe", "-framerate", str(FPS), "-c:v", "mjpeg", "-i", "pipe:0", *source,
            "-map", "0:v", "-map", "1:a", "-vf", "scale=in_range=pc:out_range=tv:out_color_matrix=bt709,format=yuv420p",
            "-c:v", "libx264", "-preset", "medium", "-crf", "19", "-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709",
            "-color_trc", "bt709", "-c:a", "aac", "-b:a", "160k", "-t", f"{seconds:.3f}", "-movflags", "+faststart", str(out)]


def clip_frames(path: Path, frames: int, dest: Path, start: float = 0, speed: float = 1, width: int = 1600) -> list[Path]:
    dest.mkdir()
    pace = f"setpts=PTS/{speed}," if speed != 1 else ""
    run(["ffmpeg", "-y", "-v", "error", *SAFE_INPUT, *(["-ss", f"{start:.3f}"] if start else []), "-i", str(path),
         "-vf", f"{pace}fps={FPS},scale='min({width},iw)':-2", "-frames:v", str(frames), "-q:v", "3", str(dest / "%05d.jpg")])
    found = sorted(dest.glob("*.jpg"))
    if not found:
        raise Invalid("that clip has no pictures in it")
    return found


def check_frames(browser: Browser) -> None:
    bad = browser.eval("window.tooLong")
    if bad:
        raise Invalid(f"Too much text in scene {', '.join(map(str, bad))}. Shorten it.")


def draw(browser: Browser, con, spec: dict, times: list[dict], fmt: str, audio: Path | None, out: Path, clips: dict, cameras: dict,
         follow: dict, tell, stopped) -> tuple[bytes, dict, list[str]]:
    """Encode one format; give back its cover picture, where each clip sits, and notes on its words."""
    w, h = SIZES[fmt][:2]
    browser.open(html_for(con, spec, fmt, follow), w, h)
    check_frames(browser)
    browser.eval(f"window.setup({json.dumps(times)})")
    notes, unreadable = check.words(browser.eval(check.LOOK))
    if unreadable:
        raise RenderError(unreadable)
    total = times[-1]["first"] + times[-1]["frames"]

    def seek(n: int, scene: int) -> str:
        clip, cam = "", None
        if scene in clips:
            files = clips[scene]
            local = min(n - times[scene]["first"], times[scene]["frames"] - 1)
            clip = "data:image/jpeg;base64," + base64.b64encode(files[min(local, len(files) - 1)].read_bytes()).decode()
            if scene in cameras:
                cam = camera.frame(cameras[scene], local / FPS)
        return browser.eval(f"window.seek({n / FPS}, {json.dumps(clip)}, {json.dumps(cam)})")

    boxes = {}
    for i in clips:
        seek(times[i]["first"] + times[i]["frames"] // 2, i)
        x, y, bw, bh = browser.eval(f"window.clipBox({i})")
        boxes[i] = (x, y, bw, bh)
        closest = max((m["to"][0] for m in cameras.get(i, {}).get("moves", [])), default=1)
        if bw * closest < 0.5 * (library.get(con, spec["scenes"][i]["asset_id"])["width"] or 0):
            notes.append(f"Scene {i + 1}: the clip is shown small, so its words may be hard to read on a phone. Zoom to the action.")
    cover_n = round(min(1.8, times[0]["end"] - 0.25) * FPS)
    seek(cover_n, 0)
    cover = browser.shot()
    log = out.with_suffix(".log")
    with log.open("wb") as err:
        enc = subprocess.Popen(encode_args(total / FPS, audio, out), stdin=subprocess.PIPE, stderr=err)
        try:
            last_sig, frame, scene = None, b"", 0
            for n in range(total):
                stopped()
                if n % 30 == 0:
                    tell(f"{fmt.replace('x', ':')}: second {n // FPS} of {round(total / FPS)}")
                while n >= times[scene]["first"] + times[scene]["frames"]:
                    scene += 1
                sig = seek(n, scene)
                if sig != last_sig:  # a still moment is drawn once
                    frame, last_sig = browser.shot("jpeg"), sig
                enc.stdin.write(frame)
            enc.stdin.close()
            if enc.wait(timeout=600):
                raise RenderError(f"ffmpeg could not finish: {log.read_text(errors='replace')[-300:]}")
        except BrokenPipeError as err_:
            raise RenderError(f"ffmpeg stopped early: {log.read_text(errors='replace')[-300:]}") from err_
        finally:
            if enc.poll() is None:
                enc.kill()
                enc.wait()
    return cover, boxes, notes


# ---------------------------------------------------------------- the check

def check_file(path: Path, fmt: str, times: list[dict], boxes: dict | None = None) -> list[str]:
    """Stop on what ruins the finished file; give back notes on the rest."""
    info = media_info(path)
    seconds, (w, h) = times[-1]["end"], SIZES[fmt][:2]
    v = info["video"] or {}
    if (v.get("width"), v.get("height")) != (w, h) or v.get("codec_name") != "h264" or v.get("pix_fmt") != "yuv420p":
        raise RenderError("the finished video has the wrong size or format")
    if abs(info["duration"] - seconds) > 0.3 or not info["audio"]:
        raise RenderError(f"the finished video is {info['duration']:.1f} s; it should be {seconds:.1f} s with a sound track")
    notes, stop = check.watch(path, fmt, times, boxes or {}, FPS)
    if stop:
        raise RenderError(stop)
    return notes


def _spoken(scene: dict) -> str:
    return scene.get("say") or " ".join(scene[k] for k in ("text", "sub", "caption") if k in scene)


def following(scene: dict, voice: Path) -> list | None:
    """Caption groups timed to the voice, or None when the caption stays as it is."""
    if "caption" not in scene or ("say" in scene and scene["caption"] != auto_caption(scene["say"])):
        return None  # no caption, or the person's own words beside what is said
    length = media_info(voice)["duration"]
    shown = len((scene.get("say") or scene["caption"]).split())
    return captions.follow(_spoken(scene), shown, length, captions.silences(voice, length), 0.15)


def render(con, given: object, tell=lambda text: None) -> dict:
    spec = validate(con, given)
    if not shutil.which("ffmpeg") or not shutil.which("ffprobe"):
        raise Invalid(NO_FFMPEG)
    stopped = getattr(tell, "check", lambda: None)
    scenes = spec["scenes"]
    with tempfile.TemporaryDirectory(prefix="soonfeed-video-") as tmp_:
        tmp = Path(tmp_)
        voices: dict[int, Path] = {}
        if "say" in spec.get("voice", {}):
            tell("Recording the voice")
            for i, s in enumerate(scenes):
                text = _spoken(s)
                if text:
                    voices[i] = tmp / f"voice-{i}.aiff"
                    speak(text, spec["voice"]["say"], voices[i])
                    s["seconds"] = max(s["seconds"], round(media_info(voices[i])["duration"] + 0.45, 2))
        if "file" in spec.get("voice", {}):
            longer = media_info(audio_file(con.ws, spec["voice"]["file"]))["duration"] + 0.5 - sum(s["seconds"] for s in scenes)
            if longer > 0:
                scenes[-1]["seconds"] = round(scenes[-1]["seconds"] + longer, 2)
        follow = {i: got for i, path in voices.items() if (got := following(scenes[i], path))}
        times = timeline(scenes)
        clips, cameras, notes = {}, {}, []
        for i, s in enumerate(scenes):
            if "clip" not in s["kind"]:
                continue
            steps = focus_steps(con, s)
            start, speed, length = s.get("from", 0), s.get("speed", 1), times[i]["frames"] / FPS
            if steps:
                cameras[i] = camera.plan(steps, length, start, speed)
                missed = len(steps) - len(camera.shown(steps, length, start, speed))
                if missed:
                    notes.append(f"Scene {i + 1}: {missed} zoom moment{'s fall' if missed > 1 else ' falls'} outside the part of the clip shown.")
            clips[i] = clip_frames(library.file_of(con, s["asset_id"]), times[i]["frames"], tmp / f"clip-{i}", start, speed,
                                   3200 if steps else 1600)  # zooming in needs the sharper picture
        tell("Preparing the sound")
        audio = sound(con, spec, times, voices, tmp, cameras)
        made: list[tuple[str, Path, bytes, bytes]] = []
        with Browser() as browser:
            for fmt in spec["format"]:  # find text that will not fit before any long work
                browser.open(html_for(con, spec, fmt, follow), *SIZES[fmt][:2])
                check_frames(browser)
            for fmt in spec["format"]:
                out = tmp / f"video-{fmt}.mp4"
                cover, boxes, seen = draw(browser, con, spec, times, fmt, audio, out, clips, cameras, follow, tell, stopped)
                tell(f"Checking the {fmt.replace('x', ':')} file")
                notes += seen + check_file(out, fmt, times, boxes)
                made.append((fmt, out, cover, check.sheet(out, fmt, times, tmp)))
        stopped()
        tell("Saving to the library")
        return keep(con, spec, times, made) | {"notes": list(dict.fromkeys(notes))}


def keep(con, spec: dict, times: list[dict], made: list[tuple[str, Path, bytes, bytes]]) -> dict:
    """Every video with its cover and contact sheet, or none of them."""
    used = [s[k] for s in spec["scenes"] for k in ("asset_id", "after_asset_id") if k in s] + [spec[k] for k in ("music_asset",) if k in spec]
    ai = any(library.get(con, i)["ai_made"] for i in used)
    title = next((s["text"] for s in spec["scenes"] if s.get("text")), "Video")[:60]
    alt = " ".join(s[k] for s in spec["scenes"] for k in ("text", "sub", "caption") if k in s)[:1000]
    files = []
    for fmt, path, cover, _ in made:
        files.append((f"video-{title[:30]}-{fmt}.mp4", path.read_bytes(), f"{title} ({fmt.replace('x', ':')} video, {round(times[-1]['end'])} s)", alt))
        files.append((f"cover-{title[:30]}-{fmt}.png", cover, f"{title} ({fmt.replace('x', ':')} cover)", alt))
    ids = save(con, files, tags=["video"], ai_made=ai, source="soonfeed video")
    videos = []
    for i, (fmt, _, _, sheet) in enumerate(made):
        beside = library.file_of(con, ids[2 * i]).with_suffix(".sheet.png")  # to look the scenes over, so not in the library
        beside.write_bytes(sheet)
        videos.append({"format": fmt, "asset_id": ids[2 * i], "cover_id": ids[2 * i + 1], "sheet": beside.name})
    return {"assets": ids[::2], "covers": ids[1::2], "sheets": [v["sheet"] for v in videos], "videos": videos,
            "seconds": round(times[-1]["end"], 2)}
