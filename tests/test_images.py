import base64
import http.server
import io
import json
import logging
import threading

import httpx
import pytest
from PIL import Image

from soonfeed import jobs, library
from soonfeed.pipeline import images
from soonfeed.posts import Invalid
from soonfeed.video import cards, chrome, page

KEY = "test-key-000-not-real"
NASTY = '<script>alert(1)</script><img src=x onerror=alert(2)> "quoted" & more'
needs_chrome = pytest.mark.skipif(not chrome.find(), reason="no Chrome or Chromium on this computer")


def png() -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (64, 64), (10, 120, 200)).save(buf, "PNG")
    return buf.getvalue()


@pytest.fixture
def shot(con, picture):
    return library.add(con, picture, description="a shot")["id"]


def card(template="quote", **fields):
    return {"template": template, "fields": fields or {"quote": "Notes are files."}}


# ---------------------------------------------------------------- cards

def test_every_word_is_escaped(con):
    for given in (card(quote=NASTY, who=NASTY[:60], role="<b>"), card("checklist", title=NASTY, items=[NASTY]),
                  card("number", number="<i>", label=NASTY, source=NASTY),
                  card("carousel", title=NASTY, pages=[{"heading": NASTY[:90], "body": NASTY}], end="<u>")):
        out = cards.html_for(con, cards.validate(con, given), "1x1")
        body = out.split("<body>")[1].split("<script>(")[0].split("<script>/*")[0]
        assert "<script>alert" not in out and "<img src=x" not in out and "<b>" not in body and "<u>" not in body
    assert "default-src 'none'" in out


def test_project_name_is_escaped(con):
    con.ws.save_settings({"name": "<script>x</script>"})
    assert "<script>x" not in cards.html_for(con, cards.validate(con, card()), "1x1")


@pytest.mark.parametrize("given", [
    card("nope"), card(quote=""), card(quote="x" * 321), card(quote="ok", colour="red"), card(quote=["a"]),
    card("screenshot", title="t", image_id="/etc/passwd"), card("screenshot", title="t", image_id=999),
    card("screenshot", title="t", image_id=True), card("checklist", title="t", items=[]), card("checklist", title="t", items=["a"] * 9),
    card("number", number="1", label="l"), card("carousel", title="t", pages=[{"heading": ""}]),
    {"template": "quote", "fields": {"quote": "ok"}, "sizes": ["2x2"]}, {"template": "quote", "fields": {"quote": "ok"}, "path": "/x"},
])
def test_card_input_is_checked(con, given):
    with pytest.raises(Invalid):
        cards.validate(con, given)


def test_pictures_go_inside_the_page(con, shot):
    out = cards.html_for(con, cards.validate(con, card("screenshot", title="t", image_id=shot)), "4x5")
    assert "data:image/" in out and "file:" not in out and str(con.ws.files) not in out


def test_text_on_the_accent_colour_is_readable():
    assert page.on("#ffffff") == "#0d1017" and page.on("#101820") == "#ffffff" and page.on("#7FB069") == "#0d1017"


def test_browser_is_shut_off_from_the_network(tmp_path):
    args = chrome.args("chrome", tmp_path)
    assert "--host-resolver-rules=MAP * ~NOTFOUND" in args and "--proxy-server=127.0.0.1:9" in args
    assert "--remote-debugging-pipe" in args and not any(a.startswith("--remote-debugging-port") for a in args)
    assert f"--user-data-dir={tmp_path}" in args and "--no-sandbox" not in args and "--allow-file-access-from-files" not in args


def test_no_browser_says_what_to_do(monkeypatch):
    monkeypatch.setenv("SOONFEED_CHROME", "/nowhere/chrome")
    assert chrome.find() is None
    with pytest.raises(chrome.BrowserError, match="Install Google Chrome"), chrome.Browser():
        pass


@needs_chrome
def test_real_page_reaches_no_server_and_reads_no_file(tmp_path):
    hits = []

    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            hits.append(self.path)
            self.send_response(200)
            self.end_headers()

        def log_message(self, *a):
            pass

    server = http.server.HTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    secret = tmp_path / "secret.png"
    secret.write_bytes(png())
    url = f"http://127.0.0.1:{server.server_port}"
    body = f'<img id="f" src="{secret.as_uri()}"><img src="{url}/img">'
    try:
        with chrome.Browser() as b:
            b.open(page.document(body, size="1x1", color="#336699"), 1080, 1080)
            assert b.eval("document.getElementById('f').naturalWidth") == 0
            assert b.eval(f"fetch('{url}/fetch').then(() => 'reached', () => 'blocked')") == "blocked"
            folder = b.dir
        assert hits == [] and not folder.exists()
    finally:
        server.shutdown()
        server.server_close()


@needs_chrome
def test_real_card_fits_or_is_refused(con):
    made = cards.render(con, card("checklist", title="What it does", items=["Opens fast", "Works offline"]) | {"sizes": ["1x1", "16x9"]})
    sizes = [(a["width"], a["height"], a["ai_made"]) for a in (library.get(con, i) for i in made["assets"])]
    assert sizes == [(1080, 1080, False), (1920, 1080, False)]
    before = len(library.search(con))
    with pytest.raises(Invalid, match="Too much text"):
        cards.render(con, card("checklist", title="W" * 110, items=["word " * 21] * 8) | {"sizes": ["16x9", "1x1"]})
    with pytest.raises(Invalid, match="Too much text"):
        cards.render(con, card(quote="W" * 300))
    assert len(library.search(con)) == before


# ---------------------------------------------------------------- the picture service

@pytest.fixture
def service(con, monkeypatch):
    """A fake picture service. `service.reply` is what it answers."""
    class Fake:
        calls: list = []
        reply = staticmethod(lambda request: httpx.Response(200, json={"data": [{"b64_json": base64.b64encode(png()).decode()}]}))

    fake = Fake()
    fake.calls = []

    def handle(request):
        fake.calls.append(request)
        return fake.reply(request)

    monkeypatch.setattr(images, "TRANSPORT", httpx.MockTransport(handle))
    monkeypatch.setenv("SOONFEED_TEST_KEY", KEY)
    images.save_settings({"provider": "openai", "key_env": "SOONFEED_TEST_KEY", "price_usd": 0.4, "cap_usd": 1.0})
    return fake


def make(con, **more):
    jid = jobs.create(con, "picture", {"prompt": "a desk at dawn", "ok_usd": 0.4} | more)
    return jobs.run_now(con, jid)


def test_off_by_default(con):
    jobs.load_kinds()
    assert images.status()["ready"] is False
    with pytest.raises(Invalid, match="by hand"):
        jobs.create(con, "picture", {"prompt": "a desk", "ok_usd": 1})


def test_cost_must_be_confirmed_and_the_cap_holds(con, service):
    jobs.load_kinds()
    with pytest.raises(Invalid, match="Confirm the cost"):
        jobs.create(con, "picture", {"prompt": "a desk", "ok_usd": 0.1})
    for _ in range(2):
        done = make(con)
        assert done["status"] == "done", done["error"]
    a = library.get(con, done["result"]["assets"][0])
    assert a["ai_made"] and a["prompt"] == "a desk at dawn"
    assert images.spent() == 0.8
    with pytest.raises(Invalid, match="cap"):
        make(con)
    assert len(service.calls) == 2
    with pytest.raises(Invalid, match="cap"):
        images._reserve(0.4, 1.0, "m")


def test_refused_request_is_not_counted_but_a_doubtful_one_is(con, service):
    jobs.load_kinds()
    service.reply = lambda r: httpx.Response(400, json={"error": "no"})
    assert make(con)["status"] == "error" and images.spent() == 0
    service.reply = lambda r: httpx.Response(200, json={"unexpected": 1})
    assert make(con)["status"] == "error" and images.spent() == 0.4


def test_a_picture_that_was_made_but_not_fetched_stays_counted(con, service):
    jobs.load_kinds()

    def reply(r):
        if r.method == "POST":
            return httpx.Response(200, json={"data": [{"url": "https://pictures.example.com/1.png"}]})
        raise httpx.ConnectError("no such host")
    service.reply = reply
    for n in (1, 2):
        done = make(con)
        assert done["status"] == "error" and "counts" in done["error"] and images.spent() == round(0.4 * n, 2)
    with pytest.raises(Invalid, match="cap"):
        make(con)
    assert [r.method for r in service.calls] == ["POST", "GET"] * 2


@pytest.mark.parametrize("why", [httpx.ConnectError, httpx.ConnectTimeout])
def test_a_request_that_never_got_there_is_not_counted(con, service, why):
    jobs.load_kinds()

    def reply(r):
        raise why("nobody there")
    service.reply = reply
    assert make(con)["status"] == "error" and images.spent() == 0
    service.reply = lambda r: (_ for _ in ()).throw(httpx.ReadTimeout("no answer"))
    assert make(con)["status"] == "error" and images.spent() == 0.4


@pytest.mark.parametrize("step", ["_key", "_reserve"])
def test_cancel_never_leaves_a_picture_counted_that_was_not_asked_for(con, service, monkeypatch, step):
    jobs.load_kinds()
    jid = jobs.create(con, "picture", {"prompt": "a desk at dawn", "ok_usd": 0.4})
    real = getattr(images, step)
    monkeypatch.setattr(images, step, lambda *a: jobs.cancel(con, jid) and real(*a))
    assert jobs.run_now(con, jid)["status"] == "cancelled"
    assert images.spent() == 0.4 * len(service.calls)


def test_make_without_a_service_says_how_to_do_it_by_hand(con, capsys):
    from soonfeed.cli import main
    for more in ([], ["--yes"]):
        assert main(["picture", "acorn", "make", "a desk", *more]) == 1
        said = capsys.readouterr()
        assert said.out == "" and "No picture service is set up" in said.err and "$" not in said.err and "--yes" not in said.err
        assert "soonfeed picture acorn prompt" in said.err and "soonfeed picture acorn add" in said.err


def test_make_with_a_service_shows_the_estimate_first(con, service, capsys):
    from soonfeed.cli import main
    assert main(["picture", "acorn", "make", "a desk"]) == 0
    got = json.loads(capsys.readouterr().out)
    assert got["cost_estimate_usd"] == 0.4 and "--yes" in got["next"] and service.calls == []


def test_the_key_never_shows(con, service, caplog, home):
    jobs.load_kinds()
    caplog.set_level(logging.DEBUG)
    service.reply = lambda r: httpx.Response(401, text="x" * 280 + f" bad key {r.headers['authorization']}")
    done = make(con)
    assert done["status"] == "error" and "401" in done["error"] and KEY[:8] not in done["error"]
    service.reply = lambda r: (_ for _ in ()).throw(httpx.ConnectError(f"failed with {KEY}"))
    assert KEY not in make(con)["error"]
    assert KEY not in caplog.text and KEY not in json.dumps(images.status())
    for f in home.rglob("*"):
        if f.is_file():
            assert KEY.encode() not in f.read_bytes(), f


def test_gemini_sends_the_key_in_a_header(con, service):
    jobs.load_kinds()
    images.save_settings({"provider": "gemini", "price_usd": 0.4})
    service.reply = lambda r: httpx.Response(200, json={"candidates": [{"content": {"parts": [{"inlineData": {"data": base64.b64encode(png()).decode()}}]}}]})
    assert make(con, shape="16:9")["status"] == "done"
    sent = service.calls[0]
    assert sent.headers["x-goog-api-key"] == KEY and KEY not in str(sent.url) and sent.url.host == "generativelanguage.googleapis.com"


@pytest.mark.parametrize("changes", [
    {"key_env": "sk-live-abc"}, {"base_url": "http://example.com/v1"}, {"base_url": "https://u:p@example.com"}, {"cap_usd": -1},
    {"model": "../x"}, {"provider": "other"}, {"nope": 1},
])
def test_bad_settings_are_refused_without_repeating_a_key(service, changes):
    with pytest.raises(Invalid) as err:
        images.save_settings(changes)
    assert "sk-live-abc" not in str(err.value)


def test_by_hand_is_kept_as_ai_made(con):
    a = images.keep(con, png(), prompt="a quiet desk", description="", source="by hand")
    assert a["ai_made"] and a["prompt"] == "a quiet desk"
    with pytest.raises(Invalid):
        images.keep(con, b"<svg/>", prompt="p", description="", source="by hand")
    prompt = images.build_prompt(con.ws, "a desk", "4:5")
    assert "4:5" in prompt and con.ws.settings["color"] in prompt and "No text" in prompt


def test_routes(client, ws, picture):
    got = client.get("/api/p/acorn/make/options").json()
    assert got["picture"]["ready"] is False and got["audio"] == []
    r = client.post("/api/p/acorn/make/preview", json={"card": card(quote="<script>x</script>"), "size": "9x16"})
    assert r.status_code == 200 and r.json()["width"] == 1080 and "<script>x" not in r.json()["html"]
    assert client.post("/api/p/acorn/make/preview", json={"card": card(quote="")}).status_code == 422
    r = client.post("/api/p/acorn/make/by-hand", files={"file": ("x.png", png())}, data={"prompt": "p"})
    assert r.status_code == 201 and r.json()["ai_made"]
    r = client.post("/api/p/acorn/make/audio", files={"file": ("../../bed.mp3", b"abc")})
    assert r.status_code == 201 and r.json()["name"] == "bed.mp3" and (ws.files / "audio" / "bed.mp3").exists()
    assert client.post("/api/p/acorn/make/audio", files={"file": ("bed.mp3", b"zz")}).json()["name"] == "bed-2.mp3"
    assert client.post("/api/p/acorn/make/audio", files={"file": ("a.m3u8", b"zz")}).status_code == 422


