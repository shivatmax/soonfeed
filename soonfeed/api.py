"""JSON API for the web app. Every project's routes sit under /api/p/{slug}. Rules live in the other modules; this only translates."""

from __future__ import annotations

from functools import wraps
from typing import Any

from fastapi import APIRouter, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, ConfigDict

from . import APP_NAME, __version__, db, library, posts, repeats, workspace


class Body(BaseModel):
    model_config = ConfigDict(extra="forbid")


class NewProject(Body):
    name: str
    tz: str = "UTC"
    about: str = ""


class NewPost(Body):
    platform: str
    parts: list[dict] | None = None
    title: str = ""
    local_date: str | None = None
    local_time: str | None = None
    tz: str | None = None
    sequence_id: int | None = None
    status: str = "draft"
    idea_id: int | None = None


class Change(Body):
    version: int
    changes: dict[str, Any]
    editor: str | None = None  # one random id per open Write tab: its autosaves share a History entry


class Version(Body):
    version: int


class Ref(Version):
    id: int


class Chosen(Ref):
    local_time: str | None = None  # its own time, where the sites differ


class RefChange(Ref):
    changes: dict[str, Any]


class Changes(Body):
    posts: list[RefChange]


class Choice(Body):
    chosen: list[Chosen]
    local_date: str
    local_time: str
    replace: list[Ref] = []


class Published(Version):
    url: str = ""  # may stay empty only when correcting the date of a post that is out
    published_at: str | None = None


class SequenceIn(Body):
    name: str | None = None
    notes: str | None = None


class Shift(Body):
    days: int
    from_post_id: int | None = None
    only: list[int] | None = None  # undo: just the posts the move took along


class Text(Body):
    text: str


MAX_UPLOAD = 512 * 1024 * 1024


def guard(fn):
    """Domain errors as plain HTTP: 404 not there, 409 changed or not allowed now, 422 not valid."""
    @wraps(fn)
    def inner(*a, **k):
        try:
            return fn(*a, **k)
        except (KeyError, OverflowError) as e:  # a number larger than any id is not there either
            raise HTTPException(404, "Not found") from e
        except posts.Conflict as e:
            raise HTTPException(409, str(e)) from e
        except (posts.Invalid, workspace.WorkspaceError, ValueError, TypeError) as e:
            raise HTTPException(422, str(e)) from e
    return inner


def open_project(slug: str) -> db.Connection:
    return db.connect(workspace.get(slug))


def full(con, p: dict, others: list[dict] | None = None) -> dict:
    checks = posts.checks(p, tuple(con.ws.settings["never_say"]))
    checks["findings"] += repeats.hints(p, posts.load_many(con) if others is None else others)
    return p | {"checks": checks}


def project_view(ws: workspace.Workspace) -> dict:
    return {"slug": ws.slug, "folder": str(ws.root)} | ws.settings


root = APIRouter(prefix="/api")
project = APIRouter(prefix="/api/p/{slug}")


# ---------------------------------------------------------------- app and projects

@root.get("/app")
def app_info():
    return {"name": APP_NAME, "version": __version__, "home": str(workspace.home()), "now": posts.iso(posts.utcnow())}


@root.get("/projects")
def project_list():
    out = []
    for ws in workspace.projects():
        try:
            out.append(project_view(ws) | {"error": ""})
        except workspace.WorkspaceError as e:  # one broken project must not hide the others
            out.append({"slug": ws.slug, "folder": str(ws.root), "name": ws.slug, "error": str(e)})
    return out


@root.post("/projects", status_code=201)
@guard
def project_new(b: NewProject):
    return project_view(workspace.create(b.name, tz=b.tz, about=b.about))


@project.get("")
@guard
def project_one(slug: str):
    return project_view(workspace.get(slug))


@project.patch("")
@guard
def project_change(slug: str, changes: dict[str, Any]):
    ws = workspace.get(slug)
    ws.save_settings(changes)
    return project_view(ws)


@project.get("/memory")
@guard
def memory_list(slug: str):
    ws = workspace.get(slug)
    return [{"name": n, "text": ws.read(n)} for n in ws.memory_files()]


@project.put("/memory/{name:path}")
@guard
def memory_write(slug: str, name: str, b: Text):
    ws = workspace.get(slug)
    ws.write(name, b.text)
    return {"name": name, "text": ws.read(name)}


# ---------------------------------------------------------------- posts

@project.get("/posts")
@guard
def post_list(slug: str):
    con = open_project(slug)
    every = posts.load_many(con)
    return [full(con, p, every) for p in every]


@project.get("/posts/{pid}")
@guard
def post_one(slug: str, pid: int):
    con = open_project(slug)
    return full(con, posts.load(con, pid))


@project.post("/posts", status_code=201)
@guard
def post_new(slug: str, b: NewPost):
    con = open_project(slug)
    return full(con, posts.create(con, **b.model_dump()))


@project.post("/posts/choose")
@guard
def post_choose(slug: str, b: Choice):
    con = open_project(slug)
    got = posts.choose(con, [r.model_dump() for r in b.chosen], b.local_date, b.local_time, [r.model_dump() for r in b.replace])
    every = posts.load_many(con)
    return [full(con, p, every) for p in got]


@project.post("/posts/changes")
@guard
def post_changes(slug: str, b: Changes):
    """Several posts changed together: all of them or none."""
    con = open_project(slug)
    got = posts.update_all(con, [r.model_dump() for r in b.posts])
    every = posts.load_many(con)
    return [full(con, p, every) for p in got]


@project.patch("/posts/{pid}")
@guard
def post_change(slug: str, pid: int, b: Change):
    con = open_project(slug)
    return full(con, posts.update(con, pid, b.version, b.changes, editor=b.editor or ""))


@project.delete("/posts/{pid}", status_code=204)
@guard
def post_remove(slug: str, pid: int):
    posts.delete(open_project(slug), pid)


@project.post("/posts/{pid}/restore")
@guard
def post_restore(slug: str, pid: int):
    con = open_project(slug)
    return full(con, posts.restore(con, pid))


@project.post("/posts/{pid}/duplicate", status_code=201)
@guard
def post_duplicate(slug: str, pid: int):
    con = open_project(slug)
    return full(con, posts.duplicate(con, pid))


@project.post("/posts/{pid}/pick")
@guard
def post_pick(slug: str, pid: int, b: Version):
    con = open_project(slug)
    return full(con, posts.pick(con, pid, b.version))


@project.post("/posts/{pid}/approve")
@guard
def post_approve(slug: str, pid: int, b: Version):
    con = open_project(slug)
    return full(con, posts.approve(con, pid, b.version))


@project.post("/posts/{pid}/unapprove")
@guard
def post_unapprove(slug: str, pid: int, b: Version):
    con = open_project(slug)
    return full(con, posts.unapprove(con, pid, b.version))


@project.post("/posts/{pid}/hand-over")
@guard
def post_hand_over(slug: str, pid: int, b: Version):
    con = open_project(slug)
    return full(con, posts.hand_over(con, pid, b.version))


@project.post("/posts/{pid}/published")
@guard
def post_published(slug: str, pid: int, b: Published):
    con = open_project(slug)
    return full(con, posts.mark_published(con, pid, b.version, b.url, b.published_at))


@project.get("/posts/{pid}/revisions")
@guard
def revision_list(slug: str, pid: int):
    return posts.revisions(open_project(slug), pid)


@project.post("/posts/{pid}/revisions/{rid}/restore")
@guard
def revision_restore(slug: str, pid: int, rid: int, b: Version):
    con = open_project(slug)
    return full(con, posts.restore_revision(con, pid, rid, b.version))


# ---------------------------------------------------------------- campaigns

@project.get("/sequences")
@guard
def sequence_list(slug: str):
    return posts.sequences(open_project(slug))


@project.post("/sequences", status_code=201)
@guard
def sequence_new(slug: str, b: SequenceIn):
    return posts.sequence_create(open_project(slug), b.name or "", b.notes or "")


@project.patch("/sequences/{sid}")
@guard
def sequence_change(slug: str, sid: int, b: SequenceIn):
    return posts.sequence_update(open_project(slug), sid, name=b.name, notes=b.notes)


@project.delete("/sequences/{sid}", status_code=204)
@guard
def sequence_remove(slug: str, sid: int):
    posts.sequence_delete(open_project(slug), sid)


@project.post("/sequences/{sid}/restore")
@guard
def sequence_restore(slug: str, sid: int):
    return posts.sequence_restore(open_project(slug), sid)


@project.post("/sequences/{sid}/shift")
@guard
def sequence_shift(slug: str, sid: int, b: Shift):
    con = open_project(slug)
    return [full(con, p) for p in posts.shift(con, sid, b.days, b.from_post_id, only=b.only)]


# ---------------------------------------------------------------- files

@project.get("/assets")
@guard
def asset_list(slug: str, q: str = "", kind: str = "", limit: int = Query(300, ge=1, le=1000)):
    return library.search(open_project(slug), q, kind or None, limit)


@project.post("/assets", status_code=201)
@guard
def asset_new(slug: str, file: UploadFile):
    con = open_project(slug)
    dest = library.free_name(con, file.filename or "")
    size = 0
    try:
        with dest.open("xb") as out:
            while chunk := file.file.read(1 << 20):
                size += len(chunk)
                if size > MAX_UPLOAD:
                    raise posts.Invalid("that file is over 512 MB")
                out.write(chunk)
        if not size:
            raise posts.Invalid("that file is empty")
        return library.add(con, dest, source="upload", description=dest.stem.rsplit("-", 1)[0].replace("-", " "))
    except BaseException:
        dest.unlink(missing_ok=True)  # only the copy made just above
        raise


@project.patch("/assets/{aid}")
@guard
def asset_change(slug: str, aid: int, changes: dict[str, Any]):
    return library.update(open_project(slug), aid, changes)


@project.delete("/assets/{aid}", status_code=204)
@guard
def asset_remove(slug: str, aid: int):
    library.remove(open_project(slug), aid)


@project.get("/files/{aid}")
@guard
def asset_file(slug: str, aid: int):
    path = library.file_of(open_project(slug), aid)
    return FileResponse(path, headers={"Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff"})
