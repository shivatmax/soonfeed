import json
import shutil

import pytest

from soonfeed import engine, jobs, library
from soonfeed.pipeline import video as pipeline
from soonfeed.posts import Invalid
from soonfeed.video import chrome, render, spec

needs_tools = pytest.mark.skipif(not (chrome.find() and shutil.which("ffmpeg") and shutil.which("ffprobe")), reason="needs Chrome and ffmpeg")


def title(**more):
    return {"kind": "title", "text": "Notes are files"} | more


def film(*scenes, **more):
    return {"scenes": list(scenes) or [title()]} | more


@pytest.fixture
def shot(con, picture):
    return library.add(con, picture, description="a shot")["id"]


def test_defaults_are_long_enough_to_read(con, shot):
    got = spec.validate(con, film(title(), {"kind": "image", "asset_id": shot, "caption": "one " * 14}, {"kind": "end", "text": "Go"}))
    assert got["format"] == ["16x9"] and got["fps"] == 30
    assert got["scenes"][0]["seconds"] >= 2.2 and got["scenes"][1]["seconds"] > 5 and got["scenes"][1]["zoom"] is True


def test_spoken_words_are_also_shown(con, shot):
    got = spec.validate(con, film({"kind": "image", "asset_id": shot, "say": "Your notes stay on your Mac."}))
    assert got["scenes"][0]["caption"] == "Your notes stay on your Mac."


@pytest.mark.parametrize("bad", [
    {}, {"scenes": []}, film(format=["4x3"]), film(fps=60), film(extra=1), film(title(kind="intro")), film(title(colour="red")),
    film(title(text="")), film(title(text="x" * 121)), film(title(seconds="3")), film(title(seconds=0.1)), film(title(text="word " * 20, seconds=1)),
    film({"kind": "image", "asset_id": "/etc/passwd"}), film({"kind": "image", "asset_id": 99}), film({"kind": "clip", "asset_id": True}),
    film(*[title(seconds=60)] * 4), film(*[title()] * 21), film(music="../secret.mp3"), film(music="/tmp/a.mp3"), film(music="missing.mp3"),
    film(voice={"say": "-o /tmp/x"}), film(voice={"say": "a", "file": "b"}), film(theme="neon"),
])
def test_bad_descriptions_are_refused(con, bad):
    with pytest.raises(Invalid):
        spec.validate(con, bad)


def test_a_picture_is_not_a_clip(con, shot):
    with pytest.raises(Invalid, match="not a video"):
        spec.validate(con, film({"kind": "clip", "asset_id": shot}))


def test_words_are_escaped_in_the_page(con):
    got = spec.validate(con, film(title(text="<img src=x>", sub="<script>y</script>"), {"kind": "end", "text": "a&b"}))
    out = render.html_for(con, got, "9x16")
    assert "<img src=x>" not in out and "<script>y" not in out and "a&amp;b" in out and 'class="t-light s-9x16 video"' in out


def test_timeline_has_no_gaps():
    t = render.timeline([{"seconds": 2.0}, {"seconds": 1.01, "zoom": True}])
    assert t[0]["frames"] == 60 and t[1]["start"] == t[0]["end"] == 2.0 and t[1]["frames"] == 30 and t[1]["zoom"]


def test_encode_arguments(tmp_path):
    args = render.encode_args(2.0, None, tmp_path / "o.mp4")
    joined = " ".join(args)
    assert "anullsrc" in joined and "libx264" in joined and "format=yuv420p" in joined and "-movflags +faststart" in joined
    assert args[args.index("-t") + 1] == "2.000" and args[-1].endswith("o.mp4")
    with_sound = render.encode_args(2.0, tmp_path / "a.wav", tmp_path / "o.mp4")
    assert "anullsrc" not in " ".join(with_sound) and with_sound[with_sound.index(str(tmp_path / "a.wav")) - 2] == "file,pipe"


def test_sound_arguments(tmp_path):
    tracks = [{"path": "v.aiff", "at": 1.5, "role": "voice"}, {"path": "m.mp3", "at": 0, "role": "music"}]
    args = render.mix_args(tracks, 8, tmp_path / "o.wav")
    graph = args[args.index("-filter_complex") + 1]
    assert "adelay=1500" in graph and "sidechaincompress" in graph and "-stream_loop" in args and args.count("-protocol_whitelist") == 2
    only = render.mix_args(tracks[1:], 8, tmp_path / "o.wav")
    assert "sidechaincompress" not in only[only.index("-filter_complex") + 1]


def test_a_plan_is_checked_like_anything_else(con, monkeypatch):
    jobs.load_kinds()
    con.ws.write("facts.md", "Keeps versions for 90 days.")
    good = {"scenes": [{"kind": "title", "text": "90 days of versions"}, {"kind": "end", "text": "Try it"}]}
    bad = {"scenes": [{"kind": "title", "text": "10000 happy users"}]}
    answers = iter([bad, good])
    monkeypatch.setattr(engine, "ask_json", lambda *a, **k: next(answers))
    done = jobs.run_now(con, jobs.create(con, "video_plan", {"brief": "versions", "format": ["1x1"]}))
    assert done["status"] == "done" and done["result"]["spec"]["format"] == ["1x1"]
    monkeypatch.setattr(engine, "ask_json", lambda *a, **k: bad)
    done = jobs.run_now(con, jobs.create(con, "video_plan", {"brief": "versions"}))
    assert done["status"] == "error" and "10000" in done["error"]
    for wrong in ({"scenes": [title(say="hi")]}, {"scenes": [title()], "music": "x.mp3"}, {"scenes": [{"kind": "image", "asset_id": 5}]}):
        with pytest.raises(Invalid):
            pipeline.check_plan(con, wrong, "", ["1x1"])


def test_a_cancelled_plan_never_arrives(con, monkeypatch):
    """An answer that was already on its way when the person pressed Cancel."""
    jobs.load_kinds()
    jid = jobs.create(con, "video_plan", {"brief": "versions"})
    monkeypatch.setattr(engine, "ask_json", lambda *a, **k: jobs.cancel(con, jid) and {"scenes": [{"kind": "title", "text": "Versions"}, {"kind": "end", "text": "Try it"}]})
    done = jobs.run_now(con, jid)
    assert (done["status"], done["result"]) == ("cancelled", {})


def test_without_an_engine_the_person_is_told(con, monkeypatch):
    jobs.load_kinds()

    def none(*a, **k):
        raise engine.EngineError("No writing engine is chosen yet.")
    monkeypatch.setattr(engine, "ask_json", none)
    done = jobs.run_now(con, jobs.create(con, "video_plan", {"brief": "x"}))
    assert done["status"] == "error" and "form" in done["error"]


@needs_tools
def test_real_short_video(con, shot):
    jobs.load_kinds()
    given = film({"kind": "title", "text": "Notes are files", "seconds": 1.2}, {"kind": "image", "asset_id": shot, "seconds": 1.0}, format=["1x1"])
    done = jobs.run_now(con, jobs.create(con, "video", {"spec": given}))
    assert done["status"] == "done", done["error"]
    made = done["result"]["videos"][0]
    info = render.media_info(library.file_of(con, made["asset_id"]))
    assert info["video"]["width"] == 1080 and info["video"]["pix_fmt"] == "yuv420p" and info["audio"] and abs(info["duration"] - 2.2) < 0.2
    assert library.get(con, made["cover_id"])["kind"] == "image"
    assert json.dumps(done["result"])


@needs_tools
def test_cancel_leaves_nothing_behind(con):
    class Stop(Exception):
        pass

    def tell(text):
        pass

    def check():
        raise Stop
    tell.check = check
    with pytest.raises(Stop):
        render.render(con, film(title(seconds=1.5)), tell)
    assert library.search(con) == [] and list(con.ws.files.glob("*")) == []
