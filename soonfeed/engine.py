"""The AI that writes and judges, chosen by the person: Claude Code, Codex, or any OpenAI-compatible service.

The rest of the app only calls `ask` and `ask_json`. The choice is one file, <home>/engine.json, shared by every project.
An API key is never stored there: only the name of an environment variable, or "read it from the macOS Keychain".
"""

from __future__ import annotations

import atexit
import json
import os
import re
import shutil
import signal
import subprocess
import tempfile
import time
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import urlsplit

import httpx

from . import workspace

ENGINES = ("claude", "codex", "openai-compatible")
FIELDS = {"engine": "", "model": "", "base_url": "", "key_env": "", "keychain": False}
LOCAL = {"localhost", "127.0.0.1", "::1"}
KEYCHAIN_SERVICE = "soonfeed"
MAX_ANSWER = 2_000_000
SYSTEM = "You are the writing engine inside a local app. Answer with exactly what is asked. You have no tools."
# what the engine can do besides answer. "read_only": Codex keeps a few small tools of its own, but no command line and no changes to files
ISOLATION = {"": "none", "claude": "tools_off", "codex": "read_only", "openai-compatible": "tools_off"}
# the prompt can carry text from the internet, so Codex gets no command line, no pictures from this disk, no connections and no web
CODEX_OFF = ("shell_tool", "view_image", "apps", "plugins", "hooks", "multi_agent", "image_generation", "browser_use", "computer_use")
TRANSPORT: httpx.BaseTransport | None = None  # tests put a fake one here

Stop = Callable[[], None] | None  # raises when the person pressed Cancel


class EngineError(RuntimeError):
    """No engine set up, or it failed: the message says what to do."""


class BadAnswer(EngineError):
    """The engine answered, but not in the shape asked for."""


# ---------------------------------------------------------------- the choice

def config_path() -> Path:
    return workspace.home() / "engine.json"


def load_config() -> dict:
    try:
        raw = json.loads(config_path().read_text(encoding="utf-8"))
    except FileNotFoundError:
        return dict(FIELDS)
    except (OSError, json.JSONDecodeError) as e:
        raise EngineError(f"{config_path()} can't be read. Choose the engine again in Settings.") from e
    return FIELDS | {k: v for k, v in raw.items() if k in FIELDS and isinstance(v, type(FIELDS[k]))}


def _check_url(url: str) -> str:
    u = urlsplit(url)
    try:
        _ = u.port  # reading it is what checks it
    except ValueError as e:
        raise EngineError("That address has a broken port number.") from e
    if u.scheme not in ("http", "https") or not u.hostname:
        raise EngineError("Give the service's address, such as https://api.openai.com/v1 or http://localhost:11434/v1.")
    if u.username or u.password or u.query or u.fragment:
        raise EngineError("Leave keys and passwords out of the address. The key is read from an environment variable or the Keychain.")
    if u.scheme == "http" and u.hostname not in LOCAL:
        raise EngineError("Use https. Plain http is allowed only for a service on this computer.")
    return url.rstrip("/")


def save_config(new: dict) -> dict:
    if set(new) - set(FIELDS):
        raise EngineError(f"Unknown engine setting: {', '.join(sorted(set(new) - set(FIELDS)))}")
    c = FIELDS | new
    for k, blank in FIELDS.items():
        if not isinstance(c[k], type(blank)):
            raise EngineError(f"The engine setting {k} has the wrong kind of value.")
    c = {k: v.strip() if isinstance(v, str) else v for k, v in c.items()}
    if c["engine"] not in ("", *ENGINES):
        raise EngineError(f"The engine must be one of: {', '.join(ENGINES)}.")
    if c["model"] and not re.fullmatch(r"[\w./:@+-]{1,120}", c["model"]) or c["model"].startswith("-"):
        raise EngineError("That model name has characters a model name can't have.")
    if c["key_env"] and not re.fullmatch(r"[A-Z_][A-Z0-9_]{0,63}", c["key_env"]):
        # never repeat what was typed: it may be the key itself
        raise EngineError("Give the NAME of an environment variable (capital letters, digits and _), such as OPENAI_API_KEY, not the key.")
    if c["engine"] == "openai-compatible":
        c["base_url"] = _check_url(c["base_url"])
        if not c["model"]:
            raise EngineError("Say which model to use.")
    else:
        c |= {"base_url": "", "key_env": "", "keychain": False}
    workspace.write_atomic(config_path(), json.dumps(c, indent=2) + "\n")
    return c


def _key(c: dict) -> str:
    if c["key_env"]:
        return os.environ.get(c["key_env"], "").strip()
    if c["keychain"]:
        # the account is the service's host, so a key is only ever sent to the service it was saved for
        try:
            p = subprocess.run(["security", "find-generic-password", "-s", KEYCHAIN_SERVICE, "-a", urlsplit(c["base_url"]).hostname or "", "-w"],
                               capture_output=True, text=True, timeout=30, check=False)
        except (OSError, subprocess.TimeoutExpired):
            return ""
        return p.stdout.strip() if p.returncode == 0 else ""
    return ""


def _missing_key(c: dict) -> str:
    if c["key_env"]:
        return f"The environment variable {c['key_env']} is empty. Set it where you start Soonfeed, then start it again."
    return (f"No key in the Keychain. Run this in Terminal and type the key when asked: "
            f"security add-generic-password -s {KEYCHAIN_SERVICE} -a {urlsplit(c['base_url']).hostname} -w")


def ready() -> tuple[bool, str]:
    """(can we ask, and if not, what to do). Never calls the engine."""
    try:
        c = load_config()
        if not c["engine"]:
            return False, "No writing engine is chosen yet. Choose one in Settings."
        if c["engine"] == "openai-compatible":
            _check_url(c["base_url"])
            if (c["key_env"] or c["keychain"]) and not _key(c):
                return False, _missing_key(c)
        elif not shutil.which(c["engine"]):
            name = "Claude Code" if c["engine"] == "claude" else "Codex"
            return False, f"{name} isn't installed, or isn't on the path Soonfeed was started with."
    except EngineError as e:
        return False, str(e)
    return True, ""


def status() -> dict:
    c = load_config()
    ok, reason = ready()
    found = bool(_key(c)) if c["engine"] == "openai-compatible" else False
    return {"config": c, "ready": ok, "reason": reason, "key_found": found, "file": str(config_path()),
            "isolation": ISOLATION[c["engine"] if c["engine"] in ISOLATION else ""]}


def detect() -> list[dict]:
    """What is on this computer. Local model servers are asked for their model list, nothing else."""
    out = [{"id": i, "name": n, "engine": i, "found": bool(shutil.which(i)), "base_url": "", "models": []}
           for i, n in (("claude", "Claude Code"), ("codex", "Codex"))]
    for i, name, url in (("ollama", "Ollama", "http://localhost:11434/v1"), ("lmstudio", "LM Studio", "http://localhost:1234/v1")):
        found, models = False, []
        try:
            with httpx.Client(transport=TRANSPORT, timeout=0.6, trust_env=False) as h:
                r = h.get(f"{url}/models")
            if r.status_code == 200:
                found = True
                models = [str(m["id"]) for m in r.json().get("data", []) if isinstance(m, dict) and m.get("id")][:50]
        except (httpx.HTTPError, ValueError, AttributeError, TypeError):
            pass
        out.append({"id": i, "name": name, "engine": "openai-compatible", "found": found, "base_url": url, "models": models})
    return out


def test() -> dict:
    start = time.monotonic()
    try:
        answer = ask("Reply with the single word: ready", timeout=90)
    except EngineError as e:
        return {"ok": False, "message": str(e), "seconds": round(time.monotonic() - start, 1)}
    return {"ok": True, "message": f"It answered: {answer[:80]}", "seconds": round(time.monotonic() - start, 1)}


# ---------------------------------------------------------------- asking

_running: set[subprocess.Popen] = set()


def _end(p: subprocess.Popen) -> None:
    """The program and everything it started."""
    try:
        if os.name == "nt":
            subprocess.run(["taskkill", "/T", "/F", "/PID", str(p.pid)], capture_output=True, timeout=10, check=False)
        else:
            os.killpg(p.pid, signal.SIGKILL)
    except (OSError, subprocess.TimeoutExpired):
        pass  # already gone
    if p.poll() is None:
        p.kill()


def end_all() -> None:
    """Soonfeed is closing: nothing it asked goes on working, or spending, behind its back."""
    for p in list(_running):
        _end(p)


atexit.register(end_all)


def _run(cmd: list[str], stdin: str, timeout: int, stop: Stop, cwd: str) -> tuple[int, str, str]:
    """One program, its input on stdin, ended with all it started on timeout or Cancel."""
    with tempfile.TemporaryFile() as given:  # a file without a name: a program slow to read it holds nobody up, and it is gone at the end
        given.write(stdin.encode("utf-8", "replace"))
        given.seek(0)

        def begin() -> subprocess.Popen:
            p = subprocess.Popen(cmd, stdin=given, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, encoding="utf-8",
                                 errors="replace", cwd=cwd, start_new_session=True)  # a group of its own; Windows ignores it and taskkill walks the tree
            _running.add(p)
            return p
        with ThreadPoolExecutor(1) as starter:  # signals only interrupt the main thread, so none can come between starting it and noting it
            p = starter.submit(begin).result()
    end = time.monotonic() + timeout
    try:
        while True:
            try:
                out, err = p.communicate(timeout=0.3)
                return p.returncode, out, err
            except subprocess.TimeoutExpired:
                if stop:
                    stop()
                if time.monotonic() > end:
                    raise EngineError(f"The engine took too long (over {timeout} s). Try again, or choose a faster model.") from None
    except BaseException:
        _end(p)
        try:
            p.communicate(timeout=2)
        except (subprocess.TimeoutExpired, ValueError, OSError):
            pass  # something still holds its output: don't wait for it
        raise
    finally:
        _running.discard(p)


def _claude(c: dict, prompt: str, system: str, timeout: int, stop: Stop) -> str:
    cmd = ["claude", "-p", "--output-format", "json", "--tools", "", "--no-session-persistence", "--strict-mcp-config",
           "--system-prompt", system or SYSTEM]
    if c["model"]:
        cmd += ["--model", c["model"]]
    with tempfile.TemporaryDirectory() as cwd:  # no project instructions from wherever the app was started
        # --safe-mode keeps the person's own hooks and instruction files out; older versions don't know it
        code, out, err = _run([*cmd, "--safe-mode"], prompt, timeout, stop, cwd)
        if code and "unknown option" in err and "--safe-mode" in err:
            code, out, err = _run(cmd, prompt, timeout, stop, cwd)
    try:
        data = json.loads(out)
    except json.JSONDecodeError:
        data = None
    if code or not isinstance(data, dict) or data.get("is_error"):
        why = (data or {}).get("result") if isinstance(data, dict) else ""
        raise EngineError(f"Claude Code didn't answer: {str(why or err or out).strip()[:300]} Run `claude` in Terminal once to sign in.")
    return str(data.get("result", "")).strip()


def _codex(c: dict, prompt: str, system: str, timeout: int, stop: Stop) -> str:
    with tempfile.TemporaryDirectory() as cwd:
        last = Path(cwd) / "answer.txt"
        cmd = ["codex", "exec", "--ignore-user-config", "--ignore-rules", "--ephemeral", "--sandbox", "read-only", "--skip-git-repo-check",
               "--config", 'web_search="disabled"', *(x for f in CODEX_OFF for x in ("--disable", f)),
               "--color", "never", "--output-last-message", str(last)]
        if c["model"]:
            cmd += ["--model", c["model"]]
        code, out, err = _run([*cmd, "-"], f"{system or SYSTEM}\n\n{prompt}", timeout, stop, cwd)
        if code and re.search(r"unexpected argument|Unknown feature flag", err):  # never run it with less
            raise EngineError("This Codex can't be kept away from your files and settings, so it wasn't used. Update Codex, then try again.")
        if code or not last.is_file():
            raise EngineError(f"Codex didn't answer: {(err or out).strip()[-300:]} Run `codex login` in Terminal once.")
        return last.read_text(encoding="utf-8", errors="replace").strip()


def _openai(c: dict, prompt: str, system: str, timeout: int, stop: Stop) -> str:
    url = _check_url(c["base_url"])
    key = _key(c)
    if (c["key_env"] or c["keychain"]) and not key:
        raise EngineError(_missing_key(c))
    body = {"model": c["model"], "messages": [{"role": "system", "content": system or SYSTEM}, {"role": "user", "content": prompt}]}
    local = urlsplit(url).hostname in LOCAL
    try:
        with httpx.Client(transport=TRANSPORT, timeout=timeout, follow_redirects=False, trust_env=not local) as h:
            r = h.post(f"{url}/chat/completions", json=body, headers={"Authorization": f"Bearer {key}"} if key else {})
    except httpx.TimeoutException:
        raise EngineError(f"The service took too long (over {timeout} s).") from None
    except (httpx.HTTPError, ValueError) as e:  # ValueError: a key with characters a header can't carry
        raise EngineError(f"Can't reach {url} ({type(e).__name__}). Check the address, and that the service is running.") from None
    if r.status_code != 200:
        said = (r.text.replace(key, "[key]") if key else r.text)[:300]
        hint = {401: "Check the key.", 403: "Check the key.", 404: "Check the address and the model name.", 429: "You hit its limit. Wait, then try again."}
        raise EngineError(f"The service answered {r.status_code}. {hint.get(r.status_code, '')} {said}".strip())
    try:
        text = r.json()["choices"][0]["message"]["content"]
        assert isinstance(text, str)
    except (ValueError, KeyError, IndexError, TypeError, AssertionError):
        raise EngineError("The service's answer wasn't in the OpenAI shape. Check the address ends in /v1.") from None
    return text[:MAX_ANSWER].strip()


def ask(prompt: str, *, system: str = "", timeout: int = 300, stop: Stop = None) -> str:
    """One fresh question, one text answer. No tools, no memory of earlier calls."""
    ok, why = ready()
    if not ok:
        raise EngineError(why)
    c = load_config()
    run = {"claude": _claude, "codex": _codex, "openai-compatible": _openai}[c["engine"]]
    if stop:
        stop()
    try:
        return run(c, prompt, system, timeout, stop)
    except FileNotFoundError:
        raise EngineError(f"{'Claude Code' if c['engine'] == 'claude' else 'Codex'} isn't installed, or isn't on the path.") from None


def _first_object(text: str) -> dict | None:
    dec = json.JSONDecoder()
    for m in re.finditer(r"\{", text):
        try:
            got, _ = dec.raw_decode(text, m.start())
        except (json.JSONDecodeError, RecursionError):
            continue
        if isinstance(got, dict):
            return got
    return None


def ask_json(prompt: str, *, system: str = "", timeout: int = 300, stop: Stop = None) -> dict:
    """Same, for a JSON object. Asks once more when the first answer isn't valid JSON."""
    extra = {"stop": stop} if stop else {}
    for again in ("", "\n\nYour last answer was not a JSON object. Answer with the JSON object only, no other words."):
        got = _first_object(ask(prompt + again, system=system, timeout=timeout, **extra))
        if got is not None:
            return got
    raise BadAnswer("The engine didn't answer in the form asked for. Try again, or choose another model.")
