from fastapi import APIRouter

from .. import jobs
from ..api import Body, guard, open_project

router = APIRouter(prefix="/api/p/{slug}/jobs")


class NewJob(Body):
    kind: str
    input: dict = {}


@router.get("")
@guard
def job_list(slug: str):
    return jobs.recent(open_project(slug))


@router.post("", status_code=201)
@guard
def job_new(slug: str, b: NewJob):
    return jobs.start(open_project(slug), b.kind, b.input)


@router.get("/{jid}")
@guard
def job_one(slug: str, jid: int):
    return jobs.get(open_project(slug), jid)


@router.post("/{jid}/cancel")
@guard
def job_cancel(slug: str, jid: int):
    return jobs.cancel(open_project(slug), jid)
