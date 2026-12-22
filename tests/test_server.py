import base64
import hashlib
import re

import pytest

from soonfeed import engine, server
from soonfeed.video import page

P = "/api/p/acorn"


def csp(client) -> dict[str, str]:
    said = client.get("/").headers["content-security-policy"]
    return {name: rest for name, _, rest in (x.strip().partition(" ") for x in said.split(";"))}


@pytest.fixture
def built(tmp_path, monkeypatch):
    (tmp_path / "web" / "assets").mkdir(parents=True)
    (tmp_path / "web" / "index.html").write_text("<!doctype html><div id=root></div>")
    monkeypatch.setattr(server, "WEBAPP", (tmp_path / "web").resolve())


@pytest.mark.parametrize("host,origin,code", [
    ("127.0.0.1:8790", "http://127.0.0.1:8790", 201), ("localhost:8790", "http://localhost:8790", 201), ("[::1]:8790", "http://[::1]:8790", 201),
    ("127.0.0.1:8790", "http://localhost:3000", 403), ("127.0.0.1:8790", "http://127.0.0.1:3000", 403), ("127.0.0.1:8790", "http://127.0.0.1", 403),
    ("127.0.0.1:8790", "null", 403), ("127.0.0.1:8790", "", 403), ("127.0.0.1:8790", "https://evil.example", 403),
    ("evil.example:8790", "http://evil.example:8790", 403), ("127.0.0.1:8790", None, 201)])
def test_only_the_app_itself_can_change_things(client, host, origin, code):
    r = client.post("/api/projects", json={"name": "Second"}, headers={"host": host} | ({"origin": origin} if origin is not None else {}))
    assert r.status_code == code


def test_a_page_on_another_port_cannot_post_without_a_body(client):
    for path in ("/engine/test", "/backup"):
        assert client.post(P + path, headers={"host": "127.0.0.1:8790", "origin": "http://localhost:3000"}).status_code == 403


def test_no_page_of_ours_loads_code_from_elsewhere(client):
    assert client.get("/api/docs").status_code == 404 and client.get("/api/redoc").status_code == 404
    assert client.get("/api/openapi.json").status_code == 200


@pytest.mark.usefixtures("built")
def test_pages_say_what_they_may_load(client):
    got = csp(client)
    assert got["default-src"] == "'none'" and got["connect-src"] == "'self'" and got["frame-ancestors"] == "'none'"
    assert "unsafe" not in got["script-src"] and "http" not in str(got)
    assert client.get("/p/acorn/calendar").headers["content-security-policy"] and client.get("/").headers["x-content-type-options"] == "nosniff"


@pytest.mark.usefixtures("built")
def test_the_card_preview_may_run_its_own_script_inside_the_app(client):
    """A frame made from text also follows the rules of the page around it."""
    html = page.document("<p>hi</p>", size="1x1", color="#112233")
    script = re.search(r"<script>(.*?)</script>", html, re.DOTALL).group(1)
    mark = base64.b64encode(hashlib.sha256(script.encode()).digest()).decode()
    got = csp(client)
    assert f"'sha256-{mark}'" in got["script-src"] and "data:" in got["font-src"] and "'unsafe-inline'" in got["style-src"]


def test_closing_the_app_ends_what_it_asked(ws, monkeypatch):
    from fastapi.testclient import TestClient
    ended = []
    monkeypatch.setattr(engine, "end_all", lambda: ended.append(1))
    with TestClient(server.create_app()):
        assert not ended
    assert ended


def test_a_number_larger_than_any_id_is_just_not_there(client, ws):
    assert client.get(f"/api/p/{ws.slug}/posts/{10**30}").status_code == 404
