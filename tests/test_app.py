import json
import os
import re
import subprocess
import threading
from pathlib import Path

import pytest

from soonfeed import db, library, workspace
from soonfeed.posts import Invalid

P = "/api/p/acorn"


def new(client, **k):
    r = client.post(f"{P}/posts", json={"platform": "linkedin", "parts": [{"role": "body", "text": "Hello there from Acorn."}]} | k)
    assert r.status_code == 201, r.text
    return r.json()


def test_projects_do_not_see_each_other(client):
    client.post("/api/projects", json={"name": "Second App", "tz": "Europe/Berlin"})
    new(client)
    assert len(client.get(f"{P}/posts").json()) == 1
    assert client.get("/api/p/second-app/posts").json() == []
    assert {p["slug"] for p in client.get("/api/projects").json()} == {"acorn", "second-app"}


def test_one_broken_project_does_not_hide_the_rest(client, home):
    bad = home / "broken"
    bad.mkdir()
    (bad / "project.json").write_text("{oops")
    got = {p["slug"]: p["error"] for p in client.get("/api/projects").json()}
    assert got["acorn"] == "" and got["broken"]


@pytest.mark.parametrize("slug", ["..", "../x", "A", "a/b", "-a", ".git"])
def test_odd_project_names_never_leave_the_home_folder(slug):
    with pytest.raises((workspace.WorkspaceError, KeyError)):
        workspace.get(slug)


@pytest.mark.parametrize("name", ["../project.json", "../../x.md", "a/b/c.md", "/etc/x.md", "x.txt", "..md"])
def test_memory_stays_inside_the_project(ws, name):
    with pytest.raises(workspace.WorkspaceError):
        ws.write(name, "x")


def test_memory_round_trip(client):
    assert client.put(f"{P}/memory/platforms/x.md", json={"text": "short"}).json()["text"] == "short"
    names = {m["name"]: m["text"] for m in client.get(f"{P}/memory").json()}
    assert names["platforms/x.md"] == "short" and "facts.md" in names


def test_settings_are_checked_and_merged(client):
    r = client.patch(P, json={"profiles": {"x": {"handle": "acorn"}}, "color": "#112233"})
    assert r.json()["profiles"]["x"]["handle"] == "acorn" and r.json()["profiles"]["linkedin"]["name"] == ""
    for bad in ({"tz": "Mars/Base"}, {"color": "red"}, {"name": " "}, {"nope": 1}, {"never_say": "x"}, {"profiles": {"x": {"bio": "?"}}}):
        assert client.patch(P, json=bad).status_code == 422, bad
    assert client.get(P).json()["color"] == "#112233"


def test_errors_are_plain(client):
    p = new(client)
    assert client.get(f"{P}/posts/999").status_code == 404
    assert client.get("/api/p/nope/posts").status_code == 404
    r = client.patch(f"{P}/posts/{p['id']}", json={"version": 99, "changes": {"note": "x"}})
    assert r.status_code == 409 and "Reload" in r.json()["detail"]
    assert client.patch(f"{P}/posts/{p['id']}", json={"version": 1, "changes": {"platform": "x"}}).status_code == 422
    assert client.get("/api/nothing").status_code == 404


def test_other_websites_cannot_reach_it(client):
    assert client.get("/api/projects", headers={"host": "evil.example"}).status_code == 403
    r = client.post("/api/projects", json={"name": "Hacked"}, headers={"origin": "https://evil.example"})
    assert r.status_code == 403
    assert client.post("/api/projects", json={"name": "Fine"}, headers={"origin": "http://testserver"}).status_code == 201


def test_upload_serve_and_refuse(client, picture, ws):
    r = client.post(f"{P}/assets", files={"file": ("My Shot.png", picture.read_bytes(), "image/png")})
    a = r.json()
    assert r.status_code == 201 and (a["width"], a["height"]) == (320, 180) and a["description"] == "My Shot"
    assert client.get(f"{P}/{a['url']}").content == picture.read_bytes()
    before = len(list(ws.files.iterdir()))
    for name, data in (("x.exe", b"MZ"), ("x.png", b"not a picture"), ("x.png", b""), ("x.svg", b"<svg onload=alert(1)>"), ("../../evil.png", b"zz")):
        assert client.post(f"{P}/assets", files={"file": (name, data)}).status_code == 422, name
    assert len(list(ws.files.iterdir())) == before


def test_file_in_use_cannot_be_removed(client, con, picture):
    a = library.add(con, picture)
    p = new(client, parts=[{"role": "body", "text": "x", "media": [{"asset_id": a["id"], "alt_text": "a shot"}]}])
    assert client.delete(f"{P}/assets/{a['id']}").status_code == 422
    client.delete(f"{P}/posts/{p['id']}")
    assert client.delete(f"{P}/assets/{a['id']}").status_code == 204
    assert client.get(f"{P}/assets").json() == []


def test_library_search_treats_wildcards_as_text(con, picture):
    library.add(con, picture, description="100% real screenshot")
    assert len(library.search(con, "100%")) == 1 and library.search(con, "real_") == []


def test_broken_picture_is_not_registered(con, tmp_path):
    bad = tmp_path / "bad.png"
    bad.write_bytes(b"nope")
    with pytest.raises(Invalid):
        library.add(con, bad)
    assert library.search(con) == []


def test_many_threads_write_at_once(client):
    errors = []

    def go():
        try:
            for _ in range(5):
                new(client)
        except Exception as e:
            errors.append(e)
    ts = [threading.Thread(target=go) for _ in range(8)]
    [t.start() for t in ts]
    [t.join() for t in ts]
    assert not errors and len(client.get(f"{P}/posts").json()) == 40


def test_backup_is_complete(con):
    con.execute("INSERT INTO ideas(title, created) VALUES ('kept', 'x')")
    import sqlite3
    d = sqlite3.connect(db.backup(con))
    assert d.execute("SELECT title FROM ideas").fetchone()[0] == "kept"
    d.close()


def test_newer_data_is_not_opened(ws):
    con = db.connect(ws)
    con.execute("PRAGMA user_version = 99")
    db.close_all()
    with pytest.raises(RuntimeError, match="newer"):
        db.connect(ws)


def test_cli(capsys, home):
    from soonfeed.cli import main
    assert main(["new", "My App", "--tz", "Asia/Kolkata"]) == 0
    assert json.loads(capsys.readouterr().out)["project"] == "my-app"
    assert main(["new", "My App"]) == 1
    assert "already" in capsys.readouterr().err


ROOT = Path(__file__).resolve().parent.parent
PERSONAL = {
    "a home folder": re.compile(r"(?:/Users|/home|C:\\Users)[/\\][A-Za-z][\w.-]*"),
    "an e-mail address": re.compile(r"(?<![\w:/])[\w.+-]+@(?!(?:[\w-]+\.)*example\.(?:com|org|net)\b)(?!users\.noreply\.)[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}\b", re.IGNORECASE),
    "a key": re.compile(r"\b(?:sk-(?:ant-|proj-)?[\w-]{24,}|gh[pousr]_\w{30,}|github_pat_\w{30,}|AKIA[0-9A-Z]{16}|AIza[\w-]{35}|xox[abprs]-[\w-]{10,})"
                        r"|-----BEGIN [A-Z ]*PRIVATE KEY-----"),
}


def shipped_texts():
    """Every text file git would publish, by name. Lock files hold only package addresses and hashes."""
    if not (ROOT / ".git").exists():
        pytest.skip("not a git checkout")
    names = subprocess.run(["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"], cwd=ROOT, capture_output=True, text=True, check=True).stdout
    for name in filter(None, names.split("\0")):
        path = ROOT / name
        if path.is_file() and path.name not in ("package-lock.json", "uv.lock"):
            data = path.read_bytes()
            if b"\0" not in data:
                yield name, data.decode("utf-8", errors="replace")


def personal(text: str) -> list[str]:
    return [f"{what}: {m.group(0)}" for what, pattern in PERSONAL.items() for m in pattern.finditer(text)]


def test_nothing_personal_in_the_app():
    """The app ships with no person's folders, addresses or keys in it."""
    assert [f"{name}: {hit}" for name, text in shipped_texts() for hit in personal(text)] == []


def test_the_personal_check_sees_what_it_should():
    for bad in ("/Users/" + "alex/notes", "/home/" + "alex", "alex@" + "acorn.dev", "sk-" + "a1" * 20, "ghp_" + "a1" * 18, "-----BEGIN RSA " + "PRIVATE KEY-----"):
        assert personal(f"see {bad} here"), bad
    for fine in ("me@example.com", "1+alex@users.noreply.github.com", "https://u:p@example.com/v1", "/Users/<you>/x", "sk-test-SECRET-123456", "@alex"):
        assert not personal(f"see {fine} here"), fine


def test_no_private_words():
    """Names only you know to look for: one per line in the file that SOONFEED_PRIVATE_WORDS points to."""
    listed = os.environ.get("SOONFEED_PRIVATE_WORDS")
    if not listed:
        pytest.skip("SOONFEED_PRIVATE_WORDS is not set")
    words = [w.strip().lower() for w in Path(listed).expanduser().read_text(encoding="utf-8").splitlines() if w.strip()]
    assert words, "the list is empty"
    ours = "github.com/shivatmax/soonfeed"
    texts = [(name, f"{name}\n{text}".lower().replace(ours, "")) for name, text in shipped_texts() if name != "LICENSE"]  # the licence names its owner
    assert [f"{name}: {w}" for name, text in texts for w in words if w in text] == []


def test_node_version_is_the_same_everywhere():
    needs = json.loads((ROOT / "web/package.json").read_text())["engines"]["node"]
    assert json.loads((ROOT / "web/package-lock.json").read_text())["packages"][""]["engines"]["node"] == needs
    for name in ("README.md", "CONTRIBUTING.md"):
        assert f"{needs.removeprefix('>=')} or newer" in (ROOT / name).read_text(), name


def test_the_licence_of_included_work_ships_with_it():
    assert "LICENSES/Apache-2.0.txt" in (ROOT / "NOTICE").read_text()
    assert "TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION" in (ROOT / "LICENSES/Apache-2.0.txt").read_text()
