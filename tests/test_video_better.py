import itertools
import json
import shutil
import subprocess
import wave
from array import array

import pytest
from PIL import Image, ImageDraw, ImageFont

from soonfeed import library
from soonfeed.pipeline import video as pipeline
from soonfeed.posts import Invalid
from soonfeed.video import camera, captions, check, chrome, render, sounds, spec

needs_tools = pytest.mark.skipif(not (chrome.find() and shutil.which("ffmpeg") and shutil.which("ffprobe")), reason="needs Chrome and ffmpeg")
needs_ffmpeg = pytest.mark.skipif(not (shutil.which("ffmpeg") and shutil.which("ffprobe")), reason="needs ffmpeg")


def make_clip(path, source="testsrc2=size=640x400:rate=30", seconds=2):
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", source, "-t", str(seconds), "-pix_fmt", "yuv420p", str(path)], check=True)
    return path


@pytest.fixture
def clip(con, tmp_path):
    if not shutil.which("ffmpeg"):
        pytest.skip("needs ffmpeg")
    return library.add(con, make_clip(tmp_path / "c.mp4"), description="a clip")["id"]


def film(clip_id, **more):
    return {"scenes": [{"kind": "clip", "asset_id": clip_id} | more]}


# ---- the description

def test_focus_from_and_speed_are_checked(con, clip):
    steps = [{"at": 0.5, "box": [0.1, 0.1, 0.2, 0.1], "click": True}]
    got = spec.validate(con, film(clip, focus=steps, **{"from": 0.5, "speed": 2}))["scenes"][0]
    assert got["focus"] == steps and got["from"] == 0.5 and got["speed"] == 2
    for bad in ({"focus": "yes"}, {"focus": [{"at": 1}]}, {"focus": [{"at": -1, "box": [0, 0, 1, 1]}]}, {"focus": [{"at": 1, "box": [0.9, 0, 0.5, 0.5]}]},
                {"focus": [{"at": 1, "box": [0, 0, 0, 1]}]}, {"focus": [{"at": 1, "box": [0, 0, 1, 1], "zoom": 3}]}, {"speed": 5}, {"speed": 0.2},
                {"from": 9}, {"from": -1}, {"from": float("nan")}):
        with pytest.raises(Invalid):
            spec.validate(con, film(clip, **bad))
    with pytest.raises(Invalid):
        spec.validate(con, {"scenes": [{"kind": "title", "text": "a", "speed": 2}]})


def test_recorded_steps_are_read_from_beside_the_clip(con, clip):
    with pytest.raises(Invalid, match="no recorded steps"):
        spec.validate(con, film(clip, focus="recorded"))
    saved = library.file_of(con, clip).with_suffix(".focus.json")
    saved.write_text(json.dumps([{"at": 1.0, "box": [-0.01, 0.5, 0.2, 0.6], "click": True}]))
    checked = spec.validate(con, film(clip, focus="recorded"))["scenes"][0]
    assert checked["focus"] == "recorded"
    assert spec.focus_steps(con, checked) == [{"at": 1.0, "box": [0, 0.5, pytest.approx(0.19), 0.5], "click": True}]


def test_sounds_and_the_soft_bed(con):
    base = {"scenes": [{"kind": "title", "text": "a"}]}
    assert "sounds" not in spec.validate(con, base) and "sounds" not in spec.validate(con, base | {"sounds": False})
    got = spec.validate(con, base | {"sounds": True, "music": "soft"})
    assert got["sounds"] is True and got["music"] == "soft"
    with pytest.raises(Invalid):
        spec.validate(con, base | {"sounds": "yes"})


def test_an_engine_may_not_set_the_zoom(con, clip):
    with pytest.raises(Invalid, match="not asked for"):
        pipeline.check_plan(con, {"scenes": [{"kind": "clip", "asset_id": clip, "speed": 4}]}, "", ["1x1"])


# ---- the zoom

def step(at, x=0.1, y=0.1, w=0.1, h=0.05, click=False):
    return {"at": at, "box": [x, y, w, h], "click": click}


def test_zoom_is_bounded_and_stays_inside_the_picture():
    assert camera.view([0.45, 0.45, 0.01, 0.01])[0] == 2.5
    assert camera.view([0, 0, 0.6, 0.2])[0] == 1.4
    assert camera.view([0, 0, 0.9, 0.9]) == camera.WHOLE
    z, x, y = camera.view([0.95, 0.0, 0.05, 0.05])
    assert x + 0.5 / z == pytest.approx(1) and y - 0.5 / z == pytest.approx(0)


def test_camera_moves_smoothly_and_ends_on_the_whole_picture():
    plan = camera.plan([step(2, click=True), step(5, 0.8, 0.8)], 8)
    assert camera.sample(plan["moves"], 0) == camera.WHOLE and camera.sample(plan["moves"], 2)[0] == 2.5
    assert camera.sample(plan["moves"], 7.95) == camera.WHOLE
    seen = [camera.sample(plan["moves"], i / 30) for i in range(240)]
    assert max(max(abs(a[1] - b[1]), abs(a[2] - b[2])) for a, b in itertools.pairwise(seen)) < 0.06  # never a jump
    assert camera.frame(plan, 2.1)["ring"][:2] == pytest.approx([0.15, 0.125]) and camera.frame(plan, 3)["ring"] is None


def test_near_and_rapid_steps_do_not_make_the_view_jump():
    near = camera.plan([step(1), step(4, 0.12, 0.11)], 9)
    assert len(near["moves"]) == 2  # in, and out at the end
    rapid = camera.plan([step(1), step(1.3, 0.8, 0.8), step(1.6, 0.1, 0.8)], 6)
    assert rapid["moves"] == []  # they don't fit one zoom: show it all
    interrupted = camera.plan([step(1), step(2.6, 0.8, 0.8)], 6)
    seen = [camera.sample(interrupted["moves"], i / 30)[1] for i in range(180)]
    assert max(abs(a - b) for a, b in itertools.pairwise(seen)) < 0.06


def test_from_and_speed_move_the_moments():
    assert [t for t, _, _ in camera.shown([step(1), step(3), step(5), step(20)], 4, start=2, speed=2)] == [0.5, 1.5]
    assert camera.plan([], 4) == {"moves": [], "clicks": []}


# ---- captions

def test_groups_are_short_and_break_at_sentences():
    said = "Type a few words to search. Then press New note and it is saved as a plain file in your folder"
    words = said.split()
    got = captions.groups(words)
    assert [i for a, b in got for i in range(a, b)] == list(range(len(words)))
    assert all(2 <= b - a <= 6 for a, b in got) and (0, 6) in got
    assert captions.groups(["Hi"]) == [(0, 1)] and captions.groups([]) == []
    for n in range(2, 40):
        assert all(2 <= b - a <= 6 for a, b in captions.groups(["word"] * n))


def test_word_times_follow_length_and_heard_pauses():
    got = captions.times(["a", "extraordinary", "day.", "Yes", "it", "is"], 6.0)
    assert got[0] == 0 and got == sorted(got) and got[-1] < 6 and got[2] - got[1] > got[1] - got[0]
    heard = captions.times(["one", "two.", "three", "four"], 5.0, [(0, 0.2), (1.9, 2.6), (4.6, 5.0)])
    assert heard[0] == 0.2 and heard[2] == 2.6 and heard[3] < 4.6


def test_only_the_caption_words_are_shown():
    got = captions.follow("Big title here. small caption words", 3, 4.0, [], 0.15)
    assert [w for g in got for w, _ in g] == ["small", "caption", "words"] and got[0][0][1] > 1


def test_captions_follow_only_when_they_are_what_is_said(monkeypatch):
    monkeypatch.setattr(render, "media_info", lambda p: {"duration": 3.0})
    monkeypatch.setattr(captions, "silences", lambda p, n: [])
    said = "Your notes stay here."
    assert render.following({"say": said, "caption": said}, None)
    assert render.following({"text": "Notes", "caption": "stay on your Mac"}, None)
    assert render.following({"say": said, "caption": "My own words"}, None) is None
    assert render.following({"text": "Notes"}, None) is None


@needs_tools
def test_the_last_caption_leaves_soon_after_the_voice(con, clip):
    made = spec.validate(con, film(clip, text="Look", caption="All plain files.", seconds=8))
    said = {0: captions.follow("All plain files.", 3, 1.5, [], 0.15)}
    with chrome.Browser() as b:
        b.open(render.html_for(con, made, "16x9", said), 1920, 1080)
        b.eval(f"window.setup({json.dumps(render.timeline(made['scenes']))})")
        seen = []
        for t in (1.5, 6.0):
            b.eval(f"window.seek({t}, '', null)")
            seen.append(float(b.eval("getComputedStyle(document.querySelector('.grp')).opacity")))
    assert seen == [1, 0]


def test_the_make_screen_gets_the_recorded_moments(client, con, ws, clip):
    url = f"/api/p/{ws.slug}/make/moments/"
    assert client.get(f"{url}{clip}").json() == []
    steps = [{"at": 0.5, "box": [0.1, 0.1, 0.2, 0.1], "click": True}]
    beside = library.file_of(con, clip).with_suffix(".focus.json")
    beside.write_text(json.dumps(steps), encoding="utf-8")
    assert client.get(f"{url}{clip}").json() == steps
    beside.write_text("broken", encoding="utf-8")
    assert client.get(f"{url}{clip}").json() == []
    assert client.get(f"{url}999").status_code == 404


@needs_ffmpeg
@pytest.mark.parametrize("words,blank", [("Saved", False), ("", True)])
def test_a_mostly_white_clip_is_not_blank(tmp_path, words, blank):
    page = Image.new("RGB", (1280, 720), "white")
    ImageDraw.Draw(page).text((500, 340), words, fill=(60, 60, 60), font=ImageFont.load_default(18))
    page.save(tmp_path / "p.png")
    path = tmp_path / "v.mp4"
    subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=30:duration=1.5", "-loop", "1", "-framerate", "30", "-t", "2",
                    "-i", str(tmp_path / "p.png"), "-filter_complex", "[0:v]setsar=1,format=yuv420p[a];[1:v]setsar=1,format=yuv420p[b];[a][b]concat=n=2",
                    str(path)], check=True)
    times = [{"start": 0, "end": 1.5, "first": 0, "frames": 45}, {"start": 1.5, "end": 3.5, "first": 45, "frames": 60}]
    notes, stop = check.watch(path, "16x9", times, {1: (0, 0, 1280, 720)}, 30)
    assert bool(stop or any("blank" in n for n in notes)) is blank


# ---- sounds

def loudest(path):
    with wave.open(str(path)) as w:
        data = array("h", w.readframes(w.getnframes()))
        return max(map(abs, data)) / 32768, len(data) / w.getframerate()


def test_made_sounds_are_quiet_and_in_place(tmp_path):
    peak, seconds = loudest(sounds.effects(tmp_path / "e.wav", 2.0, [1.0, 5.0], [0.0]))
    assert 0.02 < peak < 0.25 and seconds == 2.0
    peak, seconds = loudest(sounds.bed(tmp_path / "b.wav"))
    assert 0.02 < peak < 0.15 and seconds == 16


def test_sound_arguments_for_effects_and_a_cut_clip(tmp_path):
    tracks = [{"path": "c.mp4", "at": 0, "from": 2.0, "speed": 2.0, "length": 3, "role": "clip"}, {"path": "b.wav", "at": 0, "role": "bed"},
              {"path": "e.wav", "at": 0, "role": "effect"}]
    args = render.mix_args(tracks, 3, tmp_path / "o.wav")
    graph = args[args.index("-filter_complex") + 1]
    assert "atrim=start=2.000" in graph and "atempo=2.0" in graph and "volume=0.6[bed]" in graph and "[mixed][a2]amix" in graph
    only = render.mix_args(tracks[2:], 3, tmp_path / "o.wav")
    assert "[a2]" not in only[only.index("-filter_complex") + 1] and "[a0]amix=inputs=1" in only[only.index("-filter_complex") + 1]


@needs_ffmpeg
def test_quiet_sounds_alone_are_not_made_loud(con, tmp_path):
    given = spec.validate(con, {"sounds": True, "scenes": [{"kind": "title", "text": "a"}, {"kind": "end", "text": "b"}]})
    out = render.sound(con, given, render.timeline(given["scenes"]), {}, tmp_path)
    assert loudest(out)[0] < 0.25


# ---- the check

def test_words_that_are_small_or_faint_are_noted():
    notes, stop = check.words([{"scene": 1, "size": 20, "ratio": 10}, {"scene": 2, "size": 60, "ratio": 2.5}])
    assert stop == "" and len(notes) == 2 and "Scene 1" in notes[0] and "faint" in notes[1]
    assert "can't be seen" in check.words([{"scene": 3, "size": 60, "ratio": 1.1}])[1]


def test_stretches_and_flashes():
    assert check.stretches([False] * 10 + [True] * 40 + [False] * 5 + [True] * 5, 30, 1.0) == [pytest.approx(1 / 3)]
    assert check.flashes([20, 220] * 30, 30) is not None
    assert check.flashes([20] * 30 + [220] * 30 + [20] * 30, 30) is None


@needs_ffmpeg
def test_a_frozen_clip_is_found(tmp_path):
    still = make_clip(tmp_path / "s.mp4", "color=c=gray:size=320x240:rate=30", 4)
    moving = make_clip(tmp_path / "m.mp4", seconds=4)
    assert check.frozen(still, (0, 0, 320, 240), 0, 4) is not None
    assert check.frozen(moving, (0, 0, 640, 400), 0, 4) is None


# ---- the whole thing

@needs_tools
def test_real_clip_video_with_zoom_poster_and_sheet(con, clip, tmp_path):
    library.file_of(con, clip).with_suffix(".focus.json").write_text(json.dumps([step(0.4, click=True)]))
    given = {"format": ["1x1"], "sounds": True, "scenes": [{"kind": "title", "text": "Notes are files", "seconds": 1.2},
                                                         {"kind": "clip", "asset_id": clip, "focus": "recorded", "seconds": 1.6}]}
    got = render.render(con, given)
    assert len(got["assets"]) == 1 and [library.file_of(con, got["assets"][0]).with_suffix(".sheet.png").name] == got["sheets"] and isinstance(got["notes"], list)
    video = library.file_of(con, got["assets"][0])

    def frame(n):
        dest = tmp_path / f"{n}.png"
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", str(video), "-vf", f"select=eq(n\\,{n})", "-frames:v", "1", str(dest)], check=True)
        return Image.open(dest).convert("L")

    def ink(im):
        return sum(im.point(lambda v: 255 if v < 90 else 0).histogram()[255:])

    assert ink(frame(0)) > 0.8 * ink(frame(30)) > 0  # every word is there in the first frame


@needs_tools
@pytest.mark.parametrize("fmt,color", [("16x9", "white"), ("9x16", "white"), ("1x1", "black")])
def test_a_real_video_with_an_empty_clip_is_stopped(con, tmp_path, fmt, color):
    empty = library.add(con, make_clip(tmp_path / "e.mp4", f"color=c={color}:size=1280x720:rate=30", 2), description="empty")["id"]
    scenes = [{"kind": "title", "text": "Acorn", "seconds": 1.2}, {"kind": "clip", "asset_id": empty, "seconds": 1.6}]
    with pytest.raises(render.RenderError, match="only a blank"):
        render.render(con, {"format": [fmt], "scenes": scenes})
