"""The hand-over kit, calendar alarms and the Today summary. Nothing here posts anything."""

from fastapi import APIRouter, HTTPException
from fastapi.responses import Response

from .. import golive, handover, posts
from ..api import Body, guard, open_project

router = APIRouter(prefix="/api/p/{slug}")


class Files(Body):
    post_id: int
    part: int = 0


def _calendar(items: list, slug: str, name: str) -> Response:
    try:
        text = golive.ics(items, slug)
    except KeyError as e:
        raise HTTPException(404, "Nothing here needs an alarm") from e
    return Response(text, media_type="text/calendar; charset=utf-8", headers={"Content-Disposition": f'attachment; filename="{name}"'})


@router.get("/posts/{pid}/kit")
@guard
def kit(slug: str, pid: int):
    return golive.kit(posts.load(open_project(slug), pid))


@router.post("/handover/copy")
@guard
def copy_files(slug: str, b: Files):
    return {"files": handover.copy(open_project(slug), b.post_id, b.part)}


@router.post("/handover/reveal")
@guard
def reveal_files(slug: str, b: Files):
    return {"files": handover.reveal(open_project(slug), b.post_id, b.part)}


@router.get("/posts/{pid}/alarm.ics")
@guard
def alarm(slug: str, pid: int):
    con = open_project(slug)
    return _calendar(golive.alarm_posts(con, pid), con.ws.slug, f"post-{pid}.ics")


@router.get("/alarms.ics")
@guard
def alarms(slug: str):
    con = open_project(slug)
    return _calendar(golive.alarm_posts(con), con.ws.slug, f"{con.ws.slug}-alarms.ics")


@router.get("/today")
@guard
def today(slug: str):
    return golive.today(open_project(slug))
