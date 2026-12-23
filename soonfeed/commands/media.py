"""`soonfeed card | picture | video | files | skills`: make things and hand agents the instructions. JSON out."""

from __future__ import annotations

import json
import shutil
from pathlib import Path

from .. import db, jobs, library, workspace
from ..pipeline import images
from ..posts import Invalid
from ..video import cards, page, spec

HERE = Path(__file__).resolve().parent.parent
SKILL_HOMES = {"claude": ".claude/skills", "codex": ".codex/skills", "cursor": ".cursor/skills"}


def _project(a) -> db.Connection:
    return db.connect(workspace.get(a.project))


def _run(con, kind: str, input: dict) -> dict:
    """One job, run here and now, its progress on stderr."""
    import sys
    jobs.load_kinds()
    job_id = jobs.create(con, kind, input)
    last = [""]
    import threading
    stop = threading.Event()

    def watch():
        while not stop.wait(1):
            text = jobs.get(con, job_id)["progress"]
            if text and text != last[0]:
                last[0] = text
                print(text, file=sys.stderr)
    t = threading.Thread(target=watch, daemon=True)
    t.start()
    try:
        done = jobs.run_now(con, job_id)
    finally:
        stop.set()
        t.join()
    if done["status"] != "done":
        raise RuntimeError(done["error"] or f"The job ended as {done['status']}.")
    return done["result"]


def _with_paths(con, result: dict) -> dict:
    return result | {"files": [str(library.file_of(con, i)) for i in result.get("assets", []) + result.get("covers", [])]
                     + [str(con.ws.files / name) for name in result.get("sheets", [])]}


def _read_json(name: str) -> dict:
    try:
        got = json.loads(Path(name).read_text(encoding="utf-8"))
    except json.JSONDecodeError as e:
        raise Invalid(f"{name} is not JSON: {e}") from e
    if not isinstance(got, dict):
        raise Invalid(f"{name} must hold one JSON object")
    return got


def card_input(template: str, pairs: list[str], sizes: list[str], theme: str) -> dict:
    """`--set name=value`, `--set item=...` for checklists, `--set "page=Heading | body"` for carousels."""
    fields: dict = {}
    for pair in pairs:
        key, sep, value = pair.partition("=")
        if not sep:
            raise Invalid(f"--set needs name=value, not {pair!r}")
        if key == "item":
            fields.setdefault("items", []).append(value)
        elif key == "page":
            heading, _, body = value.partition("|")
            fields.setdefault("pages", []).append({"heading": heading.strip(), "body": body.strip()})
        elif key.endswith("_id"):
            if not value.isdigit():
                raise Invalid(f"{key} is a number from `soonfeed files`")
            fields[key] = int(value)
        else:
            fields[key] = value
    return {"template": template, "fields": fields, "sizes": sizes or ["1x1"], "theme": theme}


def run_card(a) -> None:
    from ..cli import out
    con = _project(a)
    given = _read_json(a.json) if a.json else card_input(a.template, a.set, a.size, a.theme)
    out(_with_paths(con, _run(con, "card", given)))


def run_files(a) -> None:
    from ..cli import out
    out([{k: f[k] for k in ("id", "kind", "description", "alt_text", "width", "height", "duration_s", "ai_made", "used_in")}
         for f in library.search(_project(a), a.search, a.kind)])


def run_picture(a) -> None:
    from ..cli import out
    con = _project(a)
    if a.action == "status":
        out(images.status())
    elif a.action == "setup":
        changes = {k: v for k, v in (("provider", "" if a.provider == "none" else a.provider), ("model", a.model), ("base_url", a.base_url),
                                     ("key_env", a.key_env), ("price_usd", a.price), ("cap_usd", a.cap)) if v is not None}
        if a.keychain:
            changes |= {"keychain": True, "key_env": ""}
        images.save_settings(changes)
        out(images.status())
    elif a.action == "prompt":
        out({"prompt": images.build_prompt(con.ws, a.text or "", a.shape)})
    elif a.action == "add":
        if not a.text:
            raise Invalid("give the picture file to add")
        data = Path(a.text).read_bytes()
        out(images.keep(con, data, prompt=a.prompt or "", description=a.description or "", source="made by hand in an image app"))
    else:
        prompt = a.text or ""
        st = images.status()
        if not st["ready"]:
            raise Invalid(f'{st["reason"]}\nBy hand: `soonfeed picture {a.project} prompt "what to show"` gives the words for any image app, '
                          f"then `soonfeed picture {a.project} add FILE` keeps the picture.")
        estimate = st["estimate_usd"]
        if not a.yes:
            out({"cost_estimate_usd": estimate, "spent_this_month_usd": st["spent_usd"], "cap_usd": st["settings"]["cap_usd"],
                 "next": "Nothing was made. Add --yes to make it."})
            return
        out(_with_paths(con, _run(con, "picture", {"prompt": prompt, "shape": a.shape, "ok_usd": estimate, "description": a.description or ""})))


EXAMPLE = {"format": ["16x9", "9x16"], "scenes": [{"kind": "title", "text": "Your notes should outlive the app"},
                                                  {"kind": "text", "text": "Every note is a plain file", "sub": "In a folder you choose."},
                                                  {"kind": "end", "text": "Free and open source", "sub": "example.com"}]}


def run_video(a) -> None:
    from ..cli import out
    con = _project(a)
    if a.action == "example":
        out(EXAMPLE)
    elif a.action == "plan":
        if a.post is None and not a.brief:
            raise Invalid("give --post or --brief")
        given = {"format": a.format or ["16x9"]} | ({"post_id": a.post} if a.post is not None else {"brief": a.brief})
        got = _run(con, "video_plan", given)["spec"]
        if a.out:
            if Path(a.out).exists():
                raise Invalid(f"{a.out} is already there; choose another name")
            Path(a.out).write_text(json.dumps(got, indent=2), encoding="utf-8")
        out(got)
    else:
        if not a.spec:
            raise Invalid("give the spec file")
        given = _read_json(a.spec)
        if a.format:
            given["format"] = a.format
        if a.music:
            source = Path(a.music).resolve()
            folder = con.ws.files / "audio"
            if not spec.AUDIO.fullmatch(source.name) or not source.is_file():
                raise Invalid("the music is an mp3, wav, m4a, aac, aiff, flac or ogg file")
            folder.mkdir(parents=True, exist_ok=True)
            dest = folder / source.name
            if not dest.exists():
                shutil.copy2(source, dest)
            elif dest.read_bytes() != source.read_bytes():
                raise Invalid(f"files/audio already has a different {source.name}; rename yours")
            given["music"] = source.name
        if a.action == "check":
            out(spec.validate(con, given))
        else:
            out(_with_paths(con, _run(con, "video", {"spec": given})))


def skills_dir() -> Path:
    """The skills shipped with the app (installed) or in the repository (development)."""
    return next(p for p in (HERE / "skills", HERE.parent / "skills") if p.is_dir())


def install_skills(dest: Path, *, dry_run: bool = False, force: bool = False) -> list[dict]:
    """Copy each skill. A file the person changed is left alone unless force."""
    done = []
    for src in sorted(skills_dir().rglob("*")):
        if not src.is_file() or src.name.startswith("."):
            continue
        target = dest / src.relative_to(skills_dir())
        if target.is_symlink() or (target.exists() and not target.is_file()):
            done.append({"file": str(target), "action": "left alone (a link or folder is there)"})
            continue
        if not target.exists():
            action = "copy"
        elif target.read_bytes() == src.read_bytes():
            action = "same"
        else:
            action = "replace" if force else "left alone (you changed it; --force replaces it)"
        if action in ("copy", "replace") and not dry_run:
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(src, target)
        done.append({"file": str(target), "action": action})
    return done


def run_skills(a) -> None:
    from ..cli import out
    if a.action == "list":
        out(sorted(p.parent.name for p in skills_dir().glob("*/SKILL.md")))
        return
    dest = Path(a.dest).expanduser() if a.dest else Path.home() / SKILL_HOMES[a.target]
    out({"folder": str(dest), "dry_run": a.dry_run, "files": install_skills(dest, dry_run=a.dry_run, force=a.force)})


def add(sub) -> None:
    s = sub.add_parser("card", help="draw a card or carousel to PNG (and PDF)")
    s.add_argument("project")
    s.add_argument("template", nargs="?", choices=list(cards.FIELDS))
    s.add_argument("--set", action="append", default=[], metavar="NAME=VALUE", help="a field; repeat item=... or 'page=Heading | body'")
    s.add_argument("--size", action="append", choices=list(page.SIZES), help="default 1x1; can repeat")
    s.add_argument("--theme", default="light", choices=list(page.THEMES))
    s.add_argument("--json", help="the whole card request from a file")
    s.set_defaults(fn=run_card)

    s = sub.add_parser("files", help="list the project's pictures, videos and PDFs")
    s.add_argument("project")
    s.add_argument("--search", default="")
    s.add_argument("--kind", choices=("image", "video", "pdf"))
    s.set_defaults(fn=run_files)

    s = sub.add_parser("picture", help="AI pictures: by hand, or with your own paid service under a monthly cap")
    s.add_argument("project")
    s.add_argument("action", choices=("status", "setup", "prompt", "add", "make"))
    s.add_argument("text", nargs="?", help="what to show (prompt), the file (add), or the prompt (make)")
    s.add_argument("--shape", default="1:1", choices=list(images.SHAPES))
    s.add_argument("--prompt", help="with add: the prompt that made the picture")
    s.add_argument("--description")
    s.add_argument("--yes", action="store_true", help="with make: the person agreed to the cost")
    s.add_argument("--provider", choices=(*images.PROVIDERS, "none"))
    s.add_argument("--model")
    s.add_argument("--base-url")
    s.add_argument("--key-env", help="NAME of the environment variable holding the key")
    s.add_argument("--keychain", action="store_true", help="read the key from the macOS Keychain (service soonfeed)")
    s.add_argument("--price", type=float, help="US dollars per picture, for the estimate")
    s.add_argument("--cap", type=float, help="most to spend in a month, US dollars")
    s.set_defaults(fn=run_picture)

    s = sub.add_parser("video", help="make a short video from a JSON description")
    s.add_argument("project")
    s.add_argument("action", choices=("example", "check", "render", "plan"))
    s.add_argument("spec", nargs="?", help="the JSON file (check, render)")
    s.add_argument("--format", action="append", choices=list(spec.FORMATS))
    s.add_argument("--music", help="a sound file to put under it")
    s.add_argument("--post", type=int, help="with plan: from this post")
    s.add_argument("--brief", help="with plan: what it is about")
    s.add_argument("--out", help="with plan: save the description to a new file")
    s.set_defaults(fn=run_video)

    s = sub.add_parser("skills", help="instructions for AI agents that use Soonfeed")
    s.add_argument("action", choices=("list", "install"))
    s.add_argument("--for", dest="target", default="claude", choices=list(SKILL_HOMES))
    s.add_argument("--dest", help="another folder to copy into")
    s.add_argument("--dry-run", action="store_true", help="say what would happen, change nothing")
    s.add_argument("--force", action="store_true", help="replace files you changed")
    s.set_defaults(fn=run_skills)


