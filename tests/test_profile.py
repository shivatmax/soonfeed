import io

import pytest
from PIL import Image

from soonfeed import profile_photo

P = "/api/p/acorn"


def encoded(fmt="PNG", size=(640, 480), mode="RGB", **save):
    out = io.BytesIO()
    Image.new(mode, size, (20, 120, 90, 128)[: len(mode)] if mode != "P" else 1).save(out, fmt, **save)
    return out.getvalue()


def put(client, data, platform="linkedin", name="me.png"):
    return client.put(f"{P}/profile/{platform}/photo", files={"file": (name, data)})


def test_photo_is_square_400_and_the_profile_points_at_it(client, ws):
    r = put(client, encoded())
    assert r.status_code == 200, r.text
    avatar = r.json()["avatar"]
    assert avatar.startswith(f"{P}/profile/linkedin/photo?v=")
    assert ws.settings["profiles"]["linkedin"]["avatar"] == avatar
    got = client.get(avatar)
    assert got.status_code == 200 and got.headers["x-content-type-options"] == "nosniff"
    with Image.open(io.BytesIO(got.content)) as im:
        assert im.size == (400, 400) and im.format == "JPEG"
    assert (ws.root / "profile" / "linkedin.jpg").is_file()


def test_exif_is_stripped_and_the_turn_is_applied(client):
    im = Image.new("RGB", (100, 100), (255, 0, 0))
    im.paste((0, 0, 255), (50, 0, 100, 100))  # right half blue
    exif = Image.Exif()
    exif[274] = 3  # upside down
    exif[0x010F] = "SecretCamera"
    out = io.BytesIO()
    im.save(out, "JPEG", exif=exif.tobytes(), comment=b"home address")
    body = client.get(put(client, out.getvalue()).json()["avatar"]).content
    assert b"SecretCamera" not in body and b"home address" not in body
    with Image.open(io.BytesIO(body)) as got:
        assert not dict(got.getexif())
        r, _, b = got.convert("RGB").getpixel((50, 200))
        assert b > 200 and r < 60  # turned: blue is now on the left


def test_transparency_stays_png_without_metadata(client):
    from PIL import PngImagePlugin
    info = PngImagePlugin.PngInfo()
    info.add_text("Author", "SecretName")
    body = client.get(put(client, encoded(mode="RGBA", pnginfo=info), "x").json()["avatar"]).content
    assert b"SecretName" not in body
    with Image.open(io.BytesIO(body)) as im:
        assert im.format == "PNG" and im.mode == "RGBA" and im.size == (400, 400)


def test_replacing_changes_the_address_and_leaves_one_photo(client, ws):
    a = put(client, encoded()).json()["avatar"]
    b = put(client, encoded(mode="RGBA")).json()["avatar"]
    assert a != b
    assert [p.name for p in (ws.root / "profile").glob("linkedin.*")] == ["linkedin.png"]


@pytest.mark.parametrize("data", [b"", b"not a picture", encoded()[:60], b"%PDF-1.7", encoded("BMP")])
def test_bad_files_are_refused_and_nothing_changes(client, ws, data):
    r = put(client, data)
    assert r.status_code == 422, r.text
    assert ws.settings["profiles"]["linkedin"]["avatar"] == ""
    assert not list(ws.root.glob("profile/*"))


def test_huge_pictures_are_refused(client, monkeypatch):
    assert put(client, encoded("PNG", (7000, 7000), "L")).status_code == 422  # too many pixels, small file
    monkeypatch.setattr(profile_photo, "MAX_BYTES", 100)
    r = put(client, encoded())
    assert r.status_code == 422 and "MB" in r.json()["detail"]


def test_remove_clears_the_address_and_keeps_the_file_aside(client, ws):
    put(client, encoded())
    assert client.delete(f"{P}/profile/linkedin/photo").status_code == 204
    assert ws.settings["profiles"]["linkedin"]["avatar"] == ""
    assert client.get(f"{P}/profile/linkedin/photo").status_code == 404
    assert (ws.root / "profile" / "old-linkedin.jpg").is_file()


def test_unknown_platform_or_project(client):
    assert put(client, encoded(), "..").status_code == 404
    assert put(client, encoded(), "tiktok").status_code == 404
    assert client.get("/api/p/nope/profile/x/photo").status_code == 404


def test_backup_now(client, ws):
    client.post(f"{P}/posts", json={"platform": "x", "parts": [{"role": "body", "text": "kept"}]})
    r = client.post(f"{P}/backup")
    assert r.status_code == 200, r.text
    name = r.json()["file"]
    assert "/" not in name
    import sqlite3
    con = sqlite3.connect(ws.root / "backups" / name)
    assert con.execute("SELECT text FROM post_parts").fetchone()[0] == "kept"
    con.close()
