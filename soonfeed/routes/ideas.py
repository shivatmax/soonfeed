"""Ideas, what's new, and the feeds research reads."""

from __future__ import annotations

from fastapi import APIRouter, Query

from ..api import Body, guard, open_project
from ..pipeline import ideas, research

router = APIRouter(prefix="/api/p/{slug}")


class NewIdea(Body):
    title: str
    body: str = ""
    source_id: int | None = None


class IdeaChange(Body):
    title: str | None = None
    body: str | None = None
    status: str | None = None


class SourceChange(Body):
    saved: bool | None = None
    dismissed: bool | None = None


class Url(Body):
    url: str


@router.get("/ideas")
@guard
def idea_list(slug: str):
    return ideas.ideas(open_project(slug))


@router.post("/ideas", status_code=201)
@guard
def idea_new(slug: str, b: NewIdea):
    return ideas.create(open_project(slug), b.title, b.body, b.source_id)


@router.patch("/ideas/{iid}")
@guard
def idea_change(slug: str, iid: int, b: IdeaChange):
    return ideas.update(open_project(slug), iid, b.model_dump(exclude_none=True))


@router.get("/sources")
@guard
def source_list(slug: str, q: str = "", site: str = "", topic: str = "", saved: bool = False, limit: int = Query(60, ge=1, le=2000)):
    return research.sources(open_project(slug), q=q, site=site, topic=topic, saved=saved, limit=limit)


@router.post("/sources/link", status_code=201)
@guard
def source_link(slug: str, b: Url):
    return research.add_link(open_project(slug), b.url)


@router.patch("/sources/{sid}")
@guard
def source_change(slug: str, sid: int, b: SourceChange):
    return research.set_source(open_project(slug), sid, saved=b.saved, dismissed=b.dismissed)


@router.get("/feeds")
@guard
def feed_list(slug: str):
    return research.feeds(open_project(slug).ws)


@router.post("/feeds", status_code=201)
@guard
def feed_new(slug: str, b: Url):
    return research.add_feed(open_project(slug), b.url)


@router.delete("/feeds")
@guard
def feed_remove(slug: str, url: str):
    return research.remove_feed(open_project(slug).ws, url)
