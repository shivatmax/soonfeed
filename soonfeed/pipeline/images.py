"""Pictures and cards. Cards are drawn here. AI pictures are optional and off until the person sets a service and a monthly cap.

The by-hand way always works: copy the prompt into any image app, then drop the result in. Either way it is kept as AI made,
with its prompt. A key is read from an environment variable or the macOS Keychain (service "soonfeed") and is never written
to a file, a log or an error message.
"""

from __future__ import annotations

import base64
import io
import json
import os
import re
import subprocess
import tempfile
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import urlsplit

import httpx

from .. import db, library, workspace
from ..jobs import JobError, job
from ..posts import Invalid, iso, utcnow
from ..video import cards
from ..video.chrome import BrowserError

# ---------------------------------------------------------------- cards


def _check_card(con, given: dict) -> None:
    cards.validate(con, given)


@job("card", _check_card)
def card(con, given: dict, tell) -> dict:
    try:
        return cards.render(con, given, tell)
    except BrowserError as e:
        raise JobError(str(e)) from e


# ---------------------------------------------------------------- settings for the picture service

PROVIDERS = {
    # name: (default address, default model, default price per picture in US dollars: an estimate, change it to yours)
    "openai": ("https://api.openai.com/v1", "gpt-image-1", 0.07),
    "gemini": ("https://generativelanguage.googleapis.com/v1beta", "gemini-3.1-flash-image", 0.07),
}
FIELDS = {"provider": "", "model": "", "base_url": "", "key_env": "", "keychain": False, "price_usd": 0.0, "cap_usd": 0.0}
SHAPES = {"1:1": "1024x1024", "4:5": "1024x1536", "9:16": "1024x1536", "16:9": "1536x1024"}
LOCAL = {"localhost", "127.0.0.1", "::1"}
MAX_PICTURE = 30 * 1024 * 1024
TRANSPORT: httpx.BaseTransport | None = None  # tests put a fake one here


def settings_path() -> Path:
    return workspace.home() / "pictures.json"


def ledger_path() -> Path:
    return workspace.home() / "picture-spend.json"


def load_settings() -> dict:
    try:
        raw = json.loads(settings_path().read_text(encoding="utf-8"))
    except FileNotFoundError:
        return dict(FIELDS)
    except (OSError, json.JSONDecodeError) as e:
        raise Invalid(f"{settings_path()} can't be read. Set the picture service again.") from e
    out = dict(FIELDS)
    for k, blank in FIELDS.items():
        v = raw.get(k)
        if isinstance(blank, float) and isinstance(v, (int, float)) and not isinstance(v, bool):
            out[k] = float(v)
        elif isinstance(v, type(blank)):
            out[k] = v
    return out


def _check_url(url: str) -> str:
    u = urlsplit(url)
    try:
        _ = u.port  # reading it is what checks it
    except ValueError as e:
        raise Invalid("That address has a broken port number.") from e
    if u.scheme not in ("http", "https") or not u.hostname:
        raise Invalid("Give the service's address, such as https://api.openai.com/v1")
    if u.username or u.password or u.query or u.fragment:
        raise Invalid("Leave keys and passwords out of the address.")
    if u.scheme == "http" and u.hostname not in LOCAL:
        raise Invalid("Use https. Plain http is allowed only for a service on this computer.")
    return url.rstrip("/")


def save_settings(changes: dict) -> dict:
    if not isinstance(changes, dict) or set(changes) - set(FIELDS):
        raise Invalid("unknown picture setting")
    now = load_settings()
    new = now | changes
    if new["provider"] != now["provider"]:  # another service: its own address, model and price unless given
        new |= {k: FIELDS[k] for k in ("model", "base_url", "price_usd") if k not in changes}
    if new["provider"] not in ("", *PROVIDERS):
        raise Invalid(f"the service is one of: {', '.join(PROVIDERS)}, or nothing")
    for k in ("price_usd", "cap_usd"):
        if not isinstance(new[k], (int, float)) or isinstance(new[k], bool) or not 0 <= new[k] <= 10000:
            raise Invalid("money is a number of US dollars, 0 or more")
        new[k] = round(float(new[k]), 4)
    for k in ("model", "base_url", "key_env"):
        if not isinstance(new[k], str):
            raise Invalid(f"{k} must be text")
        new[k] = new[k].strip()
    if not isinstance(new["keychain"], bool):
        raise Invalid("keychain is yes or no")
    if new["key_env"] and not re.fullmatch(r"[A-Z_][A-Z0-9_]{0,63}", new["key_env"]):
        # never repeat what was typed: it may be the key itself
        raise Invalid("Give the NAME of an environment variable (capital letters, digits and _), such as OPENAI_API_KEY, not the key.")
    if new["provider"]:
        url, model, price = PROVIDERS[new["provider"]]
        new["base_url"] = _check_url(new["base_url"] or url)
        new["model"] = new["model"] or model
        new["price_usd"] = new["price_usd"] or price
        if not re.fullmatch(r"[\w.:-]+(/[\w.:-]+)*", new["model"]) or ".." in new["model"] or new["model"].startswith("-"):
            raise Invalid("that model name has characters a model name can't have")
    workspace.write_atomic(settings_path(), json.dumps(new, indent=2) + "\n")
    return new


def _key(s: dict) -> str:
    if s["key_env"]:
        return os.environ.get(s["key_env"], "").strip()
    if s["keychain"]:
        # the account is the service's host, so a key is only ever sent to the service it was saved for
        try:
            p = subprocess.run(["security", "find-generic-password", "-s", "soonfeed", "-a", urlsplit(s["base_url"]).hostname or "", "-w"],
                               capture_output=True, text=True, timeout=30, check=False)
        except (OSError, subprocess.TimeoutExpired):
            return ""
        return p.stdout.strip() if p.returncode == 0 else ""
    return ""


def _missing_key(s: dict) -> str:
    if s["key_env"]:
        return f"The environment variable {s['key_env']} is empty. Set it where you start Soonfeed, then start it again."
    if s["keychain"]:
        return (f"No key in the Keychain. Run this in Terminal and type the key when asked: "
                f"security add-generic-password -s soonfeed -a {urlsplit(s['base_url']).hostname} -w")
    return "Say where the key is: the name of an environment variable, or the Keychain."


# ---------------------------------------------------------------- the money

@contextmanager
def _locked():
    """One writer of the spending list at a time, across the app and the command line."""
    workspace.home().mkdir(parents=True, exist_ok=True)
    with (workspace.home() / ".picture-spend.lock").open("a") as f:
        try:
            import fcntl
            fcntl.flock(f, fcntl.LOCK_EX)
        except ImportError:  # Windows: only one app at a time there
            pass
        yield


def _ledger() -> list[dict]:
    try:
        rows = json.loads(ledger_path().read_text(encoding="utf-8"))
        assert isinstance(rows, list)
        return rows
    except FileNotFoundError:
        return []
    except (OSError, json.JSONDecodeError, AssertionError) as e:
        raise Invalid(f"{ledger_path()} can't be read, so spending can't be checked. Fix or move that file.") from e


def spent(month: str | None = None) -> float:
    month = month or iso(utcnow())[:7]
    return round(sum(float(r.get("usd") or 0) for r in _ledger() if str(r.get("at", "")).startswith(month)), 4)


def _reserve(usd: float, cap: float, model: str) -> str:
    """Counted before the call, so a crash can never spend past the cap unseen."""
    with _locked():
        rows = _ledger()
        have = spent()
        if have + usd > cap + 1e-9:
            raise Invalid(f"This would pass your monthly cap of ${cap:.2f} (${have:.2f} used, about ${usd:.2f} more). Raise the cap or use the by-hand way.")
        mark = f"{iso(utcnow())}-{os.urandom(4).hex()}"
        workspace.write_atomic(ledger_path(), json.dumps([*rows, {"id": mark, "at": iso(utcnow()), "usd": usd, "model": model}], indent=1) + "\n")
    return mark


def _refund(mark: str) -> None:
    with _locked():
        workspace.write_atomic(ledger_path(), json.dumps([r for r in _ledger() if r.get("id") != mark], indent=1) + "\n")


def status() -> dict:
    s = load_settings()
    used = spent()
    has_key = bool(s["provider"]) and bool(_key(s))
    reason = ("" if s["provider"] else "No picture service is set up. Making it by hand needs none.") or (
        _missing_key(s) if not has_key else "Set a monthly cap before the first paid picture." if not s["cap_usd"] else
        "This month's cap is used up." if used + s["price_usd"] > s["cap_usd"] + 1e-9 else "")
    return {"settings": s, "has_key": has_key, "spent_usd": used, "estimate_usd": s["price_usd"], "ready": not reason, "reason": reason}


# ---------------------------------------------------------------- making one

def build_prompt(ws, brief: str, shape: str) -> str:
    brief = " ".join(str(brief or "").split())
    if not brief:
        raise Invalid("say what the picture should show")
    if len(brief) > 1500:
        raise Invalid("keep the description under 1,500 characters")
    if shape not in SHAPES:
        raise Invalid(f"the shape is one of: {', '.join(SHAPES)}")
    color = ws.settings["color"]
    return (f"{brief}. A clean editorial illustration for a social post, {shape} composition, one clear subject with generous empty space around it, "
            f"soft natural light, a restrained palette built around the colour {color}. No text, letters, numbers or logos in the picture. "
            "No fake app screens, charts or product interfaces. No real or recognisable people.")


def _check_picture(con, given: dict) -> None:
    if set(given) - {"prompt", "shape", "ok_usd", "description"}:
        raise Invalid("a picture takes prompt, shape, description and ok_usd")
    if not isinstance(given.get("prompt"), str) or not 3 <= len(given["prompt"].strip()) <= 4000:
        raise Invalid("write the prompt first")
    if given.get("shape", "1:1") not in SHAPES:
        raise Invalid(f"the shape is one of: {', '.join(SHAPES)}")
    st = status()
    if not st["ready"]:
        raise Invalid(st["reason"])
    ok = given.get("ok_usd")
    if not isinstance(ok, (int, float)) or isinstance(ok, bool) or ok + 1e-9 < st["estimate_usd"]:
        raise Invalid(f"Confirm the cost first: about ${st['estimate_usd']:.2f} for this picture.")


def _ask(s: dict, key: str, prompt: str, shape: str) -> bytes:
    """The picture's bytes. Errors never carry the key."""
    def clean(text: str) -> str:
        return text.replace(key, "[key]")[:300]

    gemini = s["provider"] == "gemini"
    url = _check_url(s["base_url"])
    url += f"/models/{s['model']}:generateContent" if gemini else "/images/generations"
    headers = {"x-goog-api-key": key} if gemini else {"Authorization": f"Bearer {key}"}
    body = ({"contents": [{"parts": [{"text": prompt}]}], "generationConfig": {"responseModalities": ["IMAGE"], "imageConfig": {"aspectRatio": shape}}}
            if gemini else {"model": s["model"], "prompt": prompt, "size": SHAPES[shape], "n": 1})
    r = None  # the answer to the one request that costs money
    try:
        with httpx.Client(transport=TRANSPORT, timeout=240, follow_redirects=False, trust_env=urlsplit(url).hostname not in LOCAL) as h:
            r = h.post(url, json=body, headers=headers)
            if r.status_code != 200:
                said = clean(r.text)  # before cutting it short, so a cut key cannot slip through
                raise _Refused(f"The picture service answered {r.status_code}. {said}".strip(), billed=r.status_code >= 500)
            data = r.json()
            if gemini:
                parts = data["candidates"][0]["content"]["parts"]
                raw = next(p["inlineData"]["data"] for p in parts if "inlineData" in p)
                return base64.b64decode(raw)
            item = data["data"][0]
            if item.get("b64_json"):
                return base64.b64decode(item["b64_json"])
            link = _check_url_of_picture(item["url"])
            got = h.get(link)  # no key goes to this address
            got.raise_for_status()
            return got.content
    except httpx.HTTPError as e:
        if r is not None:
            raise _Refused(f"The picture was made but couldn't be fetched ({type(e).__name__}). It counts toward your cap.", billed=True) from None
        raise _Refused(f"Can't reach the picture service ({type(e).__name__}).",
                       billed=not isinstance(e, (httpx.ConnectError, httpx.ConnectTimeout))) from None
    except (ValueError, KeyError, IndexError, TypeError, AttributeError, StopIteration):
        raise _Refused("The service's answer had no picture in it. It may have refused the prompt.", billed=True) from None


class _Refused(Exception):
    def __init__(self, message: str, *, billed: bool):
        super().__init__(message)
        self.billed = billed  # when in doubt, the money stays counted


def _check_url_of_picture(url: str) -> str:
    u = urlsplit(str(url))
    if u.scheme != "https" or not u.hostname:
        raise ValueError("not a secure address")
    return str(url)


def keep(con, data: bytes, *, prompt: str, description: str, source: str) -> dict:
    """A picture made by AI, wherever it came from: checked, then kept with its prompt."""
    from PIL import Image, UnidentifiedImageError
    if not data or len(data) > MAX_PICTURE:
        raise Invalid("that picture is empty or over 30 MB")
    try:
        with Image.open(io.BytesIO(data)) as im:
            ext = {"PNG": ".png", "JPEG": ".jpg", "WEBP": ".webp", "GIF": ".gif"}[im.format]
    except (UnidentifiedImageError, KeyError, OSError, Image.DecompressionBombError) as e:
        raise Invalid("that isn't a PNG, JPEG, WebP or GIF picture") from e
    with tempfile.TemporaryDirectory() as tmp:
        words = " ".join((description or prompt or "picture").split())
        stem = re.sub(r"[^\w-]+", "-", words)[:40].strip("-") or "picture"
        path = Path(tmp) / (stem + ext)
        path.write_bytes(data)
        with db.tx(con):
            return library.add(con, path, description=words[:300], prompt=prompt.strip()[:4000], source=source, tags=["ai picture"], ai_made=True)


@job("picture", _check_picture)
def picture(con, given: dict, tell) -> dict:
    _check_picture(con, given)  # the cap may have been used while this waited
    s = load_settings()
    key, prompt, shape = _key(s), given["prompt"].strip(), given.get("shape", "1:1")
    tell("Asking the picture service (this can take a minute)")
    try:
        mark = _reserve(s["price_usd"], s["cap_usd"], s["model"])
    except Invalid as e:
        raise JobError(str(e)) from e
    try:
        tell.check()  # the last moment to cancel: after this the picture is made and paid for
    except BaseException:
        _refund(mark)
        raise
    try:
        data = _ask(s, key, prompt, shape)
    except _Refused as e:
        if not e.billed:
            _refund(mark)
        raise JobError(str(e)) from None
    a = keep(con, data, prompt=prompt, description=given.get("description") or "", source=f"{s['provider']} {s['model']}")
    return {"assets": [a["id"]], "cost_usd": s["price_usd"]}
