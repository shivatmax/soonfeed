import json
import shutil
import socket
import subprocess
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from soonfeed import cli, library
from soonfeed.posts import Invalid
from soonfeed.video import chrome, record

needs_tools = pytest.mark.skipif(not (chrome.find() and shutil.which("ffmpeg") and shutil.which("ffprobe")), reason="needs Chrome and ffmpeg")


class Site:
    """A tiny web app on a free port that remembers what was asked of it."""

    def __init__(self):
        site = self
        self.hits, self.pages = [], {}

        class H(BaseHTTPRequestHandler):
            def do_GET(self):
                site.hits.append((self.headers["Host"], self.path))
                got = site.pages.get(self.path, "")
                if isinstance(got, tuple):
                    self.send_response(302)
                    self.send_header("Location", got[0])
                    self.end_headers()
                    return
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(got.encode())))
                self.end_headers()
                self.wfile.write(got.encode())

            def log_message(self, *a):
                pass
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), H)
        self.port = self.server.server_address[1]
        threading.Thread(target=self.server.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True).start()


@pytest.fixture
def sites():
    made = [Site(), Site()]
    yield made
    for s in made:
        s.server.shutdown()
        s.server.server_close()


@pytest.fixture
def outside(sites, monkeypatch):
    """A second site that every other name leads to: if the rule let one through, it would be reached."""
    real = record.resolve
    monkeypatch.setattr(record, "resolve", lambda host, port: real(host, port) if record.is_local(host) else [(socket.AF_INET, ("127.0.0.1", sites[1].port))])
    return sites[1]


@pytest.mark.parametrize("host", ["localhost", "LOCALHOST.", "127.0.0.1", "[::1]", "app.localhost", "acorn.test", "a.b.test"])
def test_this_computer(host):
    assert record.allowed(host)


@pytest.mark.parametrize("host", ["localhost.example.com", "notlocalhost", "127.0.0.1.example.com", "127.0.0.2", "0.0.0.0", "192.168.1.4",
                                  "example.com", "acorn.test.example.com", "mytest", "", "linkedin.com", "www.linkedin.com", "x.com", "api.x.com"])
def test_not_this_computer(host):
    assert not record.allowed(host)


def test_a_listed_host_is_allowed_but_never_linkedin_or_x():
    assert record.allowed("fonts.example.com", ("fonts.example.com",)) and not record.allowed("sub.fonts.example.com", ("fonts.example.com",))
    assert not record.allowed("www.linkedin.com", ("www.linkedin.com",)) and not record.allowed("x.com", ("x.com",))


def steps(**more):
    return {"url": "http://localhost:3000/", "steps": [{"do": "wait", "seconds": 1}]} | more


@pytest.mark.parametrize("bad", [
    steps(url="http://example.com/"), steps(url="http://localhost.example.com/"), steps(url="file:///etc/passwd"),
    steps(url="http://alex:secret@localhost/"), steps(url="https://www.linkedin.com/feed"), steps(allow_hosts=["x.com"]),
    steps(allow_hosts=["*.example.com"]), steps(allow_hosts=["pbs.twimg.com."]), steps(steps=[]), steps(steps=[{"do": "eval"}]),
    steps(steps=[{"do": "open", "url": "//example.com/a"}]), steps(steps=[{"do": "click"}]), steps(steps=[{"do": "type", "selector": "a"}]),
    steps(steps=[{"do": "press", "key": "Hyper+K"}]), steps(steps=[{"do": "scroll"}]), steps(extra=1), steps(width=5000),
    {"steps": [{"do": "wait", "seconds": 1}]},
])
def test_bad_steps_are_refused(bad):
    with pytest.raises(Invalid):
        record.validate(bad)


def test_a_path_is_opened_on_the_same_app():
    got = record.validate(steps(steps=[{"do": "open", "url": "/settings"}, {"do": "press", "key": "Meta+K"}]))
    assert got["steps"][0]["url"] == "http://localhost:3000/settings" and (got["width"], got["height"]) == (1280, 720)


def ask(proxy, request: str) -> bytes:
    with socket.create_connection(("127.0.0.1", proxy.port), timeout=5) as s:
        s.sendall(request.encode())
        got = b""
        while chunk := s.recv(65536):
            got += chunk
        return got


def test_the_proxy_opens_this_computer_only(sites, outside):
    app = sites[0]
    app.pages["/"] = "hello"
    with record.Proxy() as proxy:
        ok = ask(proxy, f"GET http://localhost:{app.port}/ HTTP/1.1\r\nHost: evil.example\r\n\r\n")
        assert ok.endswith(b"hello") and app.hits == [(f"localhost:{app.port}", "/")]  # the address decides, not the Host header
        for target in ("GET http://evil.example/ HTTP/1.1", "GET http://localhost.example.com/ HTTP/1.1", "CONNECT evil.example:443 HTTP/1.1",
                       "CONNECT www.linkedin.com:443 HTTP/1.1"):
            assert ask(proxy, f"{target}\r\n\r\n").startswith(b"HTTP/1.1 403")
        # a second request slipped onto the same connection goes nowhere
        ask(proxy, f"GET http://localhost:{app.port}/ HTTP/1.1\r\n\r\nGET http://evil.example/two HTTP/1.1\r\n\r\n")
    assert outside.hits == [] and "evil.example" in proxy.refused and "localhost.example.com" in proxy.refused


def test_a_listed_host_goes_through(outside):
    outside.pages["/f"] = "font"
    with record.Proxy(("fonts.example.com",)) as proxy:
        assert ask(proxy, "GET http://fonts.example.com/f HTTP/1.1\r\n\r\n").endswith(b"font")


def test_a_test_name_never_leads_outside(monkeypatch):
    monkeypatch.setattr(socket, "getaddrinfo", lambda *a, **k: [(socket.AF_INET, 1, 6, "", ("93.184.216.34", 80)), (socket.AF_INET, 1, 6, "", ("127.0.0.1", 80))])
    assert [a[0] for _, a in record.resolve("acorn.test", 80)] == ["127.0.0.1"]


def test_a_test_name_on_another_machine_is_not_this_computer(monkeypatch):
    monkeypatch.setattr(socket, "getaddrinfo", lambda *a, **k: [(socket.AF_INET, 1, 6, "", ("192.168.1.4", 80))])
    assert record.resolve("acorn.test", 80) == []


def test_a_slow_first_answer_is_waited_for(monkeypatch):
    with socket.create_server(("127.0.0.1", 0)) as s:
        up = record._connect("127.0.0.1", s.getsockname()[1])
        assert up.gettimeout() >= 60
        up.close()


def test_the_drawing_browser_args_still_cut_the_network(tmp_path):
    drawing = chrome.args("chrome", tmp_path)
    assert "--host-resolver-rules=MAP * ~NOTFOUND" in drawing and "--proxy-server=127.0.0.1:9" in drawing
    recording = chrome.record_args("chrome", tmp_path, 1234)
    assert "--proxy-server=http://127.0.0.1:1234" in recording and "--proxy-bypass-list=<-loopback>" in recording
    assert not any(a.startswith("--remote-debugging-port") for a in recording)


@pytest.mark.skipif(not chrome.find(), reason="needs Chrome")
def test_the_drawing_browser_reaches_nothing(sites):
    app = sites[0]
    with chrome.Browser() as b:
        b.open(f"<img src='http://127.0.0.1:{app.port}/a'><img src='http://localhost:{app.port}/b'><script>window.ready=function(){{}}</script>", 320, 320)
    assert app.hits == []


APP = """<!doctype html><meta charset=utf-8><body style="font:20px sans-serif;margin:20px">
<p class=mail style="font-size:40px">alex@example.com</p><input id=note placeholder="Write a note"> <input id=pw type=password>
<p><button onclick="document.querySelector('#out').textContent=document.querySelector('#note').value">Add</button> <span id=out></span></p>"""


def plan(app, *do, **more):
    return {"url": f"http://localhost:{app.port}/", "width": 320, "height": 320, "steps": list(do)} | more


def nothing_saved(con):
    return library.search(con) == [] and list(con.ws.files.glob("*")) == []


@needs_tools
def test_a_recording(con, sites, outside):
    app = sites[0]
    app.pages["/"] = APP + f"<img src='http://localhost.example.com:{app.port}/x'><img src='http://evil.example/y'>"
    got = record.record(con, plan(app, {"do": "type", "selector": "#note", "text": "Milk"}, {"do": "click", "label": "Add"}, private=[".mail"]))
    clip = library.file_of(con, got["assets"][0])
    moments = json.loads(clip.with_suffix(".focus.json").read_text())
    assert [m["click"] for m in moments] == [True, True] and 0 < moments[0]["at"] < moments[1]["at"] < got["seconds"]
    assert all(set(m) == {"at", "box", "click"} and len(m["box"]) == 4 and all(0 <= v <= 1 for v in m["box"]) for m in moments)
    a = library.get(con, got["assets"][0])
    assert (a["kind"], a["width"], a["height"]) == ("video", 640, 640) and abs(a["duration_s"] - got["seconds"]) < 0.1
    assert outside.hits == [] and "evil.example" in got["notes"][0] and "localhost.example.com" in got["notes"][0]
    assert not any(path in ("/x", "/y") for _, path in app.hits)
    # the private line is a smear: hardly any hard edge left in it, though it was large black words
    frame = clip.with_suffix(".png")
    subprocess.run(["ffmpeg", "-v", "error", "-i", str(clip), "-frames:v", "1", str(frame)], check=True)
    from PIL import Image
    with Image.open(frame) as im:
        line = im.convert("L").crop((40, 40, 600, 160))
        pixels, w = line.tobytes(), line.width
    assert max(abs(pixels[i] - pixels[i - 1]) for i in range(1, len(pixels)) if i % w) < 30


BIG = "<b class=p style='font:900 60px sans-serif;display:block'>SECRET</b>"
DIALOG = "<dialog id=d style='margin:0;max-height:none;border:0;padding:0;font:900 60px sans-serif'>SECRET</dialog>"
HOST = "<div id=h></div><script>const r=document.querySelector('#h').attachShadow({mode:'MODE'});r.innerHTML=`" + BIG + "`</script>"


def readable(clip, tmp_path) -> bool:
    """Sharp edges at the top of the last picture, where the private words are."""
    from PIL import Image
    frame = tmp_path / "f.png"
    subprocess.run(["ffmpeg", "-v", "error", "-sseof", "-0.2", "-i", str(clip), "-frames:v", "1", str(frame)], check=True)
    with Image.open(frame) as im:
        top = im.convert("L").crop((0, 0, 640, 200))
    pixels, w = top.tobytes(), top.width
    return max(abs(pixels[i] - pixels[i - 1]) for i in range(1, len(pixels)) if i % w) >= 30


@needs_tools
@pytest.mark.parametrize("page", [
    HOST.replace("MODE", "open"), HOST.replace("MODE", "closed"),
    f"<div><template shadowrootmode=open>{BIG}</template></div>",
    "<div class=p style='display:contents;font:900 60px sans-serif'>SECRET</div>",
    "<div class=p style='display:contents;font:900 60px sans-serif'><i style='display:contents'>SECRET</i></div>",
    f"<iframe srcdoc=\"{BIG}\" style='border:0;width:300px;height:100px'></iframe>",
    f"<div class=p><dialog id=d style='margin:0;border:0;padding:0'>{BIG.replace('class=p', '')}</dialog></div><script>d.showModal()</script>",
    """<div id=h class=p></div><script>const r=h.attachShadow({mode:'MODE'});r.innerHTML=`<div>DIALOG</div>`;r.querySelector('dialog').showModal()</script>"""
    .replace("MODE", "closed").replace("DIALOG", DIALOG),
    f"<div id=h class=p></div><script>const r=h.attachShadow({{mode:'open'}});r.innerHTML=`{DIALOG.replace('<dialog', '<div popover')}`;r.firstChild.showPopover()</script>",
    f"""<div id=h>{DIALOG}</div><script>h.attachShadow({{mode:'open'}}).innerHTML='<div class=p><slot></slot></div>';d.showModal()</script>""",
    "<select style='font:900 60px sans-serif;border:0;appearance:none'><option class=p>SECRET</select>",
    f"<iframe srcdoc=\"<div class=p>{DIALOG}</div><script>setTimeout(()=>d.showModal(),900)</script>\" style='border:0;width:300px;height:100px'></iframe>",
    "<style>@keyframes k{from,to{filter:none}}.p{animation:k 1s infinite}</style>" + BIG,
], ids=["shadow", "closed shadow", "declared shadow", "contents", "contents in contents", "frame", "dialog",
        "dialog in a component", "popover in a component", "dialog in a slot", "option",
        "later dialog in a frame", "animated"])
def test_private_parts_are_never_readable(con, sites, page, tmp_path):
    app = sites[0]
    app.pages["/"] = f"<!doctype html><meta charset=utf-8><body style='margin:0;background:#fff'>{page}<p class=p style='position:absolute;top:200px'>x</p>"
    got = record.record(con, plan(app, {"do": "wait", "seconds": 0.6}, private=[".p"]))
    assert not readable(library.file_of(con, got["assets"][0]), tmp_path)


@needs_tools
def test_words_that_are_not_private_stay_readable(con, sites, tmp_path):
    sites[0].pages["/"] = f"<body style='margin:0'>{BIG}"
    assert readable(library.file_of(con, record.record(con, plan(sites[0], {"do": "wait", "seconds": 0.2}))["assets"][0]), tmp_path)


@needs_tools
def test_no_password_key_by_key_inside_a_frame(con, sites):
    app = sites[0]
    app.pages["/"] = "<iframe id=f srcdoc='<input type=password autofocus>'></iframe>"
    with pytest.raises(record.RecordError, match="password"):
        record.record(con, plan(app, {"do": "click", "selector": "#f"}, {"do": "press", "key": "Tab"}, {"do": "press", "key": "s"}))
    assert nothing_saved(con)


@needs_tools
def test_a_closed_part_the_page_declares_is_not_recorded(con, sites):
    app = sites[0]
    app.pages["/"] = f"<p class=p>x</p><div><template shadowrootmode=closed>{BIG}</template></div>"
    with pytest.raises(record.RecordError, match="closed off"):
        record.record(con, plan(app, {"do": "wait", "seconds": 0.2}, private=[".p"]))
    app.pages["/"] = ("<p class=p>x</p><div id=h></div><script>h.attachShadow({mode:'closed'}).setHTMLUnsafe("
                      f"`<div><i>a</i><template shadowrootmode=closed>{BIG}</template></div>`)</script>")
    with pytest.raises(record.RecordError, match="closed off"):
        record.record(con, plan(app, {"do": "wait", "seconds": 0.2}, private=[".p"]))
    app.pages["/"] = ("<p class=p>x</p>" + "<i></i>" * 5000 + "<x-a><template shadowrootmode=closed><b>a</b></template></x-a><script>customElements.define('x-a',"
                      "class extends HTMLElement{constructor(){super();const r=this.attachInternals().shadowRoot;"
                      f"setInterval(()=>{{r.innerHTML=`{BIG}`+Math.random()}},16)}}}})</script>")
    with pytest.raises(record.RecordError, match="closed off"):
        record.record(con, plan(app, {"do": "wait", "seconds": 0.2}, private=[".p"]))
    app.pages["/"] = "<div><template shadowrootmode=closed><input type=password autofocus></template></div>"
    with pytest.raises(record.RecordError, match="password"):
        record.record(con, plan(app, {"do": "press", "key": "s"}))
    assert nothing_saved(con)


@needs_tools
def test_a_deep_page_that_never_stops_redrawing_is_recorded(con, sites):
    app = sites[0]
    deep = "<div>" * 400 + "<input id=note>" + "</div>" * 400
    app.pages["/"] = (f"<p class=p>x</p>{deep}<div id=rows></div><div id=h></div><script>const part=h.attachShadow({{mode:'closed'}});setInterval(()=>{{let s='';for(let i=0;i<1000;i++)s+='<div>'+Math.random()+'</div>';"
                      "rows.innerHTML=s;part.innerHTML='<ul>'+s.slice(0,4000)+'</ul>'},16)</script>")
    began = time.monotonic()
    got = record.record(con, plan(app, {"do": "click", "selector": "#note"}, {"do": "press", "key": "s"}, {"do": "wait", "seconds": 1}, private=[".p"]))
    assert got["assets"] and time.monotonic() - began < 60


@needs_tools
@pytest.mark.parametrize("page", [
    "<div id=h></div><script>h.attachShadow({mode:'closed'}).innerHTML='<div>'.repeat(400)+'x'</script>",
    ("<div id=h></div><script>setInterval(()=>{h.innerHTML='<x-c></x-c>'.repeat(300)},16);customElements.define('x-c',class extends HTMLElement{"
    "constructor(){super();this.attachShadow({mode:'closed'}).innerHTML='<b>x</b>'}})</script>")], ids=["deep", "rebuilt"])
def test_closed_parts_a_script_makes_do_not_stop_a_recording(con, sites, page):
    sites[0].pages["/"] = "<p class=p>x</p>" + page
    assert record.record(con, plan(sites[0], {"do": "wait", "seconds": 1}, private=[".p"]))["assets"]


MOVED = ("<div id=box></div><iframe id=f srcdoc='x' style='display:none'></iframe><script>f.onload=()=>{const e=f.contentDocument.createElement('div');"
         "FIRST;const r=e.attachShadow({mode:'closed'});r.innerHTML=`INNER`;LAST;const i=r.querySelector('input');if(i)i.focus()}</script>")


@needs_tools
@pytest.mark.parametrize("first", [True, False])
def test_a_part_made_in_a_frame_and_moved_into_the_page(con, sites, tmp_path, first):
    app = sites[0]
    move = MOVED.replace("FIRST" if first else "LAST", "box.append(e)").replace("LAST" if first else "FIRST", "")
    app.pages["/"] = "<body style='margin:0;background:#fff'>" + move.replace("INNER", BIG) + "<p class=p style='position:absolute;top:200px'>x</p>"
    got = record.record(con, plan(app, {"do": "wait", "seconds": 0.5}, private=[".p"]))
    assert not readable(library.file_of(con, got["assets"][0]), tmp_path)
    app.pages["/"] = move.replace("INNER", "<input type=password>")
    if first:
        with pytest.raises(record.RecordError, match="password"):
            record.record(con, plan(app, {"do": "press", "key": "s"}))


@needs_tools
def test_a_click_inside_a_closed_part_looks_the_same_to_the_app(con, sites):
    app = sites[0]
    app.pages["/"] = ("<div id=h style='width:300px;height:300px'></div><script>const r=h.attachShadow(Object.create({mode:'closed',delegatesFocus:true}));"
                      "r.innerHTML='<button style=\"width:300px;height:300px\">x</button>';let inner='';"
                      "r.addEventListener('click',e=>{inner=e.composedPath()[0].tagName});"
                      "document.addEventListener('click',e=>fetch(`/path-${inner}-${e.composedPath()[0].id}-${e.composedPath().length}-${r.delegatesFocus}`))</script>")
    record.record(con, plan(app, {"do": "click", "selector": "#h"}))
    assert "/path-BUTTON-h-5-true" in [path for _, path in app.hits]


@needs_tools
def test_events_in_parts_of_a_page_that_are_not_shown_still_work(con, sites):
    app = sites[0]
    app.pages["/"] = ("<p>x</p><script>const seen=[];for(const made of ['<a href=/there>x</a>','<form><input name=host></form>']){"
                      "const e=document.createElement('template');e.innerHTML=made;const el=e.content.firstChild;el.remove();"
                      "el.addEventListener('hello',v=>seen.push(v.composedPath().length));el.dispatchEvent(new Event('hello'))}"
                      "fetch('/lengths-'+seen.join('-'))</script>")
    record.record(con, plan(app, {"do": "wait", "seconds": 0.2}))
    assert "/lengths-1-1" in [path for _, path in app.hits]


@needs_tools
def test_the_app_still_sees_its_closed_parts_as_closed(con, sites):
    app = sites[0]
    app.pages["/"] = ("<p class=p>x</p><div id=h></div><script>const r=h.attachShadow({mode:'closed'});r.innerHTML='<b>x</b>';let again='no';"
                      "try{h.attachShadow({mode:'closed'})}catch(e){again=e.name}fetch(`/saw-${h.shadowRoot}-${r.mode}-${again}`)</script>")
    record.record(con, plan(app, {"do": "wait", "seconds": 0.2}, private=[".p"]))
    assert "/saw-null-closed-NotSupportedError" in [path for _, path in app.hits]


@needs_tools
def test_no_password_key_inside_an_object(con, sites):
    app = sites[0]
    app.pages["/pw"] = "<body style='margin:0'><input type=password autofocus style='width:300px;height:100px'>"
    app.pages["/"] = "<object id=o data=/pw type=text/html width=300 height=120></object>"
    with pytest.raises(record.RecordError, match="password"):
        record.record(con, plan(app, {"do": "click", "selector": "#o"}, {"do": "press", "key": "s"}))
    assert nothing_saved(con)


@needs_tools
def test_a_frame_of_another_address_hides_its_own_private_parts(con, sites, tmp_path):
    app = sites[0]
    app.pages["/in"] = f"<body style='margin:0;background:#fff'><div class=p>{DIALOG}</div><script>setTimeout(()=>d.showModal(),900)</script>"
    app.pages["/"] = (f"<!doctype html><body style='margin:0'><iframe src='http://127.0.0.1:{app.port}/in' style='border:0;width:300px;height:100px'></iframe>"
                      "<p class=p style='position:absolute;top:200px'>x</p>")
    got = record.record(con, plan(app, {"do": "wait", "seconds": 1}, private=[".p"]))
    assert not readable(library.file_of(con, got["assets"][0]), tmp_path)


@needs_tools
def test_what_is_private_only_inside_a_frame_is_found(con, sites):
    app = sites[0]
    app.pages["/"] = f"<iframe srcdoc=\"{BIG}\"></iframe>"
    assert record.record(con, plan(app, {"do": "wait", "seconds": 0.2}, private=[".p"]))["assets"]


def test_opening_a_page_waits_longer_than_other_calls(monkeypatch):
    asked = {}

    class Fake:
        def call(self, method, params=None, *, browser=False, timeout=None):
            asked[method] = timeout
            return {"errorText": "net::ERR_FAILED"} if method == "Page.navigate" else {}

        def eval(self, expression):
            return "http://localhost/"
    take = record._Take(Fake(), None, {"width": 320, "height": 320, "private": []}, None, "#000", print)
    with pytest.raises(record.RecordError, match="Could not open"):
        take.open("http://localhost/")
    assert asked["Page.navigate"] > record.MAX_SECONDS and asked["Page.enable"] is None


@needs_tools
@pytest.mark.parametrize("where", ["evil.example", "localhost.example.com"])
def test_a_redirect_away_saves_nothing(con, sites, outside, where):
    app = sites[0]
    app.pages["/"] = (f"http://{where}/in",)
    with pytest.raises(record.RecordError, match="not on this computer"):
        record.record(con, plan(app, {"do": "wait", "seconds": 0.2}))
    assert outside.hits == [] and nothing_saved(con)


@needs_tools
def test_a_listed_host_is_never_the_page_itself(con, sites, outside):
    sites[0].pages["/"] = ("http://fonts.example.com/in",)
    with pytest.raises(record.RecordError, match="not on this computer"):
        record.record(con, plan(sites[0], {"do": "wait", "seconds": 0.2}, allow_hosts=["fonts.example.com"]))
    assert nothing_saved(con)


@needs_tools
def test_a_click_that_leaves_saves_nothing(con, sites, outside):
    app = sites[0]
    app.pages["/"] = "<a href='https://www.linkedin.com/feed'>Share</a>"
    with pytest.raises(record.RecordError, match="linkedin.com"):
        record.record(con, plan(app, {"do": "click", "label": "Share"}))
    assert outside.hits == [] and nothing_saved(con)


@needs_tools
@pytest.mark.parametrize("step", [{"do": "type", "selector": "#pw", "text": "secret"}, {"do": "press", "key": "s"}])
def test_nothing_is_typed_into_a_password_field(con, sites, step):
    app = sites[0]
    app.pages["/"] = APP
    first = [{"do": "click", "selector": "#pw"}] if step["do"] == "press" else []
    with pytest.raises(record.RecordError, match="password"):
        record.record(con, plan(app, *first, step))
    assert nothing_saved(con)


@needs_tools
@pytest.mark.parametrize("private,why", [([".emial"], "Nothing matched"), (["p["], "not a selector")])
def test_a_private_selector_that_hides_nothing_saves_nothing(con, sites, private, why):
    app = sites[0]
    app.pages["/"] = APP
    with pytest.raises(record.RecordError, match=why):
        record.record(con, plan(app, {"do": "wait", "seconds": 0.2}, private=private))
    assert nothing_saved(con)


def test_the_command_says_what_is_wrong(ws, tmp_path, capsys):
    f = tmp_path / "steps.json"
    f.write_text(json.dumps(steps(url="https://example.com")))
    assert cli.main(["record", "acorn", str(f)]) == 1 and "on this computer" in capsys.readouterr().err
