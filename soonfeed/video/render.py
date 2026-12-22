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
from .cards import save
from .chrome import Browser
from .page import SIZES, TEMPLATES, VIDEO_SAFE, brand, document, e, picture_uri
from .spec import FPS, audio_file, validate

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


def scene_html(scene: dict, settings: dict, uris: dict[int, str], theme: str, first: bool) -> str:
    kind = scene["kind"]
    t0 = -0.25 if first else 0.05  # the first frame already has something on it, and it is moving
    heading = lambda tag: f'<{tag} data-text>{_words(scene["text"], t0 + (0.1 if tag == "h1" else 0))}</{tag}>' if scene.get("text") else ""
    sub = f'<p class="sub a" data-text data-d="{t0 + 0.55}">{e(scene["sub"])}</p>' if scene.get("sub") else ""
    cap = f'<p class="cap a" data-text data-d="{t0 + 0.3}" data-y="24">{e(scene["caption"])}</p>' if scene.get("caption") else ""

    def shot(uri: str, extra: str = "") -> str:
        return f'<div class="shot a" data-d="{t0 + 0.1}" data-y="60" data-len="0.8"><div class="frame"><img {extra} src="{uri}" alt=""></div></div>'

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


def html_for(con, spec: dict, fmt: str) -> str:
    uris: dict[int, str] = {}
    for s in spec["scenes"]:
        for key in ("asset_id", "after_asset_id"):
            if key in s:
                a = library.get(con, s[key])
                uris[s[key]] = _clip_placeholder(a) if a["kind"] == "video" else picture_uri(library.file_of(con, s[key]))
    body = "".join(scene_html(s, con.ws.settings, uris, spec["theme"], i == 0) for i, s in enumerate(spec["scenes"]))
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
    """One sound track from [{path, at, length?, role: voice|clip|music}]; music dips under voices and fades out."""
    args, chains, talk, music = ["ffmpeg", "-y", "-v", "error"], [], [], []
    for i, t in enumerate(tracks):
        args += [*SAFE_INPUT, *(["-stream_loop", "-1"] if t["role"] == "music" else []), "-i", str(t["path"])]
        steps = ["aresample=48000", "aformat=channel_layouts=stereo"]
        if t.get("length"):
            steps.append(f"atrim=0:{t['length']:.3f}")
        if t["role"] == "music":
            steps += [f"atrim=0:{seconds:.3f}", f"afade=t=out:st={max(0, seconds - 1.5):.3f}:d=1.5"]
        if t["at"]:
            steps.append(f"adelay={round(t['at'] * 1000)}:all=1")
        chains.append(f"[{i}:a]{','.join(steps)}[a{i}]")
        (music if t["role"] == "music" else talk).append(f"[a{i}]")
    if talk:
        chains.append(f"{''.join(talk)}amix=inputs={len(talk)}:normalize=0,apad,atrim=0:{seconds:.3f}[talk]")
    if talk and music:
        chains += ["[talk]asplit=2[voice][key]", f"{music[0]}volume=0.35[bed]",
                   "[bed][key]sidechaincompress=threshold=0.03:ratio=8:attack=40:release=350[low]", "[voice][low]amix=inputs=2:normalize=0[mixed]"]
    mixed = "[mixed]" if talk and music else "[talk]" if talk else music[0]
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


def sound(con, spec: dict, times: list[dict], voices: dict[int, Path], tmp: Path) -> Path | None:
    seconds = times[-1]["end"]
    tracks = [{"path": p, "at": times[i]["start"] + 0.15, "role": "voice"} for i, p in voices.items()]
    if "file" in spec.get("voice", {}):
        tracks.append({"path": audio_file(con.ws, spec["voice"]["file"]), "at": 0, "role": "voice"})
    for i, s in enumerate(spec["scenes"]):
        if "clip" in s["kind"]:
            path = library.file_of(con, s["asset_id"])
            if media_info(path)["audio"]:
                tracks.append({"path": path, "at": times[i]["start"], "length": times[i]["end"] - times[i]["start"], "role": "clip"})
    if "music" in spec:
        tracks.append({"path": audio_file(con.ws, spec["music"]), "at": 0, "role": "music"})
    if "music_asset" in spec:
        path = library.file_of(con, spec["music_asset"])
        if not media_info(path)["audio"]:
            raise Invalid("the video chosen for music has no sound")
        tracks.append({"path": path, "at": 0, "role": "music"})
    if not tracks:
        return None
    raw, out = tmp / "mix.wav", tmp / "sound.wav"
    run(mix_args(tracks, seconds, raw))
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


def clip_frames(path: Path, frames: int, dest: Path) -> list[Path]:
    dest.mkdir()
    run(["ffmpeg", "-y", "-v", "error", *SAFE_INPUT, "-i", str(path), "-vf", f"fps={FPS},scale='min(1600,iw)':-2", "-frames:v", str(frames),
         "-q:v", "3", str(dest / "%05d.jpg")])
    found = sorted(dest.glob("*.jpg"))
    if not found:
        raise Invalid("that clip has no pictures in it")
    return found


def check_frames(browser: Browser) -> None:
    bad = browser.eval("window.tooLong")
    if bad:
        raise Invalid(f"Too much text in scene {', '.join(map(str, bad))}. Shorten it.")


def draw(browser: Browser, con, spec: dict, times: list[dict], fmt: str, audio: Path | None, out: Path, clips: dict, tell, check) -> bytes:
    """Encode one format and give back its cover picture."""
    w, h = SIZES[fmt][:2]
    browser.open(html_for(con, spec, fmt), w, h)
    check_frames(browser)
    browser.eval(f"window.setup({json.dumps(times)})")
    total = times[-1]["first"] + times[-1]["frames"]
    cover_at = min(1.8, times[0]["end"] - 0.25)
    browser.eval(f"window.seek({cover_at})")
    cover = browser.shot()
    log = out.with_suffix(".log")
    with log.open("wb") as err:
        enc = subprocess.Popen(encode_args(total / FPS, audio, out), stdin=subprocess.PIPE, stderr=err)
        try:
            last_sig, frame, scene = None, b"", 0
            for n in range(total):
                check()
                if n % 30 == 0:
                    tell(f"{fmt.replace('x', ':')}: second {n // FPS} of {round(total / FPS)}")
                while n >= times[scene]["first"] + times[scene]["frames"]:
                    scene += 1
                clip = ""
                if scene in clips:
                    files = clips[scene]
                    data = files[min(n - times[scene]["first"], len(files) - 1)].read_bytes()
                    clip = "data:image/jpeg;base64," + base64.b64encode(data).decode()
                sig = browser.eval(f"window.seek({n / FPS}, {json.dumps(clip)})")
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
    return cover


# ---------------------------------------------------------------- the check

def check_file(path: Path, fmt: str, times: list[dict], tmp: Path) -> None:
    """Look at the finished file itself, not at what we meant to make."""
    from PIL import Image, ImageChops, ImageStat
    info = media_info(path)
    seconds, (w, h) = times[-1]["end"], SIZES[fmt][:2]
    v = info["video"] or {}
    if (v.get("width"), v.get("height")) != (w, h) or v.get("codec_name") != "h264" or v.get("pix_fmt") != "yuv420p":
        raise RenderError("the finished video has the wrong size or format")
    if abs(info["duration"] - seconds) > 0.3 or not info["audio"]:
        raise RenderError(f"the finished video is {info['duration']:.1f} s; it should be {seconds:.1f} s with a sound track")

    def frame(at: float) -> Image.Image:
        dest = tmp / f"check-{fmt}-{round(at * 1000)}.png"
        run(["ffmpeg", "-y", "-v", "error", "-ss", f"{at:.3f}", "-i", str(path), "-frames:v", "1", "-vf", "scale=320:-2", str(dest)])
        with Image.open(dest) as im:
            return im.convert("L")

    for n, t in enumerate(times, 1):
        if ImageStat.Stat(frame(min(t["start"] + (t["end"] - t["start"]) * 0.7, seconds - 0.1))).stddev[0] < 3:
            raise RenderError(f"scene {n} came out blank")
    if ImageStat.Stat(ImageChops.difference(frame(0), frame(min(1.0, seconds - 0.1)))).mean[0] < 0.15:
        raise RenderError("nothing moves in the first second")


def render(con, given: object, tell=lambda text: None) -> dict:
    spec = validate(con, given)
    if not shutil.which("ffmpeg") or not shutil.which("ffprobe"):
        raise Invalid(NO_FFMPEG)
    check = getattr(tell, "check", lambda: None)
    scenes = spec["scenes"]
    with tempfile.TemporaryDirectory(prefix="soonfeed-video-") as tmp_:
        tmp = Path(tmp_)
        voices: dict[int, Path] = {}
        if "say" in spec.get("voice", {}):
            tell("Recording the voice")
            for i, s in enumerate(scenes):
                text = s.get("say") or " ".join(s[k] for k in ("text", "sub", "caption") if k in s)
                if text:
                    voices[i] = tmp / f"voice-{i}.aiff"
                    speak(text, spec["voice"]["say"], voices[i])
                    s["seconds"] = max(s["seconds"], round(media_info(voices[i])["duration"] + 0.45, 2))
        if "file" in spec.get("voice", {}):
            longer = media_info(audio_file(con.ws, spec["voice"]["file"]))["duration"] + 0.5 - sum(s["seconds"] for s in scenes)
            if longer > 0:
                scenes[-1]["seconds"] = round(scenes[-1]["seconds"] + longer, 2)
        times = timeline(scenes)
        clips = {i: clip_frames(library.file_of(con, s["asset_id"]), times[i]["frames"], tmp / f"clip-{i}")
                 for i, s in enumerate(scenes) if "clip" in s["kind"]}
        tell("Preparing the sound")
        audio = sound(con, spec, times, voices, tmp)
        made: list[tuple[str, Path, bytes]] = []
        with Browser() as browser:
            for fmt in spec["format"]:  # find text that will not fit before any long work
                browser.open(html_for(con, spec, fmt), *SIZES[fmt][:2])
                check_frames(browser)
            for fmt in spec["format"]:
                out = tmp / f"video-{fmt}.mp4"
                cover = draw(browser, con, spec, times, fmt, audio, out, clips, tell, check)
                tell(f"Checking the {fmt.replace('x', ':')} file")
                check_file(out, fmt, times, tmp)
                made.append((fmt, out, cover))
        check()
        tell("Saving to the library")
        return keep(con, spec, times, made)


def keep(con, spec: dict, times: list[dict], made: list[tuple[str, Path, bytes]]) -> dict:
    """Every video and its cover, or none of them."""
    used = [s[k] for s in spec["scenes"] for k in ("asset_id", "after_asset_id") if k in s] + [spec[k] for k in ("music_asset",) if k in spec]
    ai = any(library.get(con, i)["ai_made"] for i in used)
    title = next((s["text"] for s in spec["scenes"] if s.get("text")), "Video")[:60]
    alt = " ".join(s[k] for s in spec["scenes"] for k in ("text", "sub", "caption") if k in s)[:1000]
    files = []
    for fmt, path, cover in made:
        files.append((f"video-{title[:30]}-{fmt}.mp4", path.read_bytes(), f"{title} ({fmt.replace('x', ':')} video, {round(times[-1]['end'])} s)", alt))
        files.append((f"cover-{title[:30]}-{fmt}.png", cover, f"{title} ({fmt.replace('x', ':')} cover)", alt))
    ids = save(con, files, tags=["video"], ai_made=ai, source="soonfeed video")
    return {"assets": ids[::2], "covers": ids[1::2], "videos": [{"format": m[0], "asset_id": ids[2 * i], "cover_id": ids[2 * i + 1]} for i, m in enumerate(made)],
            "seconds": round(times[-1]["end"], 2)}
