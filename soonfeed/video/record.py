"""Record a web app running on this computer: follow the person's steps with a drawn cursor, save the clip and what was clicked.

The recording browser has its own throwaway profile and reaches the network only through the proxy below, which opens a
connection for this computer's own names (and the ones the steps file lists under `allow_hosts`) and for nothing else, so
redirects, pictures, scripts and sockets are all held to the same rule. LinkedIn and X are never reached.
"""

from __future__ import annotations

import ipaddress
import json
import math
import select
import shutil
import socket
import socketserver
import subprocess
import tempfile
import threading
import time
from functools import partial
from pathlib import Path
from urllib.parse import urljoin, urlsplit

from .. import db, library
from ..posts import Invalid
from .chrome import Browser, BrowserError, record_args

FPS = 30
NEVER = ("linkedin.com", "licdn.com", "lnkd.in", "x.com", "twitter.com", "twimg.com", "t.co")
MAX_SECONDS = 180
BROWSER_OWN = ("accounts.google.com", "clients2.google.com", "content-autofill.googleapis.com", "optimizationguide-pa.googleapis.com",
               "www.google.com", "www.gstatic.com")  # the browser's own calls: refused too, but not worth a note
STEPS = {"open": ("url",), "click": ("selector", "label"), "hover": ("selector", "label"), "type": ("text", "selector", "label"),
         "press": ("key",), "scroll": ("by", "selector", "label"), "wait": ("seconds", "selector", "label")}
KEYS = {"Enter": 13, "Tab": 9, "Escape": 27, "Backspace": 8, "Delete": 46, "Space": 32, "ArrowUp": 38, "ArrowDown": 40, "ArrowLeft": 37,
        "ArrowRight": 39, "PageUp": 33, "PageDown": 34, "Home": 36, "End": 35}
MODIFIERS = {"Alt": 1, "Control": 2, "Meta": 4, "Shift": 8}


class RecordError(RuntimeError):
    """The message is fit for people."""


# ---------------------------------------------------------------- which hosts

def _name(host: str) -> str:
    return (host or "").lower().strip("[]").rstrip(".")


def is_local(host: str) -> bool:
    h = _name(host)
    return h in ("localhost", "127.0.0.1", "::1") or h.endswith((".localhost", ".test"))


def is_never(host: str) -> bool:
    h = _name(host)
    return any(h == d or h.endswith("." + d) for d in NEVER)


def allowed(host: str, extra: tuple[str, ...] = ()) -> bool:
    return not is_never(host) and (is_local(host) or _name(host) in extra)


def resolve(host: str, port: int) -> list[tuple]:
    """Where an allowed name leads. This computer's names never lead to the outside."""
    h = _name(host)
    if h == "::1":
        return [(socket.AF_INET6, ("::1", port))]
    if h == "127.0.0.1":
        return [(socket.AF_INET, ("127.0.0.1", port))]
    if h == "localhost" or h.endswith(".localhost"):
        return [(socket.AF_INET, ("127.0.0.1", port)), (socket.AF_INET6, ("::1", port))]
    found = [(f, addr) for f, _, _, _, addr in socket.getaddrinfo(h, port, type=socket.SOCK_STREAM)]
    if h.endswith(".test"):
        ips = [(f, a, ipaddress.ip_address(a[0].split("%")[0])) for f, a in found]
        found = [(f, a) for f, a, ip in ips if ip.is_loopback]
    return found


# ---------------------------------------------------------------- the proxy

class _Handler(socketserver.BaseRequestHandler):
    def handle(self) -> None:
        client, up = self.request, None
        try:
            client.settimeout(30)
            head, rest = _head(client)
            lines = head.decode("latin-1").split("\r\n")
            method, target, _ = lines[0].split(" ", 2)
            if method == "CONNECT":
                url = urlsplit("//" + target)
                port = url.port or 443
            else:
                url = urlsplit(target)
                if url.scheme != "http":
                    return
                port = url.port or 80
            host = url.hostname or ""
            if not allowed(host, self.server.extra):
                self.server.refused.append(_name(host))
                client.sendall(b"HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                return
            up = _connect(host, port)
            if up is None:
                client.sendall(b"HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                return
            if method == "CONNECT":
                client.sendall(b"HTTP/1.1 200 Connection established\r\n\r\n")
                up.sendall(rest)
                _pipe(client, up, both=True)
                return
            # one request to a connection: the next one might name another host, so it has to come in afresh
            fields = [f.split(":", 1) for f in lines[1:] if ":" in f]
            have = {k.strip().lower(): v.strip() for k, v in fields}
            if "transfer-encoding" in have:
                return
            keep = [f"{k}:{v}" for k, v in fields if k.strip().lower() not in ("host", "connection", "proxy-connection", "keep-alive")]
            path = (url.path or "/") + (f"?{url.query}" if url.query else "")
            up.sendall("\r\n".join([f"{method} {path} HTTP/1.1", f"Host: {url.netloc}", *keep, "Connection: close", "", ""]).encode("latin-1"))
            left = int(have.get("content-length") or 0)
            body = rest[:left]
            while True:
                up.sendall(body)
                left -= len(body)
                if left <= 0:
                    break
                body = client.recv(min(left, 65536))
                if not body:
                    return
            answer, more = _head(up)
            lines = [x for x in answer.decode("latin-1").split("\r\n") if not x.lower().startswith(("connection:", "keep-alive:"))]
            client.sendall("\r\n".join([*lines, "Connection: close", "", ""]).encode("latin-1") + more)
            _pipe(client, up, both=False)
        except (OSError, ValueError):
            pass
        finally:
            if up:
                up.close()


def _head(sock) -> tuple[bytes, bytes]:
    got = b""
    while b"\r\n\r\n" not in got:
        chunk = sock.recv(65536)
        if not chunk or len(got) > 1 << 18:
            raise ValueError("no header")
        got += chunk
    head, rest = got.split(b"\r\n\r\n", 1)
    return head, rest


def _connect(host: str, port: int) -> socket.socket | None:
    try:
        places = resolve(host, port)
    except OSError:
        return None
    for family, addr in places:
        s = socket.socket(family, socket.SOCK_STREAM)
        s.settimeout(15)
        try:
            s.connect(addr)
            s.settimeout(MAX_SECONDS)  # a first visit may have to build the app
            return s
        except OSError:
            s.close()
    return None


def _pipe(client, up, *, both: bool) -> None:
    while True:
        ready = select.select([client, up], [], [], MAX_SECONDS * 2)[0]
        if not ready:
            return
        for s in ready:
            data = s.recv(65536)
            if not data or (s is client and not both):
                return
            (up if s is client else client).sendall(data)


class Proxy(socketserver.ThreadingTCPServer):
    daemon_threads = True
    block_on_close = False

    def __init__(self, extra: tuple[str, ...] = ()):
        super().__init__(("127.0.0.1", 0), _Handler)
        self.extra, self.refused = tuple(_name(h) for h in extra), []

    @property
    def port(self) -> int:
        return self.server_address[1]

    def __enter__(self):
        threading.Thread(target=self.serve_forever, kwargs={"poll_interval": 0.1}, daemon=True).start()
        return self

    def __exit__(self, *exc) -> None:
        self.shutdown()
        self.server_close()


# ---------------------------------------------------------------- the steps file

def _address(value: object, base: str | None) -> str:
    if not isinstance(value, str) or not value.strip():
        raise Invalid("url must be an address like http://localhost:3000")
    url = urljoin(base, value) if base else value
    parts = urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.hostname or parts.username or parts.password:
        raise Invalid(f"url must be an address like http://localhost:3000, without a name or password in it: {value!r}")
    if is_never(parts.hostname):
        raise Invalid("LinkedIn and X are never recorded")
    if not is_local(parts.hostname):
        raise Invalid(f"only an app on this computer can be recorded (localhost, 127.0.0.1, [::1], *.localhost, *.test), not {parts.hostname}")
    return url


def _number(value: object, name: str, low: float, high: float) -> float:
    if not isinstance(value, (int, float)) or isinstance(value, bool) or not low <= value <= high:
        raise Invalid(f"{name} is a number from {low:g} to {high:g}")
    return value


def _strings(value: object, name: str) -> list[str]:
    value = [] if value is None else value
    if not isinstance(value, list) or not all(isinstance(v, str) and v.strip() for v in value):
        raise Invalid(f"{name} is a list of words")
    return value


def validate(given: dict) -> dict:
    """The checked form of a steps file."""
    known = {"url", "width", "height", "steps", "private", "allow_hosts", "description"}
    if not isinstance(given, dict) or set(given) - known:
        raise Invalid(f"a steps file takes {', '.join(sorted(known))}")
    out = {"width": int(_number(given.get("width", 1280), "width", 320, 1920)) // 2 * 2,
           "height": int(_number(given.get("height", 720), "height", 320, 1920)) // 2 * 2,
           "private": _strings(given.get("private"), "private"), "description": str(given.get("description") or "")[:300],
           "allow_hosts": [_name(h) for h in _strings(given.get("allow_hosts"), "allow_hosts")]}
    for h in out["allow_hosts"]:
        if is_never(h):
            raise Invalid("LinkedIn and X are never allowed")
        if any(c in h for c in "*/ @") or (":" in h and h != "::1"):
            raise Invalid(f"allow_hosts takes plain host names like fonts.example.com, not {h!r}")
    steps = given.get("steps")
    if not isinstance(steps, list) or not 1 <= len(steps) <= 100:
        raise Invalid("steps is a list of 1 to 100 steps")
    base = _address(given["url"], None) if given.get("url") else None
    out["url"], out["steps"] = base, []
    for n, step in enumerate(steps, 1):
        do = step.get("do") if isinstance(step, dict) else None
        if do not in STEPS or set(step) - {"do", *STEPS[do]}:
            raise Invalid(f"step {n}: do is one of {', '.join(STEPS)}" + (f", and {do} takes {', '.join(STEPS[do])}" if do in STEPS else ""))
        s = dict(step)
        for key in ("selector", "label", "text", "key"):
            if key in s and (not isinstance(s[key], str) or not s[key] or len(s[key]) > 500):
                raise Invalid(f"step {n}: {key} must be words")
        targets = [k for k in ("selector", "label") if k in s]
        if len(targets) > 1:
            raise Invalid(f"step {n}: give selector or label, not both")
        if do == "open":
            s["url"] = _address(s.get("url"), base)
            base = base or s["url"]
        elif not base:
            raise Invalid("say where to start: url at the top, or an open step first")
        if do in ("click", "hover") and not targets:
            raise Invalid(f"step {n}: {do} needs a selector or a label")
        if do == "type" and "text" not in s:
            raise Invalid(f"step {n}: type needs text")
        if do == "press":
            *mods, key = (s.get("key") or " ").split("+") if s.get("key") != "+" else ["+"]
            if any(m not in MODIFIERS for m in mods) or not (key in KEYS or len(key) == 1):
                raise Invalid(f"step {n}: key is a letter or one of {', '.join(KEYS)}, with {', '.join(MODIFIERS)} before it if wanted")
        if do in ("scroll", "wait"):
            extra = "by" if do == "scroll" else "seconds"
            if (extra in s) == bool(targets):
                raise Invalid(f"step {n}: {do} needs {extra}, or a selector or label")
            if extra in s:
                _number(s[extra], f"step {n}: {extra}", *((-20000, 20000) if do == "scroll" else (0.1, 30)))
        out["steps"].append(s)
    return out


# ---------------------------------------------------------------- inside the page

PAGE = r"""(function (private_, color) {
  if (window.__sf) return;
  var css = private_.map(function (s) { return s + "{filter:blur(max(16px,.6em))!important;transition:none!important}"; }).join("");
  var sheet = null, root = null, arrow = null, ring = null, dialogs = -1;
  function guard(place) {
    if (!css) return;
    if (!sheet) { sheet = new CSSStyleSheet(); sheet.replaceSync(css); }
    try { if (place.adoptedStyleSheets.indexOf(sheet) < 0) place.adoptedStyleSheets = [...place.adoptedStyleSheets, sheet]; }
    catch (e) {} /* it belongs to another frame for now: blur() hides what is in it once it is here */
  }
  /* parts of web components are out of reach of the page's own styles and searches, so each is looked after by itself */
  /* kept on the element, where the scripts of all frames find it: a part can be made in one and moved to another */
  var part = Symbol.for("soonfeed.part"), attach = Element.prototype.attachShadow;
  /* a closed one is made open and only looks closed to the app, so what the browser still calls closed is what we can't see into */
  Element.prototype.attachShadow = function (o) {
    var got, closed = o && o.mode === "closed";
    try { got = attach.call(this, closed ? Object.create(o, {mode: {value: "open"}}) : o); } catch (e) { if (!closed) throw e; got = attach.call(this, o); }
    if (closed) { Object.defineProperty(this, "shadowRoot", {value: null, configurable: true}); Object.defineProperty(got, "mode", {value: "closed"}); }
    if (closed) Object.defineProperty(this, part, {value: got, configurable: true});
    guard(got); return got;
  };
  /* what an event passed inside a closed part is not told outside it, as in any browser */
  function closedAround(x) {
    var all = [];
    for (var r = x && x.getRootNode && x.getRootNode(); r && r.nodeType === 11 && r.host; r = r.host.getRootNode()) if (r.mode === "closed") all.push(r);
    return all;
  }
  var path = Event.prototype.composedPath;
  Event.prototype.composedPath = function () {
    var here = closedAround(this.currentTarget);
    return path.call(this).filter(function (x) { return closedAround(x).every(function (r) { return here.indexOf(r) >= 0; }); });
  };
  function shadow(el) { return el[part] || el.shadowRoot; }
  function places() {
    var all = [document];
    for (var i = 0; css && i < all.length; i++) all[i].querySelectorAll("*").forEach(function (el) { var got = shadow(el); if (got) all.push(got); });
    return all;
  }
  /* everything drawn inside an element, through web components and what is slotted into them */
  function under(el) {
    var all = new Set([el]);
    all.forEach(function (x) {
      [...x.children, ...(shadow(x) ? shadow(x).children : []), ...(x.localName === "slot" ? x.assignedElements() : [])].forEach(function (k) { all.add(k); });
    });
    return [...all];
  }
  function set(el, styles) { for (var k in styles) el.style.setProperty(k, styles[k], "important"); return el; }
  function draw() {
    var ns = "http://www.w3.org/2000/svg";
    root = set(document.createElement("div"), {position: "fixed", inset: "0", width: "100%", height: "100%", margin: "0", padding: "0",
      border: "0", background: "none", overflow: "hidden", "pointer-events": "none", "z-index": "2147483647", display: "block"});
    root.setAttribute("popover", "manual");
    ring = set(document.createElement("div"), {position: "absolute", "border-radius": "50%", border: "3px solid " + color, opacity: "0"});
    arrow = document.createElementNS(ns, "svg");
    arrow.setAttribute("viewBox", "0 0 24 24");
    set(arrow, {position: "absolute", width: "26px", height: "26px", filter: "drop-shadow(0 2px 3px rgba(0,0,0,.35))"});
    var path = document.createElementNS(ns, "path");
    path.setAttribute("d", "M4 2L20.5 12.2L12.6 13.7L9.1 21.2Z");
    path.setAttribute("fill", "#fff"); path.setAttribute("stroke", "#111"); path.setAttribute("stroke-width", "1.4"); path.setAttribute("stroke-linejoin", "round");
    arrow.appendChild(path);
    root.append(ring, arrow);
  }
  function hide(el) {
    if (getComputedStyle(el).display === "contents") set(el, {display: "block"}); /* no box of its own means nothing to blur */
    set(el, {filter: "blur(max(16px,.6em))", transition: "none"});
    return /blur\(/.test(getComputedStyle(el).filter);
  }
  /* how many each selector hid; -1 for a selector that makes no sense, -2 when something could not be hidden */
  function blur() {
    var all = places();
    all.forEach(guard);
    return private_.map(function (selector) {
      var found = [];
      try { all.forEach(function (place) { found.push(...place.querySelectorAll(selector)); }); } catch (e) { return -1; }
      /* the closed list draws an option by itself */
      var each = found.map(function (el) { return el.matches("option,optgroup") && el.closest("select") || el; });
      /* an open dialog or popover is drawn above everything, outside the blur of what holds it */
      each = each.concat(...each.map(function (el) { return under(el).filter(function (x) { return x.matches("dialog[open],[popover],:fullscreen"); }); }));
      return each.map(hide).every(Boolean) ? found.length : -2;
    });
  }
  /* the same for the frames in the page: a problem anywhere counts for the whole */
  function tally() {
    var counts = blur();
    if (css) places().forEach(function (place) {
      place.querySelectorAll("iframe,frame,object,embed").forEach(function (el) {
        var more = null;
        try { more = el.contentWindow.__sf.tally(); } catch (e) { return; } /* of another address: it looks after itself, below */
        counts = counts.map(function (n, i) { return n < 0 ? n : more[i] < 0 ? more[i] : n + more[i]; });
      });
    });
    return counts;
  }
  function deep() { var a = document.activeElement; while (a && shadow(a) && shadow(a).activeElement) a = shadow(a).activeElement; return a; }
  function words(s) { return String(s || "").replace(/\s+/g, " ").trim().toLowerCase(); }
  function seen(el) { var r = el.getBoundingClientRect(), s = getComputedStyle(el); return r.width > 1 && r.height > 1 && s.visibility !== "hidden" && s.opacity !== "0"; }
  window.__sf = {
    tally: tally,
    frame: function (x, y, age) {
      var counts = tally();
      if (!root) draw();
      var open = document.querySelectorAll("dialog[open]").length;
      if (!root.isConnected || open !== dialogs) {
        dialogs = open;
        document.documentElement.appendChild(root);
        try { if (root.matches(":popover-open")) root.hidePopover(); root.showPopover(); } catch (e) {}
      }
      set(arrow, {left: (x - 4) + "px", top: (y - 2) + "px"});
      if (age >= 0 && age < 0.55) {
        var k = age / 0.55, d = 14 + 56 * (1 - Math.pow(1 - k, 3));
        set(ring, {left: (ring.x - d / 2 - 3) + "px", top: (ring.y - d / 2 - 3) + "px", width: d + "px", height: d + "px", opacity: String(1 - k)});
      } else set(ring, {opacity: "0"});
      return {host: location.hostname, scheme: location.protocol, counts: counts};
    },
    ripple: function (x, y) { if (!root) draw(); ring.x = x; ring.y = y; },
    find: function (selector, label) {
      var el = null;
      if (selector) { try { el = [...document.querySelectorAll(selector)].find(seen); } catch (e) { return "bad"; } }
      else {
        var want = words(label);
        var names = function (e) {
          return [e.getAttribute("aria-label"), e.innerText, e.placeholder, e.title, /^(button|submit|reset)$/.test(e.type) ? e.value : "",
                  ...[...(e.labels || [])].map(function (l) { return l.innerText; })].map(words);
        };
        var sets = ["a,button,input,select,textarea,label,summary,[role],[contenteditable],[onclick]", "body *"];
        for (var i = 0; i < sets.length && !el; i++) el = [...document.querySelectorAll(sets[i])].find(function (e) { return names(e).indexOf(want) >= 0 && seen(e); });
        if (!el) el = [...document.querySelectorAll(sets[0])].find(function (e) { return names(e).some(function (n) { return n.indexOf(want) >= 0; }) && seen(e); });
      }
      window.__sf.target = el || null;
      return !!el;
    },
    /* where each scrolling box has to be for the target to be in the middle; the recorder moves them there frame by frame */
    reveal: function () {
      var t = window.__sf.target, r = t.getBoundingClientRect();
      var boxes = [document.scrollingElement];
      for (var p = t.parentElement; p; p = p.parentElement) if (p.scrollHeight > p.clientHeight + 1 || p.scrollWidth > p.clientWidth + 1) boxes.push(p);
      if (r.top >= 8 && r.left >= 0 && r.bottom <= innerHeight - 8 && r.right <= innerWidth) return 0;
      var from = boxes.map(function (b) { return [b.scrollLeft, b.scrollTop]; });
      t.scrollIntoView({block: "center", inline: "nearest", behavior: "instant"});
      var to = boxes.map(function (b) { return [b.scrollLeft, b.scrollTop]; });
      window.__sf.moving = boxes.map(function (b, i) { b.scrollTo({left: from[i][0], top: from[i][1], behavior: "instant"}); return [b, from[i], to[i]]; });
      return Math.max.apply(null, to.map(function (v, i) { return Math.abs(v[1] - from[i][1]) + Math.abs(v[0] - from[i][0]); }));
    },
    scrolled: function (k) {
      window.__sf.moving.forEach(function (m) { m[0].scrollTo({left: m[1][0] + (m[2][0] - m[1][0]) * k, top: m[1][1] + (m[2][1] - m[1][1]) * k, behavior: "instant"}); });
    },
    box: function () { var t = window.__sf.target, r = t && t.isConnected && t.getBoundingClientRect(); return r ? [r.left, r.top, r.width, r.height, innerWidth, innerHeight] : null; },
    field: function () {
      var a = deep();
      if (!a) return "none";
      var hidden = getComputedStyle(a).webkitTextSecurity;
      if ((a.tagName === "INPUT" && a.type === "password") || /password/i.test(a.getAttribute("autocomplete") || "") || (hidden && hidden !== "none")) return "password";
      if (a.tagName === "TEXTAREA" || a.isContentEditable || (a.tagName === "INPUT" && /^(text|search|email|url|tel|number)$/.test(a.type))) return "text";
      if (/^(IFRAME|FRAME|OBJECT|EMBED)$/.test(a.tagName)) { try { return a.contentWindow.__sf.field(); } catch (e) { return "hidden"; } }
      return shadow(a) ? "hidden" : "none";
    }
  };
  /* a recording stays in one tab, and nothing waits for an answer nobody gives */
  window.open = function (url) { if (url) location.href = url; return null; };
  window.alert = function () {}; window.confirm = function () { return false; }; window.prompt = function () { return null; };
  delete window.RTCPeerConnection; delete window.webkitRTCPeerConnection; delete window.WebTransport;
  addEventListener("click", function (e) { var a = e.target.closest && e.target.closest("a[target],area[target]"); if (a) a.target = "_self"; }, true);
  addEventListener("submit", function (e) { if (e.target.target) e.target.target = "_self"; }, true);
  guard(document);
  if (css) new MutationObserver(blur).observe(document, {subtree: true, childList: true, attributes: true, attributeFilter: ["class", "id", "open", "popover"]});
  if (css && window !== top) (function again() { /* before each time a frame is drawn; one that can't hide its private parts is not shown */
    if (blur().indexOf(-2) >= 0) set(document.documentElement, {display: "none"});
    requestAnimationFrame(again);
  })();
})"""


def _ease(k: float) -> float:
    return 4 * k * k * k if k < 0.5 else 1 - (-2 * k + 2) ** 3 / 2


class _Take:
    """One recording. What it drives (pointer, typing, scrolling) advances one frame at a time, so it is smooth however
    long a picture takes to take; waiting goes by the clock, so the app's own movement keeps its real speed."""

    def __init__(self, browser: Browser, proxy: Proxy, plan: dict, folder: Path, color: str, tell):
        self.b, self.proxy, self.plan, self.folder, self.tell = browser, proxy, plan, folder, tell
        self.x, self.y = plan["width"] * 0.55, plan["height"] * 0.6
        self.frames: list[tuple[Path, int]] = []
        self.count, self.clicked, self.moments = 0, None, []
        self.seen, self.looked = [0] * len(plan["private"]), -FPS
        browser.call("Page.enable")
        browser.call("Browser.setDownloadBehavior", {"behavior": "deny"}, browser=True)
        browser.call("Emulation.setDeviceMetricsOverride", {"width": plan["width"], "height": plan["height"], "deviceScaleFactor": 2, "mobile": False})
        browser.call("Page.addScriptToEvaluateOnNewDocument", {"source": f"{PAGE}({json.dumps(plan['private'])}, {json.dumps(color)})"})

    @property
    def now(self) -> float:
        return self.count / FPS

    def js(self, expression: str):
        """Ask the page; while it is changing to the next one, ask again."""
        end = time.monotonic() + 20
        while True:
            try:
                got = self.b.eval(f"window.__sf && document.documentElement ? {{v: {expression}}} : null")
                if got is not None:
                    return got.get("v")
            except BrowserError:
                if time.monotonic() > end:
                    raise
            if time.monotonic() > end:
                raise RecordError("The page did not answer. Is the app still running?")
            self.stay_local()
            time.sleep(0.05)

    def refuse(self, host: str) -> None:
        raise RecordError(f"The app went to {host or 'another address'}, which is not on this computer. Nothing was saved.")

    def stay_local(self) -> None:
        try:
            at = self.b.eval("location.href") or ""
        except BrowserError:
            return
        parts = urlsplit(at)
        if parts.scheme in ("http", "https") and not (is_local(parts.hostname or "") and not is_never(parts.hostname or "")):
            self.refuse(parts.hostname or "")
        if parts.scheme == "chrome-error":
            host = urlsplit(self.b.call("Page.getFrameTree")["frameTree"]["frame"].get("unreachableUrl", "")).hostname
            if host and not (is_local(host) and not is_never(host)):
                self.refuse(host)
            raise RecordError("A page could not be opened. Is the app running?")

    def closed_off(self) -> bool:
        """Whether the page holds a part it closed off while loading: the script inside the page can't see into those."""
        for _ in range(4):
            try:  # one flat list, taken in one go: a nested one breaks on a deep page, and asking about each node is slow and misses what redraws
                got = self.b.call("DOMSnapshot.captureSnapshot", {"computedStyles": []})
                kinds = {kind for doc in got["documents"] for kind in doc["nodes"].get("shadowRootType", {}).get("value", ())}
                return any(got["strings"][kind] == "closed" for kind in kinds)
            except BrowserError:  # the page changed under us
                time.sleep(0.1)
        raise RecordError("The page could not be checked for private parts. Nothing was saved.")

    def look(self) -> None:
        if self.plan["private"] and self.closed_off():
            raise RecordError("A part of this page is closed off, so what is private in it can't be hidden. Nothing was saved.")
        self.looked = self.count

    def frame(self, repeat: int = 1) -> None:
        if self.count + repeat > MAX_SECONDS * FPS:
            raise RecordError(f"A recording is at most {MAX_SECONDS // 60} minutes. Use fewer steps or shorter waits.")
        age = -1 if self.clicked is None else self.now - self.clicked
        state = self.js(f"window.__sf.frame({self.x:.1f}, {self.y:.1f}, {age:.3f})")
        if state["scheme"] not in ("http:", "https:") or not is_local(state["host"]) or is_never(state["host"]):
            self.stay_local()
            self.refuse(state["host"])
        for selector, found in zip(self.plan["private"], state["counts"]):
            if found == -1:
                raise RecordError(f"{selector!r} is not a selector the page understands. Nothing was saved.")
            if found < 0:
                raise RecordError(f"What {selector!r} matches could not be hidden. Nothing was saved.")
        self.seen = [a + b for a, b in zip(self.seen, state["counts"])]
        if self.count - self.looked >= FPS:
            self.look()
        path = self.folder / f"{len(self.frames):06d}.jpg"
        path.write_bytes(self.b.shot("jpeg", 92))
        self.frames.append((path, repeat))
        self.count += repeat

    def hold(self, seconds: float) -> None:
        start, end = time.monotonic(), self.count + max(1, round(seconds * FPS))
        first = self.count
        while self.count < end:
            due = first + int((time.monotonic() - start) * FPS) + 1
            self.frame(max(1, min(due, end) - self.count))

    def animate(self, seconds: float, step) -> None:
        n = max(1, round(seconds * FPS))
        for i in range(1, n + 1):
            step(_ease(i / n))
            self.frame()

    def mouse(self, kind: str, **more) -> None:
        self.b.call("Input.dispatchMouseEvent", {"type": kind, "x": self.x, "y": self.y, **more})

    def open(self, url: str) -> None:
        got = self.b.call("Page.navigate", {"url": url}, timeout=MAX_SECONDS + 20)  # as long as the proxy waits, and a little more
        if got.get("errorText"):
            self.stay_local()
            raise RecordError(f"Could not open {url} ({got['errorText']}). Is the app running?")
        end = time.monotonic() + 30
        while True:
            try:
                if self.b.eval("document.readyState") == "complete":
                    break
            except BrowserError:
                pass
            if time.monotonic() > end:
                break
            time.sleep(0.05)
        self.stay_local()
        self.clicked = None
        self.js("document.fonts.ready.then(function () { return true; })")
        self.hold(0.8)

    def find(self, step: dict, n: int) -> None:
        sel, label = step.get("selector"), step.get("label")
        expr = f"window.__sf.find({json.dumps(sel)}, {json.dumps(label)})"
        end = time.monotonic() + 8
        while (found := self.js(expr)) is not True:
            if found == "bad":
                raise RecordError(f"Step {n}: {sel!r} is not a selector the page understands.")
            if time.monotonic() > end:
                raise RecordError(f"Step {n} ({step['do']}): nothing on the page matches {sel or label!r}.")
            self.hold(0.1)
        far = self.js("window.__sf.reveal()")
        if far:
            self.animate(min(1.2, 0.35 + far / 1500), lambda k: self.js(f"window.__sf.scrolled({k:.4f})"))

    def point(self) -> list[float]:
        """Move the pointer to the middle of the target; its box as parts of the picture."""
        box = self.js("window.__sf.box()")
        if not box:
            raise RecordError("What the step points at left the page.")
        left, top, w, h, vw, vh = box
        x0, y0, x1, y1 = max(0, left), max(0, top), min(vw, left + w), min(vh, top + h)
        if x1 <= x0 or y1 <= y0:
            raise RecordError("What the step points at is off the screen.")
        sx, sy, tx, ty = self.x, self.y, (x0 + x1) / 2, (y0 + y1) / 2

        def move(k: float) -> None:
            self.x, self.y = sx + (tx - sx) * k, sy + (ty - sy) * k
            self.mouse("mouseMoved")
        self.animate(min(1.0, 0.3 + math.dist((sx, sy), (tx, ty)) / 1600), move)
        return [round(x0 / vw, 4), round(y0 / vh, 4), round((x1 - x0) / vw, 4), round((y1 - y0) / vh, 4)]

    def moment(self, box: list[float], click: bool) -> None:
        self.moments.append({"at": round(self.now, 2), "box": box, "click": click})

    def click(self) -> None:
        box = self.point()
        self.moment(box, True)
        self.js(f"window.__sf.ripple({self.x:.1f}, {self.y:.1f})")
        self.clicked = self.now
        self.mouse("mousePressed", button="left", clickCount=1)
        self.frame(3)
        self.mouse("mouseReleased", button="left", clickCount=1)
        self.hold(0.7)

    def key(self, key: str, mods: int = 0) -> None:
        code = KEYS.get(key) or (ord(key.upper()) if key.isascii() and key.isalnum() else 0)
        text = "" if mods & ~MODIFIERS["Shift"] else {"Enter": "\r", "Space": " "}.get(key, key if len(key) == 1 else "")
        name = " " if key == "Space" else key
        base = {"key": name, "modifiers": mods, "windowsVirtualKeyCode": code, "nativeVirtualKeyCode": code}
        self.b.call("Input.dispatchKeyEvent", base | {"type": "keyDown" if text else "rawKeyDown"} | ({"text": text, "unmodifiedText": text} if text else {}))
        self.b.call("Input.dispatchKeyEvent", base | {"type": "keyUp"})

    def type(self, text: str, n: int) -> None:
        for i, ch in enumerate(text):
            kind = self.js("window.__sf.field()")
            if kind == "password":
                raise RecordError(f"Step {n}: that is a password field, and passwords are never typed. Sign in another way, or use demo data.")
            if kind != "text" and not (i and ch in "\n\t"):
                raise RecordError(f"Step {n}: no text field has the cursor. Give the step a selector or label of the field.")
            self.key("Enter" if ch == "\n" else "Tab" if ch == "\t" else ch)
            self.frame(2 if ch != " " else 4 if i % 3 else 3)

    def step(self, step: dict, n: int) -> None:
        self.tell(f"Step {n} of {len(self.plan['steps'])}: {step['do']}")
        do = step["do"]
        aimed = "selector" in step or "label" in step
        if do == "open":
            self.open(step["url"])
            return
        if aimed:
            self.find(step, n)
        if do == "click":
            self.click()
        elif do == "hover":
            self.moment(self.point(), False)
            self.hold(1.0)
        elif do == "type":
            if aimed:
                self.click()
            self.type(step["text"], n)
            self.hold(0.6)
        elif do == "press":
            *mods, key = step["key"].split("+") if step["key"] != "+" else ["+"]
            field = self.js("window.__sf.field()")
            writes = (len(key) == 1 or key == "Space") and not set(mods) - {"Shift"}
            if (field == "password" and key not in ("Enter", "Tab", "Escape")) or (writes and (field == "hidden" or self.closed_off())):
                raise RecordError(f"Step {n}: that is, or may be, a password field, and passwords are never typed.")
            self.key(key, sum(MODIFIERS[m] for m in set(mods)))
            self.hold(0.7)
        elif do == "scroll":
            if "by" in step:
                done = [0.0]

                def wheel(k: float) -> None:
                    self.mouse("mouseWheel", deltaX=0, deltaY=step["by"] * k - done[0])
                    done[0] = step["by"] * k
                self.animate(min(2.0, 0.5 + abs(step["by"]) / 900), wheel)
            self.hold(0.6)
        else:  # wait
            self.hold(step.get("seconds", 0.6))
        self.stay_local()

    def run(self) -> None:
        if self.plan["url"] and self.plan["steps"][0]["do"] != "open":
            self.open(self.plan["url"])
        for n, step in enumerate(self.plan["steps"], 1):
            self.step(step, n)
        self.hold(1.2)
        self.stay_local()
        self.look()
        missing = [s for s, found in zip(self.plan["private"], self.seen) if not found]
        if missing:
            raise RecordError(f"Nothing matched the private selector {', '.join(map(repr, missing))}, so it may be showing. Nothing was saved.")


def _encode(frames: list[tuple[Path, int]], out: Path) -> None:
    args = ["ffmpeg", "-y", "-v", "error", "-f", "image2pipe", "-framerate", str(FPS), "-c:v", "mjpeg", "-i", "pipe:0",
            "-vf", "scale=in_range=pc:out_range=tv:out_color_matrix=bt709,format=yuv420p", "-c:v", "libx264", "-preset", "medium", "-crf", "18",
            "-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-movflags", "+faststart", str(out)]
    with tempfile.TemporaryFile() as errors:
        p = subprocess.Popen(args, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=errors)
        try:
            for path, repeat in frames:
                data = path.read_bytes()
                for _ in range(repeat):
                    p.stdin.write(data)
            p.stdin.close()
            p.wait(timeout=600)
        except BrokenPipeError:
            pass
        finally:
            if p.poll() is None:
                p.kill()
                p.wait()
        if p.returncode:
            errors.seek(0)
            raise RecordError(f"ffmpeg could not finish: {errors.read().decode(errors='replace')[-300:]}")


def _save(con, clip: Path, moments: list[dict], description: str) -> tuple[int, Path, Path]:
    """The clip in the library with its moments beside it: both, or neither."""
    dest = library.free_name(con, "recording.mp4")
    focus = dest.with_suffix(".focus.json")
    try:
        with db.tx(con):
            dest.write_bytes(clip.read_bytes())
            focus.write_text(json.dumps(moments), encoding="utf-8")
            aid = library.add(con, dest, description=description, alt_text=description, tags=["recording"], source="soonfeed record")["id"]
    except BaseException:
        dest.unlink(missing_ok=True)
        focus.unlink(missing_ok=True)
        raise
    return aid, dest, focus


def record(con, given: dict, tell=lambda text: None) -> dict:
    plan = validate(given)
    if not (shutil.which("ffmpeg") and shutil.which("ffprobe")):
        raise RecordError("Recording needs ffmpeg. Install it, then try again.")
    color = con.ws.settings["color"]
    with tempfile.TemporaryDirectory(prefix="soonfeed-record-") as tmp, Proxy(plan["allow_hosts"]) as proxy:
        tmp = Path(tmp)
        with Browser(argv=partial(record_args, proxy_port=proxy.port)) as browser:
            take = _Take(browser, proxy, plan, tmp, color, tell)
            take.run()
        tell("Making the video")
        _encode(take.frames, tmp / "clip.mp4")
        host = urlsplit(plan["url"] or plan["steps"][0]["url"]).netloc
        aid, path, focus = _save(con, tmp / "clip.mp4", take.moments, plan["description"] or f"Screen recording of the app at {host}")
        blocked = sorted(set(proxy.refused) - set(BROWSER_OWN))
    notes = [f"Not loaded, because it is not on this computer: {', '.join(blocked)}. List a host under allow_hosts if the app needs it."] if blocked else []
    return {"assets": [aid], "files": [str(path)], "focus": str(focus), "seconds": round(take.count / FPS, 2), "notes": notes}
