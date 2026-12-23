"""Files on the clipboard and in Finder. The two functions that reach the Mac are always replaced here."""

import json
from pathlib import Path

import pytest

from soonfeed import golive, handover, library, posts
from soonfeed.cli import main

P = "/api/p/acorn"


@pytest.fixture(autouse=True)
def temp(tmp_path, monkeypatch):
    monkeypatch.setattr(handover.tempfile, "gettempdir", lambda: str(tmp_path / "temp"))


@pytest.fixture
def mac(monkeypatch):
    """A Mac whose clipboard and Finder only write down what they were given."""
    calls = {"copy": [], "reveal": []}
    monkeypatch.setattr(handover, "available", lambda: {"copy": True, "reveal": True})
    monkeypatch.setattr(handover, "_osascript", lambda paths: calls["copy"].append(paths) or True)
    monkeypatch.setattr(handover, "_open", lambda paths: calls["reveal"].append(paths) or True)
    return calls


def post_with(con, picture, n=1, **kw):
    ids = [library.add(con, picture, description="shot")["id"] for _ in range(n)]
    return posts.create(con, "linkedin", parts=[{"role": "body", "text": "Acorn search is instant",
                                                 "media": [{"asset_id": i, "alt_text": "The app"} for i in ids]}], **kw)


def test_copy_puts_the_parts_files_with_friendly_names(client, con, picture, mac):
    p = post_with(con, picture, 2)
    r = client.post(f"{P}/handover/copy", json={"post_id": p["id"], "part": 0})
    assert r.status_code == 200, r.text
    [paths] = mac["copy"]
    assert [Path(x).name for x in paths] == ["Acorn-search-is-instant-1.png", "Acorn-search-is-instant-2.png"]
    assert Path(paths[0]).read_bytes() == picture.read_bytes()
    assert r.json() == {"files": [Path(x).name for x in paths]}


def test_reveal_shows_them(client, con, picture, mac):
    p = post_with(con, picture)
    assert client.post(f"{P}/handover/reveal", json={"post_id": p["id"], "part": 0}).status_code == 200
    assert [Path(x).name for x in mac["reveal"][0]] == ["Acorn-search-is-instant.png"]
    assert not mac["copy"]


@pytest.mark.parametrize("what", ["copy", "reveal"])
def test_another_website_cannot_use_them(client, con, picture, mac, what):
    p = post_with(con, picture)
    for origin in ("https://evil.example.com", "null", "http://testserver:9999"):
        r = client.post(f"{P}/handover/{what}", json={"post_id": p["id"], "part": 0}, headers={"Origin": origin})
        assert r.status_code == 403
    assert client.post(f"{P}/handover/{what}", json={"post_id": p["id"], "part": 0}, headers={"Host": "evil.example.com"}).status_code == 403
    assert client.get(f"{P}/handover/{what}").status_code in (404, 405)
    assert not mac["copy"] and not mac["reveal"]


def test_only_files_of_that_post_and_part(client, con, picture, mac):
    p = post_with(con, picture)
    bare = posts.create(con, "linkedin", parts=[{"role": "body", "text": "No files"}])
    url = f"{P}/handover/copy"
    assert client.post(url, json={"post_id": p["id"], "part": 1}).status_code == 422
    assert client.post(url, json={"post_id": p["id"], "part": -1}).status_code == 422
    assert client.post(url, json={"post_id": bare["id"], "part": 0}).status_code == 422
    assert client.post(url, json={"post_id": 999, "part": 0}).status_code == 404
    assert client.post(url, json={"post_id": p["id"], "part": 0, "path": "/etc/passwd"}).status_code == 422
    assert not mac["copy"]


def test_off_a_mac_or_failing_says_so(client, con, picture, monkeypatch):
    p = post_with(con, picture)
    body = {"post_id": p["id"], "part": 0}
    monkeypatch.setattr(handover, "available", lambda: {"copy": False, "reveal": False})
    monkeypatch.setattr(handover, "_osascript", lambda paths: pytest.fail("must not run"))
    assert "Save file" in client.post(f"{P}/handover/copy", json=body).json()["detail"]
    monkeypatch.setattr(handover, "available", lambda: {"copy": True, "reveal": True})
    monkeypatch.setattr(handover, "_osascript", lambda paths: False)
    r = client.post(f"{P}/handover/copy", json=body)
    assert r.status_code == 422 and "Save file" in r.json()["detail"]


def test_command_line(ws, con, picture, mac, capsys):
    p = post_with(con, picture)
    main(["handover", "acorn", str(p["id"])])
    assert json.loads(capsys.readouterr().out)["files"] == ["Acorn-search-is-instant.png"]
    main(["handover", "acorn", str(p["id"]), "--reveal"])
    assert mac["copy"] and mac["reveal"]


def test_the_kit_says_what_this_computer_can_do(client, con, picture, mac):
    p = post_with(con, picture)
    posts.approve(con, p["id"], p["version"])
    assert client.get(f"{P}/posts/{p['id']}/kit").json()["handover"] == {"copy": True, "reveal": True}
    assert golive.kit(posts.load(con, p["id"]))["handover"]["copy"]


def test_a_name_keeps_the_letters_of_every_language():
    assert handover.names({"id": 1, "title": "नमस्ते दुनिया/2"}, [(1, "png")]) == ["नमस्ते-दुनिया-2.png"]


def test_an_emoji_title_leaves_no_invisible_name():
    for title, name in (("❤️", "post-1.png"), ("⚠️ Launch", "Launch.png")):
        assert handover.names({"id": 1, "title": title}, [(0, "png")]) == [name]
