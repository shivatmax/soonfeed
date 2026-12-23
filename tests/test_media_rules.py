"""What is wrong with a picture, video or PDF for each platform, and how hard."""

import shutil
import subprocess

import pytest

from soonfeed import library, media_rules, posts

MB = 1024 * 1024


def media(kind="video", **kw):
    facts = {"ext": {"video": "mp4", "image": "png", "pdf": "pdf"}[kind], "bytes": 2 * MB} | ({"codec": "h264", "fps": 30.0} if kind == "video" else {})
    asset = {"kind": kind, "width": 1280, "height": 720, "duration_s": 30.0 if kind == "video" else None}
    for k, v in kw.items():
        (asset if k in asset else facts)[k] = v
    return {"asset": asset | {"file": facts}}


def found(platform, *m):
    return {(f["rule"], f["severity"]) for f in media_rules.check(platform, 0, list(m))}


@pytest.mark.parametrize("platform", ["linkedin", "x"])
def test_a_plain_file_passes(platform):
    assert found(platform, media()) == set()
    assert found(platform, media("image")) == set()


@pytest.mark.parametrize(("platform", "kind", "facts", "expected"), [
    ("x", "video", {"duration_s": 141}, ("video-long", "soft")),
    ("x", "video", {"duration_s": 1300}, ("video-long", "soft")),
    ("x", "video", {"duration_s": 0.3}, ("video-short", "hard")),
    ("x", "video", {"bytes": 600 * MB}, ("video-big", "soft")),
    ("x", "video", {"codec": "hevc"}, ("video-codec", "soft")),
    ("x", "video", {"fps": 120.0}, ("video-rate", "hard")),
    ("x", "video", {"width": 400, "height": 1600}, ("video-shape", "hard")),
    ("x", "image", {"bytes": 6 * MB}, ("picture-big", "hard")),
    ("x", "image", {"ext": "gif", "bytes": 6 * MB}, None),
    ("x", "image", {"ext": "gif", "bytes": 16 * MB}, ("picture-big", "hard")),
    ("x", "pdf", {}, ("pdf-on-x", "hard")),
    ("linkedin", "video", {"duration_s": 2}, ("video-short", "hard")),
    ("linkedin", "video", {"duration_s": 1000}, ("video-long", "soft")),
    ("linkedin", "video", {"duration_s": 1900}, ("video-long", "hard")),
    ("linkedin", "video", {"bytes": 50_000}, ("video-small", "soft")),
    ("linkedin", "video", {"bytes": 600 * MB}, ("video-big", "soft")),
    ("linkedin", "video", {"ext": "mov"}, ("video-format", "soft")),
    ("linkedin", "video", {"codec": "hevc"}, ("video-codec", "soft")),
    ("linkedin", "video", {"fps": 5.0}, ("video-rate", "soft")),
    ("linkedin", "video", {"width": 3000, "height": 1000}, ("video-shape", "soft")),
    ("linkedin", "image", {"width": 8000, "height": 5000}, ("picture-pixels", "hard")),
    ("linkedin", "image", {"ext": "webp"}, ("picture-format", "soft")),
    ("linkedin", "image", {"ext": "gif", "frames": 251}, ("gif-frames", "hard")),
    ("linkedin", "pdf", {"bytes": 101 * MB}, ("pdf-big", "hard")),
    ("linkedin", "pdf", {"pages": 301}, ("pdf-long", "soft")),
])
def test_each_limit(platform, kind, facts, expected):
    assert found(platform, media(kind, **facts)) == ({expected} if expected else set())


def test_a_pdf_goes_alone():
    assert ("mixed-media", "hard") in found("linkedin", media("pdf"), media("image"))


def test_unknown_facts_are_not_guessed():
    for platform in ("x", "linkedin"):
        assert found(platform, {"asset": {"kind": "video", "width": None, "height": None, "duration_s": None}}) == set()


def test_every_message_says_how_to_fix_it():
    for f in media_rules.check("linkedin", 2, [media(duration_s=1900)]):
        assert f["part"] == 2 and "Trim" in f["message"] and "30:00" in f["message"]


def test_bold_is_fine_in_small_amounts_only(con):
    def bold(n):
        word = "\U0001d5ee\U0001d5ef"
        p = posts.create(con, "linkedin", parts=[{"role": "body", "text": " ".join([word] * n) + " and plain words"}])
        return [f for f in posts.checks(p)["findings"] if f["rule"] == "bold"]
    assert not bold(5)
    assert bold(6)[0]["severity"] == "soft"


@pytest.mark.skipif(not shutil.which("ffmpeg"), reason="needs ffmpeg")
def test_probe_reads_codec_rate_and_size_of_a_real_video(con, tmp_path):
    clip = tmp_path / "clip.mp4"
    subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=c=teal:s=320x240:r=25:d=1", "-c:v", "libx264", "-pix_fmt", "yuv420p", str(clip)], check=True)
    meta = library.probe(clip)
    assert meta["codec"] == "h264" and meta["fps"] == 25 and meta["bytes"] == clip.stat().st_size and meta["width"] == 320
    a = library.add(con, clip, description="clip")
    p = posts.create(con, "linkedin", parts=[{"role": "body", "text": "Hi", "media": [{"asset_id": a["id"]}]}])
    assert p["parts"][0]["media"][0]["asset"]["file"]["codec"] == "h264"
    assert {f["rule"] for f in posts.checks(p)["findings"]} >= {"video-short", "video-small"}


def test_pdf_pages_and_gif_frames(tmp_path):
    from PIL import Image
    pdf = tmp_path / "a.pdf"
    pdf.write_bytes(b"%PDF-1.4\n<</Type /Pages /Count 2>>\n<</Type /Page>>\n<</Type/Page >>\n")
    assert library.probe(pdf)["pages"] == 2
    gif = tmp_path / "a.gif"
    Image.new("RGB", (8, 8), "red").save(gif, save_all=True, append_images=[Image.new("RGB", (8, 8), "blue")])
    assert library.probe(gif)["frames"] == 2
