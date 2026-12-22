"""Ideas: what to write about. Typed by the person, or suggested from recent research and facts.md."""

from __future__ import annotations

from .. import db, engine
from ..jobs import JobError, Tell, job
from ..posts import Invalid, iso, utcnow
from . import research
from .write import grounding_of, is_id, ungrounded

STATUSES = ("new", "used", "dropped")


def _shape(con, r: dict) -> dict:
    src = None
    if r["source_id"]:
        got = db.rows(con, "SELECT id, title, url, site FROM sources WHERE id = ?", r["source_id"])
        src = got[0] if got else None
    return r | {"source": src}


def ideas(con) -> list[dict]:
    return [_shape(con, r) for r in db.rows(con, "SELECT * FROM ideas ORDER BY id DESC LIMIT 500")]


def get(con, idea_id: int) -> dict:
    r = db.rows(con, "SELECT * FROM ideas WHERE id = ?", idea_id)
    if not r:
        raise KeyError(idea_id)
    return _shape(con, r[0])


def _title(title: str) -> str:
    t = " ".join(str(title).split())
    if not t:
        raise Invalid("An idea needs a few words.")
    return t[:200]


def create(con, title: str, body: str = "", source_id: int | None = None) -> dict:
    with db.tx(con):
        if source_id is not None and not (is_id(source_id) and con.execute("SELECT 1 FROM sources WHERE id = ?", (source_id,)).fetchone()):
            raise Invalid("That item is no longer there.")
        iid = con.execute("INSERT INTO ideas(title, body, source_id, created) VALUES (?,?,?,?)",
                          (_title(title), body.strip()[:5000], source_id, iso(utcnow()))).lastrowid
    return get(con, iid)


def update(con, idea_id: int, changes: dict) -> dict:
    if set(changes) - {"title", "body", "status"}:
        raise Invalid("Only the title, the notes and the state can change.")
    sets = {}
    if changes.get("title") is not None:
        sets["title"] = _title(changes["title"])
    if changes.get("body") is not None:
        sets["body"] = str(changes["body"]).strip()[:5000]
    if changes.get("status") is not None:
        if changes["status"] not in STATUSES:
            raise Invalid("An idea is new, used or dropped.")
        sets["status"] = changes["status"]
    with db.tx(con):
        get(con, idea_id)
        if sets:
            con.execute(f"UPDATE ideas SET {', '.join(f'{k} = ?' for k in sets)} WHERE id = ?", (*sets.values(), idea_id))
    return get(con, idea_id)


def suggest_prompt(con, sources: list[dict]) -> str:
    ws = con.ws
    have = "\n".join(f"- {i['title']}" for i in ideas(con)[:30]) or "(none)"
    return (f"<facts>\n{ws.read('facts.md')}\n</facts>\n<audience>\n{ws.read('audience.md')}\n</audience>\n"
            f"<ideas_we_already_have>\n{have}\n</ideas_we_already_have>\n\n{research.SAFETY}\n\n"
            f"{research.fence('recent items', research.source_lines(sources) or '(no research yet)')}\n\n"
            "Suggest up to 6 post ideas for this project. Each must be something facts.md supports: never propose claiming a feature, number, "
            "user or result that facts.md does not state. "
            + ("Each idea answers one of the items above: give its id in \"source\" and say in \"why_now\" why it matters this week. " if sources else
               "There is no research yet, so use facts.md alone and set \"source\" to null. ")
            + 'Plain words, no dashes as punctuation. Answer with JSON only: {"ideas": [{"title": "", "body": "what the post would say, one or two '
              'sentences", "source": 12, "why_now": ""}]}')


def _check(con, input: dict) -> None:
    if input:
        raise Invalid("ideas takes no input")
    ok, why = engine.ready()
    if not ok:
        raise Invalid(why)


@job("ideas", _check)
def run(con, input: dict, tell: Tell) -> dict:
    sources = research.sources(con, limit=15)
    given = {s["id"]: s for s in sources}
    tell("Thinking of ideas")
    try:
        got = engine.ask_json(suggest_prompt(con, sources), system=research.SAFETY, stop=tell.check).get("ideas")
    except engine.EngineError as e:
        raise JobError(str(e)) from e
    if not isinstance(got, list):
        raise JobError("The engine gave no ideas. Try again.")
    have = {i["title"].casefold() for i in ideas(con)}
    added, dropped = [], 0
    tell("Saving ideas")
    with db.tx(con):
        for it in got[:6]:
            if not isinstance(it, dict):
                dropped += 1
                continue
            title = " ".join(str(it.get("title") or "").split())[:200]
            sid = it.get("source") if isinstance(it.get("source"), int) else None
            if sources and sid not in given or not title or title.casefold() in have:
                dropped += 1
                continue
            src = given.get(sid)
            allowed = grounding_of(con.ws.read("facts.md"), f"{src['title']} {src['excerpt']}" if src else "")
            body = " ".join(str(it.get("body") or "").split())[:1500]
            why = " ".join(str(it.get("why_now") or "").split())[:500]
            if why:
                body += f"\n\nWhy now: {why}"
            for bad in ungrounded(f"{title}\n{body}", allowed):
                body += f"\n[NEED: confirm {bad}]"
            added.append(create(con, title, body, sid if src else None)["id"])
            have.add(title.casefold())
        tell.check()
    return {"added": added, "dropped": dropped}
