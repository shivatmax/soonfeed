"""`soonfeed demo`: a made-up project (Acorn, a notes app) to look around in. Its dates are always around today."""

from __future__ import annotations

import json
import tempfile
from datetime import UTC, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

from .. import db, library, posts, workspace

FACTS = """# Facts

## What it is

Acorn is a free, open-source notes app for the Mac. Notes are plain text files in a folder you choose.

## What it does (true today)

- Opens with two keys from any app.
- Searches every note as you type, without the internet.
- Keeps every version of a note for 90 days.

## Links

- Code and download: github.com/example/acorn

## Do not claim

- User numbers, speed comparisons with other apps, or reviews.
"""


def _pictures(folder: Path) -> dict[str, Path]:
    from PIL import Image, ImageDraw
    out = {}
    for name, size, a, b in (("notes-window", (1600, 900), (223, 236, 255), (250, 252, 255)), ("search", (1080, 1350), (231, 226, 255), (252, 251, 255)),
                             ("versions", (1600, 900), (255, 240, 205), (255, 252, 244))):
        im = Image.new("RGB", size, a)
        d = ImageDraw.Draw(im)
        w, h = size
        d.rounded_rectangle((w * .1, h * .14, w * .9, h * .86), 28, fill=b, outline=(150, 165, 190), width=3)
        d.rectangle((w * .1 + 3, h * .24, w * .34, h * .86 - 28), fill=a)
        for i in range(6):
            y = h * (.29 + i * .085)
            d.rounded_rectangle((w * .12, y, w * (.24 + (i * 37 % 8) / 100), y + 16), 8, fill=(120, 138, 170))
            d.rounded_rectangle((w * .38, y, w * (.62 + (i * 53 % 22) / 100), y + 18), 9, fill=(70, 84, 112) if i == 0 else (185, 196, 215))
        out[name] = folder / f"{name}.png"
        im.save(out[name])
    return out


def build(name: str = "Acorn demo", tz: str = "UTC") -> workspace.Workspace:
    ws = workspace.create(name, tz=tz, about="A free, open-source notes app for the Mac")
    ws.save_settings({"color": "#7FB069", "topics": ["note taking", "local-first software"], "profiles": {
        "linkedin": {"name": "Alex Rivera", "headline": "Building Acorn, an open-source notes app"}, "x": {"name": "Alex Rivera", "handle": "alexbuilds"}}})
    ws.write("facts.md", FACTS)
    con = db.connect(ws)
    with tempfile.TemporaryDirectory() as tmp:
        pics = {k: library.add(con, p, description=f"Acorn: {k.replace('-', ' ')} (sample drawing)", alt_text=f"The Acorn app showing its {k.replace('-', ' ')} view", source="demo")
                for k, p in _pictures(Path(tmp)).items()}

    def media(key: str) -> list[dict]:
        return [{"asset_id": pics[key]["id"], "alt_text": pics[key]["alt_text"]}]

    today = datetime.now(ZoneInfo(ws.tz)).date()

    def day(n: int) -> str:
        return (today + timedelta(days=n)).isoformat()
    launch = posts.sequence_create(con, "Acorn 1.0", "First public release")["id"]
    link = {"role": "first_comment", "text": "Code and download: github.com/example/acorn"}

    p = posts.create(con, "linkedin", local_date=day(1), local_time="09:00", sequence_id=launch, parts=[
        {"role": "body", "media": media("notes-window"), "text": "Acorn 1.0 is out: a notes app that never leaves your Mac.\n\nEvery note is a plain text file in a folder you choose. Close Acorn, delete it, come back in ten years: your notes still open in anything.\n\nTwo keys open it from any app. Search works as you type, with no internet.\n\nIt is free and open source. If you try it, tell me what breaks. The download is in the first comment."}, link])
    posts.approve(con, p["id"], p["version"])
    p = posts.create(con, "x", local_date=day(1), local_time="12:30", sequence_id=launch, parts=[
        {"role": "body", "media": media("notes-window"), "text": "Acorn 1.0 is out.\n\nA notes app where every note is a plain text file on your Mac. Free and open source."},
        {"role": "reply", "text": "Download and code: github.com/example/acorn"}])
    p = posts.approve(con, p["id"], p["version"])
    posts.hand_over(con, p["id"], p["version"])
    posts.create(con, "x", local_date=day(2), local_time="17:45", sequence_id=launch, title="Thread: how search works offline", parts=[
        {"role": "body", "text": "Acorn searches 10 years of notes as you type, with no internet. Here is how, in three steps."},
        {"role": "reply", "media": media("search"), "text": "1. When you save a note, Acorn adds its words to a small index on your own disk."},
        {"role": "reply", "text": "2. Typing looks up the index, not the files, so the list changes with every key."},
        {"role": "reply", "text": "3. Delete the index and Acorn builds it again from your notes. The files are the truth."}])
    posts.create(con, "x", status="idea", local_date=day(2), local_time="17:45", sequence_id=launch, title="Search in one post", parts=[
        {"role": "body", "media": media("search"), "text": "Ten years of notes, searched as you type, with no internet."}])
    posts.create(con, "linkedin", local_date=day(4), local_time="20:00", sequence_id=launch, title="What broke in the first three days",
                 parts=[{"role": "body", "text": "Three days after launch, here is what broke.\n\n[NEED: the real issues people reported]"}])
    posts.create(con, "linkedin", title="Why notes should be files", parts=[{"role": "body", "text": "I lost four years of notes when an app shut down.\n\n[NEED: only keep this line if it is true]"}])

    why = {"reasons": ["Shows the feature doing its job", "One idea, one picture"], "tests": "A before/after opening against a plain statement"}
    for i, (label, text) in enumerate((("A", "Yesterday you deleted a paragraph you need today.\n\nAcorn kept it. Every version of every note, for 90 days."),
                                       ("B", "Undo has a memory of one session. Acorn's is 90 days."), ("C", "Every note in Acorn has a past you can open."))):
        q = posts.create(con, "x", status="idea", title="Version history", parts=[{"role": "body", "text": text, "media": media("versions")}])
        con.execute("UPDATE posts SET option_group = 'demo-versions', label = ?, why = ? WHERE id = ?", (label, json.dumps(why | {"recommended": i == 0}), q["id"]))

    now = datetime.now(UTC)
    for n, (platform, text, days, numbers) in enumerate((
            ("linkedin", "I am building a notes app in the open.\n\nThe first rule: your notes are files. If the app dies, they don't.", 12, (1840, 41, 12, 3)),
            ("x", "Two keys from any app and you're writing. That's the whole start screen.", 9, (310, 9, 2, 1)),
            ("linkedin", "Offline search is finally fast enough to feel like nothing.\n\nThe fix was boring: write the index while you type, not when you search.", 5, (960, 22, 5, 0)))):
        url = f"https://www.linkedin.com/posts/example_activity-{n}" if platform == "linkedin" else f"https://x.com/alexbuilds/status/{100 + n}"
        out_at = posts.iso(now - timedelta(days=days))
        pid = posts.import_published(con, platform, text, url, published_at=out_at, key=f"demo:{n}")
        con.execute("INSERT INTO metrics(post_id, captured_at, impressions, reactions, comments, reposts, source) VALUES (?,?,?,?,?,?,'demo')",
                    (pid, posts.iso(now - timedelta(days=days - 1)), *numbers))
    for title, body in (("Show the folder, not the app", "A screen recording of notes opening in three other editors"), ("The two-key story", "")):
        con.execute("INSERT INTO ideas(title, body, created) VALUES (?,?,?)", (title, body, posts.iso(now)))
    return ws


def run(a) -> None:
    from ..cli import out
    ws = build(a.name, a.tz)
    out({"project": ws.slug, "folder": str(ws.root)})


def add(sub) -> None:
    s = sub.add_parser("demo", help="make a sample project to look around in")
    s.add_argument("--name", default="Acorn demo")
    s.add_argument("--tz", default="UTC", help="time zone you plan in, e.g. Asia/Kolkata")
    s.set_defaults(fn=run)
