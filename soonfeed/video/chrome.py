"""A headless Chrome or Chromium found on this computer, driven over a private pipe (no port, no extra package).

The page it draws is one file in a fresh temporary folder, with a throwaway profile. It cannot reach the network
(names don't resolve, the proxy goes nowhere, and the page's own policy allows only `data:`), and it cannot read
your files: pictures and fonts are put inside the page before it opens.

Recording a web app (`record.py`) is a separate mode: its own `record_args`, its own throwaway profile, and every
request through the recorder's own proxy. Nothing here opens the network for drawing.
"""

from __future__ import annotations

import base64
import json
import os
import select
import shutil
import signal
import tempfile
import time
from pathlib import Path
from typing import Self

NO_BROWSER = ("No Chrome or Chromium was found on this computer. Install Google Chrome, Chromium, Edge or Brave, "
              "or set SOONFEED_CHROME to the browser's program.")
MAC = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Chromium.app/Contents/MacOS/Chromium",
       "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge", "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser"]
NAMES = ["google-chrome-stable", "google-chrome", "chromium", "chromium-browser", "microsoft-edge", "brave-browser", "chrome-headless-shell"]


class BrowserError(RuntimeError):
    """The message is fit for people."""


def find() -> str | None:
    chosen = os.environ.get("SOONFEED_CHROME")
    if chosen:
        return chosen if os.path.isfile(chosen) and os.access(chosen, os.X_OK) else None
    for path in [p for root in ("", str(Path.home())) for p in (root + m for m in MAC)]:
        if os.path.isfile(path):
            return path
    return next((p for n in NAMES if (p := shutil.which(n))), None)


def args(exe: str, profile: Path) -> list[str]:
    return [exe, "--headless=new", "--remote-debugging-pipe", f"--user-data-dir={profile}", "--no-first-run", "--no-default-browser-check",
            "--host-resolver-rules=MAP * ~NOTFOUND", "--proxy-server=127.0.0.1:9", "--proxy-bypass-list=<-loopback>",
            "--disable-background-networking", "--disable-component-update", "--disable-sync", "--disable-extensions",
            "--disable-default-apps", "--disable-breakpad", "--use-mock-keychain", "--password-store=basic", "--mute-audio",
            "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=1", "--font-render-hinting=none",
            "--force-color-profile=srgb", "about:blank"]


def record_args(exe: str, profile: Path, proxy_port: int) -> list[str]:
    """For the recorder only. Every request, loopback too, goes to its proxy, which decides; names are never resolved here."""
    drop = ("--host-resolver-rules", "--proxy-server", "--force-device-scale-factor", "--font-render-hinting")
    return [a for a in args(exe, profile)[:-1] if not a.startswith(drop)] + [
        "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1", f"--proxy-server=http://127.0.0.1:{proxy_port}", "--disable-quic",
        "--force-webrtc-ip-handling-policy=disable_non_proxied_udp", "--disable-features=IsolateOrigins,site-per-process,OptimizationHints",
        "--disable-site-isolation-trials", "about:blank"]


class Browser:
    """`with Browser() as b: b.open(html, width, height); b.eval("..."); png = b.shot()`"""

    def __init__(self, timeout: float = 60, argv=args):
        self.argv = argv
        self.timeout, self.pid, self.session, self._n, self._buf = timeout, None, None, 0, b""
        self._fds: list[int] = []

    def __enter__(self) -> Self:
        exe = find()
        if not exe:
            raise BrowserError(NO_BROWSER)
        if not hasattr(os, "posix_spawn"):
            raise BrowserError("Drawing cards and videos needs macOS or Linux for now.")
        import fcntl
        self.dir = Path(tempfile.mkdtemp(prefix="soonfeed-draw-"))
        try:
            (to_r, to_w), (from_r, from_w) = os.pipe(), os.pipe()
            high = [fcntl.fcntl(fd, fcntl.F_DUPFD_CLOEXEC, 20) for fd in (to_r, to_w, from_r, from_w)]  # clear of 3 and 4
            for fd in (to_r, to_w, from_r, from_w):
                os.close(fd)
            to_r, self._out, self._in, from_w = high
            self._fds = [self._out, self._in]
            quiet = os.open(os.devnull, os.O_RDWR)
            try:
                actions = [(os.POSIX_SPAWN_DUP2, quiet, 0), (os.POSIX_SPAWN_DUP2, quiet, 1), (os.POSIX_SPAWN_DUP2, quiet, 2),
                           (os.POSIX_SPAWN_DUP2, to_r, 3), (os.POSIX_SPAWN_DUP2, from_w, 4)]
                argv = self.argv(exe, self.dir / "profile")
                self.pid = os.posix_spawn(exe, argv, dict(os.environ), file_actions=actions, setpgroup=0)
            finally:
                for fd in (quiet, to_r, from_w):
                    os.close(fd)
            pages = []
            for _ in range(100):
                pages = [t for t in self.call("Target.getTargets", browser=True)["targetInfos"] if t["type"] == "page"]
                if pages:
                    break
                time.sleep(0.05)
            if not pages:
                raise BrowserError("The browser started without a page.")
            self.session = self.call("Target.attachToTarget", {"targetId": pages[0]["targetId"], "flatten": True}, browser=True)["sessionId"]
            return self
        except BaseException:
            self.__exit__()
            raise

    def __exit__(self, *exc) -> None:
        if self.pid:
            try:
                os.killpg(self.pid, signal.SIGKILL)
            except (ProcessLookupError, PermissionError):
                pass
            try:
                os.waitpid(self.pid, 0)
            except ChildProcessError:
                pass
            self.pid = None
        for fd in self._fds:
            try:
                os.close(fd)
            except OSError:
                pass
        self._fds = []
        shutil.rmtree(self.dir, ignore_errors=True)

    def call(self, method: str, params: dict | None = None, *, browser: bool = False, timeout: float | None = None) -> dict:
        self._n += 1
        msg = {"id": self._n, "method": method, "params": params or {}}
        if not browser:
            msg["sessionId"] = self.session
        data = json.dumps(msg).encode() + b"\0"
        end = time.monotonic() + (timeout or self.timeout)
        try:
            while data:
                data = data[os.write(self._out, data):]
            while True:
                while b"\0" not in self._buf:
                    left = end - time.monotonic()
                    if left <= 0 or not select.select([self._in], [], [], left)[0]:
                        raise BrowserError("The browser stopped answering. Try again.")
                    chunk = os.read(self._in, 1 << 20)
                    if not chunk:
                        raise BrowserError("The browser closed unexpectedly. Try again.")
                    self._buf += chunk
                raw, self._buf = self._buf.split(b"\0", 1)
                got = json.loads(raw)
                if got.get("id") == self._n:
                    if "error" in got:
                        raise BrowserError(f"The browser refused {method}: {got['error'].get('message', '')}"[:300])
                    return got.get("result", {})
        except OSError as e:
            raise BrowserError("The browser closed unexpectedly. Try again.") from e

    def eval(self, expression: str):
        r = self.call("Runtime.evaluate", {"expression": expression, "awaitPromise": True, "returnByValue": True})
        if "exceptionDetails" in r:
            raise BrowserError(f"Drawing failed: {r['exceptionDetails'].get('exception', {}).get('description', '')}"[:300])
        return r.get("result", {}).get("value")

    def open(self, html: str, width: int, height: int) -> None:
        """Show a page at exactly this size and wait until its fonts and pictures are ready."""
        page = self.dir / "page.html"
        page.write_text(html, encoding="utf-8")
        self.call("Emulation.setDeviceMetricsOverride", {"width": width, "height": height, "deviceScaleFactor": 1, "mobile": False})
        self.call("Page.navigate", {"url": page.as_uri()})
        end = time.monotonic() + self.timeout
        while self.eval("document.readyState === 'complete' && typeof window.ready === 'function'") is not True:
            if time.monotonic() > end:
                raise BrowserError("The page did not finish loading.")
            time.sleep(0.02)
        self.eval("window.ready()")

    def shot(self, fmt: str = "png", quality: int = 92) -> bytes:
        p = {"format": fmt, "captureBeyondViewport": False, "optimizeForSpeed": fmt == "jpeg"}
        if fmt == "jpeg":
            p["quality"] = quality
        return base64.b64decode(self.call("Page.captureScreenshot", p)["data"])

    def pdf(self, width: int, height: int) -> bytes:
        return base64.b64decode(self.call("Page.printToPDF", {"printBackground": True, "preferCSSPageSize": True, "paperWidth": width / 96,
                                                             "paperHeight": height / 96, "marginTop": 0, "marginBottom": 0,
                                                             "marginLeft": 0, "marginRight": 0})["data"])
